const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter, once } = require('node:events');
const { createRequire } = require('node:module');
const { resolve } = require('node:path');
const os = require('node:os');
const { createGameServer, inviteHostsFor } = require('../server');
const clientRequire = createRequire(resolve(__dirname, '../client/package.json'));
const { io: connect } = clientRequire('socket.io-client');

// Wait for server snapshots, including ones that arrived before the assertion.
function waitFor(seat, event, matches = () => true) {
  if (seat[event] && matches(seat[event])) return Promise.resolve(seat[event]);
  return new Promise((resolveValue, reject) => {
    const finish = (value) => {
      if (!matches(value)) return;
      clearTimeout(timeout);
      seat.events.off(event, finish);
      resolveValue(value);
    };
    const timeout = setTimeout(() => {
      seat.events.off(event, finish);
      reject(new Error(`Timed out waiting for ${event} (phase: ${seat.state?.phase})`));
    }, 5000);
    seat.events.on(event, finish);
  });
}

async function setup(t, options) {
  const { server, io } = createGameServer({ voteMs: 30000, resultsMs: 5000, ...options });
  const seats = [];
  t.after(async () => {
    seats.forEach(seat => seat.socket.disconnect());
    await new Promise(done => io.close(done));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${server.address().port}`;

  async function open(extraHeaders) {
    const socket = connect(url, { autoConnect: false, reconnection: false, transports: ['websocket'], extraHeaders });
    const seat = { socket, events: new EventEmitter() };
    for (const event of ['session', 'state', 'sessionExpired', 'roomError']) {
      socket.on(event, value => {
        seat[event] = value;
        seat.events.emit(event, value);
      });
    }
    seats.push(seat);
    const connected = once(socket, 'connect', { signal: AbortSignal.timeout(5000) });
    socket.connect();
    await connected;
    return seat;
  }

  async function lobby(size) {
    const host = await open();
    host.socket.emit('createRoom', 'Host');
    const { roomId } = await waitFor(host, 'session');
    const players = [host];
    for (let n = 1; n < size; n++) {
      const guest = await open();
      guest.socket.emit('joinRoom', { roomId, playerName: `Player ${n}` });
      await waitFor(guest, 'session');
      players.push(guest);
    }
    await Promise.all(players.map(seat => waitFor(seat, 'state', s => s.players.length === size)));
    return players;
  }
  return { lobby, open };
}

async function start(players, openingPhase = 'night') {
  players[0].socket.emit('startGame', players[0].session.roomId);
  await Promise.all(players.map(seat => waitFor(seat, 'state', s => s.phase === openingPhase)));
}

function pick(seat, action, targetId) {
  seat.socket.emit(action, { roomId: seat.session.roomId, targetId });
}

function isAlive(seat) {
  return seat.state.players.find(p => p.id === seat.state.playerId).isAlive;
}

function voteCount(state) {
  return Object.values(state.voteCounts).reduce((total, count) => total + count, 0);
}

function assertPublicFields(state) {
  assert.equal(Object.hasOwn(state, 'mafiaPlayers'), false);
  for (const player of state.players) {
    const fields = ['connected', 'id', 'isAlive', 'name'];
    if (player.isBot) fields.push('isBot');
    assert.deepEqual(Object.keys(player).sort(), fields.sort());
  }
  for (const subject of [state.killedPlayer, state.result?.player]) {
    if (subject) assert.deepEqual(Object.keys(subject).sort(), ['id', 'name']);
  }
}

test('only a local lobby receives LAN suggestions, with physical adapters first', async t => {
  t.mock.method(os, 'networkInterfaces', () => ({
    'vEthernet (WSL)': [{ address: '172.19.0.1', internal: false }],
    Ethernet: [{ address: '192.168.1.26', internal: false }, { address: 'fe80::1', internal: false }],
    'Wi-Fi': [{ address: '169.254.1.2', internal: false }],
    Loopback: [{ address: '127.0.0.1', internal: true }],
  }));
  const { open } = await setup(t);
  const local = await open({ Origin: 'http://localhost:3002' });
  local.socket.emit('createRoom', 'Host');
  const roomId = (await waitFor(local, 'session')).roomId;
  assert.deepEqual((await waitFor(local, 'state')).inviteHosts, ['192.168.1.26', '172.19.0.1']);
  const other = await open({ Origin: 'https://game.example.com' });
  other.socket.emit('joinRoom', { roomId, playerName: 'Guest' });
  assert.deepEqual((await waitFor(other, 'state')).inviteHosts, []);

  // A browser's same-origin polling request can arrive without an Origin header.
  const headers = { host: 'localhost:3001', 'sec-fetch-site': 'same-origin' };
  assert.deepEqual(inviteHostsFor({ address: '::ffff:127.0.0.1', headers }), local.state.inviteHosts);
  assert.deepEqual(inviteHostsFor({ address: '192.168.1.98', headers }), []);
  for (const overrides of [{ host: 'game.example.com' }, { origin: 'null' }, { 'x-forwarded-for': '127.0.0.1' }]) {
    assert.deepEqual(inviteHostsFor({ address: '::1', headers: { ...headers, ...overrides } }), []);
  }
});

test('the host needs three players to start and guests cannot start the game', async t => {
  const { lobby, open } = await setup(t);
  const [host, guest] = await lobby(2);
  const { roomId } = host.session;
  host.socket.emit('startGame', roomId);
  await waitFor(host, 'roomError');
  assert.equal(host.state.phase, 'waiting');
  const third = await open();
  third.socket.emit('joinRoom', { roomId, playerName: 'Third player' });
  await waitFor(guest, 'state', s => s.players.length === 3);
  guest.socket.emit('startGame', roomId);
  await waitFor(guest, 'roomError');
  assert.equal(guest.state.phase, 'waiting');
  await start([host, guest, third], 'voting');
});

test('three players can vote out the Mafia on day one and rematch with another opening vote', async t => {
  const { lobby } = await setup(t);
  const players = await lobby(3);
  const host = players[0];
  await start(players, 'voting');
  const ids = host.state.players.map(p => p.id).sort();
  for (const { state } of players) {
    assert.equal(state.round, 1);
    assert.equal(state.killedPlayer, null);
    assert.ok(state.deadline > Date.now());
    assert.deepEqual([...state.eligibleTargets].sort(), ids);
    assert.ok(state.players.every(p => p.isAlive));
    assertPublicFields(state);
  }
  const mafia = players.find(p => p.state.role === 'mafia');
  const villager = players.find(p => p.state.role === 'villager');
  for (const seat of players) {
    pick(seat, 'vote', seat === mafia ? villager.state.playerId : mafia.state.playerId);
  }
  await Promise.all(players.map(seat => waitFor(seat, 'state', s => s.phase === 'gameover')));
  assert.equal(host.state.winner, 'villagers');
  assert.deepEqual(players.map(p => p.state.role).sort(), ['mafia', 'villager', 'villager']);
  for (const seat of players) assertPublicFields(seat.state);
  host.socket.emit('rematch', host.session.roomId);
  await Promise.all(players.map(seat => waitFor(seat, 'state', s => s.phase === 'voting')));
  assert.equal(host.state.round, 1);
  assert.deepEqual(host.state.players.map(p => p.id).sort(), ids);
  assert.ok(host.state.players.every(p => p.isAlive));
  assert.equal(host.state.winner, null);
  assert.deepEqual(host.state.voteCounts, {});
  assert.deepEqual(players.map(p => p.state.role).sort(), ['mafia', 'villager', 'villager']);
  const suspect = players.find(p => p.state.role === 'villager');
  for (const seat of players) pick(seat, 'vote', suspect.state.playerId);
  const final = await waitFor(host, 'state', s => s.phase === 'gameover');
  assert.equal(final.winner, 'mafia');
});

test('solo play cannot replace the players in a multiplayer lobby', async t => {
  const { lobby } = await setup(t);
  const [host, guest] = await lobby(2);
  for (const seat of [guest, host]) {
    seat.socket.emit('startSolo', seat.session.roomId);
    await waitFor(seat, 'roomError');
    assert.equal(seat.state.phase, 'waiting');
    assert.equal(seat.state.players.length, 2);
    assert.ok(seat.state.players.every(p => !p.isBot));
  }
});

for (const humanRole of ['mafia', 'villager']) {
  test(`solo play with a human ${humanRole} resolves bot ballots, night and rematch`, async t => {
    const { lobby } = await setup(t, { botDelayMs: 50, resultsMs: 100 });
    const [host] = await lobby(1);
    let random = humanRole === 'mafia' ? 0.99 : 0;
    t.mock.method(Math, 'random', () => random);
    host.socket.emit('startSolo', host.session.roomId);
    const opening = await waitFor(host, 'state', s => s.phase === 'voting');
    random = 0.99; // Each bot votes for the other bot.
    assert.equal(opening.solo, true);
    assert.equal(opening.round, 1);
    assert.equal(opening.role, humanRole);
    assert.equal(opening.hostId, opening.playerId);
    assert.equal(opening.players.length, 3);
    const bots = opening.players.filter(p => p.isBot === true);
    assert.equal(bots.length, 2);
    assert.ok(bots.every(p => p.connected && p.isAlive));
    assertPublicFields(opening);

    const botVotes = await waitFor(host, 'state', s => bots.every(p => s.voteCounts[p.id] === 1));
    assert.equal(botVotes.myVote, null);
    pick(host, 'vote', opening.playerId);
    const tied = await waitFor(host, 'state', s => s.phase === 'results');
    assert.equal(tied.result.outcome, 'tie');
    const night = await waitFor(host, 'state', s => s.phase === 'night');
    if (humanRole === 'mafia') {
      assert.deepEqual(night.eligibleTargets, bots.map(p => p.id));
      pick(host, 'mafiaKill', bots[0].id);
    } else {
      assert.deepEqual(night.eligibleTargets, []);
    }
    const final = await waitFor(host, 'state', s => s.phase === 'gameover');
    assert.equal(final.winner, 'mafia');
    assert.equal(final.players.filter(p => !p.isAlive).length, 1);
    assert.equal(final.players.find(p => !p.isAlive).id, final.killedPlayer.id);
    if (humanRole === 'mafia') assert.equal(final.killedPlayer.id, bots[0].id);
    assertPublicFields(final);

    host.socket.emit('rematch', host.session.roomId);
    const rematch = await waitFor(host, 'state', s => s.phase === 'voting');
    assert.equal(rematch.solo, true);
    assert.equal(rematch.round, 1);
    assert.equal(rematch.players.filter(p => p.isBot).length, 2);
    assert.ok(rematch.players.every(p => p.isAlive));
    assert.deepEqual(rematch.voteCounts, {});
    await waitFor(host, 'state', s => voteCount(s) === 2);
  });
}

test('a solo player can reconnect after the original ballot deadline and finish voting', async t => {
  const { lobby, open } = await setup(t, { voteMs: 700, botDelayMs: 50, reconnectMs: 4000 });
  const [host] = await lobby(1);
  host.socket.emit('startSolo', host.session.roomId);
  const ballot = await waitFor(host, 'state', s => s.phase === 'voting' && voteCount(s) === 2);
  host.socket.disconnect();
  await new Promise(done => setTimeout(done, Math.max(0, ballot.deadline - Date.now()) + 100));

  const returning = await open();
  returning.socket.emit('resumeRoom', host.session);
  const restored = await waitFor(returning, 'state');
  assert.equal(restored.phase, 'voting');
  assert.equal(restored.solo, true);
  assert.equal(restored.playerId, ballot.playerId);
  assert.equal(restored.hostId, ballot.playerId);
  assert.equal(restored.role, ballot.role);
  assert.deepEqual(restored.players, ballot.players);
  assert.deepEqual(restored.voteCounts, ballot.voteCounts);
  assert.ok(restored.deadline > Date.now());
  const suspect = Object.keys(restored.voteCounts)[0];
  pick(returning, 'vote', suspect);
  const final = await waitFor(returning, 'state', s => s.phase === 'gameover');
  assert.equal(final.result.player.id, suspect);
  returning.socket.emit('returnToLobby', returning.session.roomId);
  const reopened = await waitFor(returning, 'state', s => s.phase === 'waiting');
  assert.ok(!reopened.solo);
  assert.equal(reopened.hostId, ballot.playerId);
  assert.deepEqual(reopened.players.map(p => p.id), [ballot.playerId]);
  const guest = await open();
  guest.socket.emit('joinRoom', { roomId: returning.session.roomId, playerName: 'Friend' });
  await waitFor(returning, 'state', s => s.players.length === 2);
});

test('a tied three-player opening vote leads to a normal Mafia night and a win at parity', async t => {
  const { lobby } = await setup(t, { resultsMs: 100 });
  const players = await lobby(3);
  await start(players, 'voting');
  const mafia = players.find(p => p.state.role === 'mafia');
  players.forEach((seat, i) => pick(seat, 'vote', players[(i + 1) % players.length].state.playerId));
  const tied = await waitFor(mafia, 'state', s => s.phase === 'results');
  assert.equal(tied.result.outcome, 'tie');
  assert.ok(tied.players.every(p => p.isAlive));
  const night = await waitFor(mafia, 'state', s => s.phase === 'night');
  assert.deepEqual(night.eligibleTargets.sort(), players.filter(p => p !== mafia).map(p => p.state.playerId).sort());
  pick(mafia, 'mafiaKill', night.eligibleTargets[0]);
  const final = await waitFor(mafia, 'state', s => s.phase === 'gameover');
  assert.equal(final.winner, 'mafia');
});

test('two Mafia resolve one night, keep roles private, and play on if one Mafia is eliminated', async t => {
  const { lobby } = await setup(t);
  const players = await lobby(10);
  await start(players);
  const mafia = players.filter(seat => seat.state.role === 'mafia');
  assert.equal(mafia.length, 2);
  const villagers = players.filter(seat => seat.state.role === 'villager');
  assert.equal(villagers.length, 8);
  for (const seat of players) {
    assertPublicFields(seat.state);
    assert.deepEqual(seat.state.players, players[0].state.players);
    const expected = seat.state.role === 'mafia'
      ? seat.state.players.filter(p => p.id !== seat.state.playerId).map(p => p.id)
      : [];
    assert.deepEqual(seat.state.eligibleTargets, expected);
  }
  pick(mafia[0], 'mafiaKill', villagers[0].state.playerId);
  pick(mafia[1], 'mafiaKill', villagers[1].state.playerId);
  await Promise.all(players.map(seat => waitFor(seat, 'state', s => s.phase === 'voting')));
  const living = players.filter(isAlive);
  assert.equal(living.length, 9);
  const dead = players.find(seat => !isAlive(seat));
  assert.deepEqual(dead.state.eligibleTargets, []);
  for (const seat of living) {
    assert.ok(!seat.state.eligibleTargets.includes(dead.state.playerId));
    const target = seat === mafia[0] ? mafia[1] : mafia[0];
    pick(seat, 'vote', target.state.playerId);
  }
  for (const seat of players) {
    const state = await waitFor(seat, 'state', s => s.phase === 'results');
    assert.equal(state.result.outcome, 'eliminated');
    assert.equal(state.result.player.id, mafia[0].state.playerId);
    assert.equal(state.winner, null);
    assertPublicFields(state);
  }
});

test('a Mafia night choice can eliminate a hidden teammate without revealing the role', async t => {
  const { lobby } = await setup(t);
  const players = await lobby(10);
  await start(players);
  const [actor, teammate] = players.filter(seat => seat.state.role === 'mafia');
  pick(actor, 'mafiaKill', teammate.state.playerId);
  for (const seat of players) {
    const state = await waitFor(seat, 'state', s => s.phase === 'voting');
    assert.equal(state.killedPlayer.id, teammate.state.playerId);
    assert.equal(state.players.find(p => p.id === teammate.state.playerId).isAlive, false);
    assertPublicFields(state);
  }
});

test('a tie eliminates nobody and an empty ballot also advances the round', async t => {
  const { lobby } = await setup(t, { voteMs: 900, resultsMs: 250 });
  const players = await lobby(6);
  await start(players);
  const mafia = players.find(seat => seat.state.role === 'mafia');
  pick(mafia, 'mafiaKill', mafia.state.eligibleTargets[0]);
  await Promise.all(players.map(seat => waitFor(seat, 'state', s => s.phase === 'voting')));
  const [a, b] = players.filter(isAlive);
  pick(a, 'vote', b.state.playerId);
  pick(b, 'vote', a.state.playerId);
  const tied = await waitFor(mafia, 'state', s => s.phase === 'results');
  assert.equal(tied.result.outcome, 'tie');
  assert.equal(tied.players.filter(p => p.isAlive).length, 5);
  const secondNight = await waitFor(mafia, 'state', s => s.phase === 'night' && s.round === 2);
  pick(mafia, 'mafiaKill', secondNight.eligibleTargets[0]);
  const empty = await waitFor(mafia, 'state', s => s.phase === 'results' && s.round === 2);
  assert.equal(empty.result.outcome, 'noVotes');
  assert.equal(empty.players.filter(p => p.isAlive).length, 4);
  await waitFor(mafia, 'state', s => s.phase === 'night' && s.round === 3);
});

test('a returning player recovers their seat and private role; departing host hands over ownership', async t => {
  const { lobby, open } = await setup(t, { reconnectMs: 2000 });
  const players = await lobby(5);
  await start(players);
  const [host, guest, observer] = players;
  const { playerId, role } = guest.state;
  guest.socket.disconnect();
  const observed = await waitFor(observer, 'state', s => s.players.some(p => p.id === playerId && !p.connected));
  assertPublicFields(observed);
  const returning = await open();
  returning.socket.emit('resumeRoom', guest.session);
  const restored = await waitFor(returning, 'state', s => s.playerId === playerId && s.phase === 'night');
  assert.equal(restored.role, role);
  assert.equal(restored.players.length, 5);
  assert.ok(restored.players.find(p => p.id === playerId).connected);
  assertPublicFields(restored);
  host.socket.disconnect();
  const transferred = await waitFor(returning, 'state', s => s.hostId && s.hostId !== host.state.playerId);
  assert.ok(transferred.players.some(p => p.id === transferred.hostId && p.connected));
});

test('when the last Mafia permanently departs, villagers win', async t => {
  const { lobby } = await setup(t, { reconnectMs: 150 });
  const players = await lobby(5);
  await start(players);
  const mafia = players.find(seat => seat.state.role === 'mafia');
  const spectator = players.find(seat => seat !== mafia);
  mafia.socket.disconnect();
  const final = await waitFor(spectator, 'state', s => s.phase === 'gameover');
  assert.equal(final.winner, 'villagers');
});

test('voting out the final Mafia ends the game, and a small rematch reopens the lobby', async t => {
  const { lobby, open } = await setup(t);
  const players = await lobby(4);
  await start(players);
  const [host] = players;
  const mafia = players.find(seat => seat.state.role === 'mafia');
  pick(mafia, 'mafiaKill', mafia.state.eligibleTargets[0]);
  await Promise.all(players.map(seat => waitFor(seat, 'state', s => s.phase === 'voting')));
  const living = players.filter(isAlive);
  for (const seat of living) {
    const target = seat === mafia ? living.find(other => other !== mafia) : mafia;
    pick(seat, 'vote', target.state.playerId);
  }
  const result = await waitFor(host, 'state', s => s.phase === 'gameover');
  assert.equal(result.winner, 'villagers');
  assertPublicFields(result);
  players[2].socket.disconnect();
  players[3].socket.disconnect();
  await waitFor(host, 'state', s => s.players.filter(p => p.connected).length === 2);
  host.socket.emit('rematch', host.session.roomId);
  await waitFor(host, 'state', s => s.phase === 'waiting');
  const replacement = await open();
  replacement.socket.emit('joinRoom', { roomId: host.session.roomId, playerName: 'New guest' });
  await waitFor(host, 'state', s => s.players.length === 3);
  await start([host, players[1], replacement], 'voting');
});
