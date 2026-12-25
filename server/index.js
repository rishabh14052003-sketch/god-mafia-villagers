const express = require('express');
const http = require('http');
const { isIPv4 } = require('node:net');
const os = require('node:os');
const path = require('path');
const { Server } = require('socket.io');
const { v4: uuidv4 } = require('uuid');

function dealRoles(players) {
  const count = players.length;
  let mafiaCount = 1;
  if (count > 30) mafiaCount = Math.floor(count / 10);
  else if (count > 20) mafiaCount = 3;
  else if (count >= 10) mafiaCount = 2;

  const roles = [
    ...Array(mafiaCount).fill('mafia'),
    ...Array(count - mafiaCount).fill('villager')
  ];
  for (let i = roles.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [roles[i], roles[j]] = [roles[j], roles[i]];
  }
  players.forEach((player, i) => { player.role = roles[i]; });
}

function eligibleTargets(room, player) {
  if (!player.isAlive || (!player.socketId && !player.isBot)) return [];
  const alive = room.players.filter(candidate => candidate.isAlive);
  if (room.phase === 'voting') return alive.map(candidate => candidate.id);
  if (room.phase === 'night' && player.role === 'mafia') {
    // Filtering out teammates would disclose their roles in the list of choices.
    return alive.filter(candidate => candidate.id !== player.id).map(candidate => candidate.id);
  }
  return [];
}

function tallyVotes(votes) {
  const counts = {};
  for (const id of votes.values()) counts[id] = (counts[id] || 0) + 1;
  return counts;
}

function identity(player) {
  return { id: player.id, name: player.name };
}

function normalizeRoomId(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function loopbackHost(value) {
  const host = value.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  const ipv4 = host.replace(/^::ffff:/, '');
  return host === '::1' || host === 'localhost' || host.endsWith('.localhost')
    || (isIPv4(ipv4) && ipv4.startsWith('127.'));
}

function inviteHostsFor({ address, headers }) {
  if (!address || !loopbackHost(address)) return [];
  if (Object.keys(headers).some(key => key === 'forwarded' || key.startsWith('x-forwarded-'))) return [];
  try {
    // Same-origin polling may send no Origin. Check the actual request host as
    // well, so a locally proxied public game does not advertise private addresses.
    if (!headers.host || !loopbackHost(new URL('http://' + headers.host).hostname)) return [];
    if (headers.origin !== undefined) {
      const origin = new URL(headers.origin);
      if (!['http:', 'https:'].includes(origin.protocol) || origin.origin !== headers.origin
        || !loopbackHost(origin.hostname)) return [];
    } else if (headers['sec-fetch-site'] !== 'same-origin') {
      return [];
    }
  } catch {
    return [];
  }
  const physical = [];
  const virtual = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    const addresses = /virtual|vethernet|vpn|docker|vbox|vmnet|hyper-v|tailscale|wsl|^(tun|tap|br-)/i.test(name)
      ? virtual : physical;
    for (const entry of entries || []) {
      const ip = entry.address;
      if (!entry.internal && isIPv4(ip) && !loopbackHost(ip) && !ip.startsWith('169.254.') && ip !== '0.0.0.0') {
        addresses.push(ip);
      }
    }
  }
  return [...new Set([...physical, ...virtual])];
}

function createGameServer({ voteMs = 90000, resultsMs = 5000, reconnectMs = 30000, botDelayMs = 1400 } = {}) {
  const app = express();
  app.use(express.static(path.join(__dirname, '..', 'client', 'build')));
  const server = http.createServer(app);
  const io = new Server(server, { cors: { origin: '*', methods: ['GET', 'POST'] } });
  const rooms = new Map();

  function broadcast(room) {
    const players = room.players.map(player => ({
      ...identity(player),
      ...(player.isBot && { isBot: true }),
      connected: Boolean(player.socketId || player.isBot),
      isAlive: player.isAlive
    }));
    const shared = {
      ...(room.solo && { solo: true }),
      roomId: room.id, hostId: room.hostId, phase: room.phase, round: room.round,
      players, deadline: room.deadline, killedPlayer: room.killedPlayer,
      winner: room.winner, result: room.result, voteCounts: tallyVotes(room.votes)
    };
    for (const viewer of room.players) {
      const socket = io.sockets.sockets.get(viewer.socketId);
      if (!socket) continue;
      socket.emit('state', {
        ...shared,
        ...(room.phase === 'waiting' && { inviteHosts: socket.data.inviteHosts }),
        playerId: viewer.id,
        role: viewer.role,
        eligibleTargets: eligibleTargets(room, viewer),
        myVote: room.votes.get(viewer.id) || null
      });
    }
  }

  function clearRoomTimers(room) {
    clearTimeout(room.timer);
    clearTimeout(room.botTimer);
    room.timer = null;
    room.botTimer = null;
  }

  function scheduleBot(room) {
    if (!room.solo || room.botTimer || room.pausedAt != null) return;
    const bot = room.players.find(p => p.isBot && p.isAlive && (
      (room.phase === 'night' && p.role === 'mafia') ||
      (room.phase === 'voting' && !room.votes.has(p.id))
    ));
    if (!bot) return;
    room.botTimer = setTimeout(() => {
      room.botTimer = null;
      const targets = eligibleTargets(room, bot).filter(id => id !== bot.id);
      if (!targets.length) return;
      const targetId = targets[Math.floor(Math.random() * targets.length)];
      if (room.phase === 'night') chooseVictim(room, bot, targetId);
      else castVote(room, bot, targetId);
    }, botDelayMs);
    room.botTimer.unref();
  }

  function setPhase(room, phase, delay) {
    clearRoomTimers(room);
    room.phase = phase;
    room.deadline = null;
    if (phase === 'voting' || phase === 'results') {
      const onTimeout = phase === 'voting' ? finishVoting : startRound;
      room.deadline = Date.now() + delay;
      room.timer = setTimeout(() => {
        room.timer = null;
        onTimeout(room);
      }, delay);
      room.timer.unref();
    }
    scheduleBot(room);
  }

  function openVoting(room) {
    setPhase(room, 'voting', voteMs);
  }

  function startRound(room) {
    room.round++;
    room.votes.clear();
    room.killedPlayer = null;
    room.result = null;
    if (room.round === 1 && room.players.length === 3) openVoting(room);
    else setPhase(room, 'night');
    broadcast(room);
  }

  function finishIfWon(room) {
    if (!['night', 'voting', 'results'].includes(room.phase)) return false;
    if (!room.players.some(p => p.socketId)) return false;
    const alive = room.players.filter(p => p.isAlive);
    const mafia = alive.filter(p => p.role === 'mafia').length;
    if (mafia === 0) room.winner = 'villagers';
    else if (mafia >= alive.length - mafia) room.winner = 'mafia';
    else return false;
    setPhase(room, 'gameover');
    return true;
  }

  function finishVoting(room) {
    if (room.phase !== 'voting') return;
    // If every seat is reconnecting, the first returning player resumes resolution.
    if (!room.players.some(p => p.socketId)) return;
    const entries = Object.entries(tallyVotes(room.votes));
    const highest = Math.max(0, ...entries.map(([, count]) => count));
    const leaders = entries.filter(([, count]) => count === highest);
    if (leaders.length === 1) {
      const eliminated = room.players.find(p => p.id === leaders[0][0]);
      eliminated.isAlive = false;
      room.result = { outcome: 'eliminated', player: identity(eliminated) };
    } else {
      room.result = { outcome: entries.length ? 'tie' : 'noVotes', player: null };
    }
    if (!finishIfWon(room)) setPhase(room, 'results', resultsMs);
    broadcast(room);
  }

  function voteComplete(room) {
    return room.phase === 'voting' && (
      Date.now() >= room.deadline || room.players.every(p => !p.isAlive || room.votes.has(p.id))
    );
  }

  function chooseVictim(room, player, targetId) {
    if (room.phase !== 'night' || !eligibleTargets(room, player).includes(targetId)) return false;
    const victim = room.players.find(p => p.id === targetId);
    victim.isAlive = false;
    room.killedPlayer = identity(victim);
    if (!finishIfWon(room)) openVoting(room);
    broadcast(room);
    return true;
  }

  function castVote(room, player, targetId) {
    if (room.phase !== 'voting' || !eligibleTargets(room, player).includes(targetId)) return false;
    if (Date.now() < room.deadline) room.votes.set(player.id, targetId);
    if (voteComplete(room)) finishVoting(room);
    else {
      broadcast(room);
      scheduleBot(room);
    }
    return true;
  }

  function chooseHost(room) {
    if (!room.players.some(p => p.id === room.hostId && p.socketId)) {
      room.hostId = room.players.find(p => p.socketId)?.id || null;
    }
  }

  function expireSeat(room, player) {
    player.reconnectTimer = null;
    player.token = null;
    player.isAlive = false;
    if (room.phase === 'waiting') room.players = room.players.filter(p => p !== player);
    if (!room.players.some(p => p.token)) {
      clearRoomTimers(room);
      rooms.delete(room.id);
      return;
    }
    // A forfeited seat can no longer cast or receive a ballot.
    room.votes.delete(player.id);
    for (const [voter, target] of room.votes) {
      if (target === player.id) room.votes.delete(voter);
    }
    if (!finishIfWon(room) && voteComplete(room)) finishVoting(room);
    else broadcast(room);
  }

  function attach(socket, room, player) {
    const previous = io.sockets.sockets.get(player.socketId);
    if (previous && previous !== socket) {
      previous.data.seat = null;
      previous.emit('sessionExpired', 'Your seat is now open in another tab.');
    }
    clearTimeout(player.reconnectTimer);
    player.reconnectTimer = null;
    player.socketId = socket.id;
    socket.data.seat = { room, player };
    chooseHost(room);
    socket.emit('session', { roomId: room.id, token: player.token });
    if (room.pausedAt != null) {
      const remaining = room.deadline == null ? undefined : Math.max(0, room.deadline - room.pausedAt);
      room.pausedAt = null;
      setPhase(room, room.phase, remaining);
    }
    if (!finishIfWon(room) && voteComplete(room)) finishVoting(room);
    else broadcast(room);
  }

  function addSeat(socket, room, name) {
    const player = {
      id: uuidv4(), name, token: uuidv4(), role: null, isAlive: true,
      socketId: null, reconnectTimer: null
    };
    room.players.push(player);
    attach(socket, room, player);
  }

  function beginGame(room, connected) {
    for (const player of room.players) clearTimeout(player.reconnectTimer);
    room.players = connected;
    for (const player of connected) {
      player.isAlive = true;
      player.role = null;
    }
    room.winner = null;
    room.round = 0;
    room.killedPlayer = null;
    room.result = null;
    room.votes.clear();
    if (connected.length < 3) {
      setPhase(room, 'waiting');
      broadcast(room);
    } else {
      dealRoles(connected);
      startRound(room);
    }
  }

  io.on('connection', socket => {
    socket.data.inviteHosts = inviteHostsFor(socket.handshake);
    const error = message => socket.emit('roomError', message);

    function checkedName(value) {
      if (socket.data.seat) {
        error('You already have a seat in a room.');
        return null;
      }
      const name = typeof value === 'string' ? value.trim() : '';
      if (!name || name.length > 40) {
        error('Enter a player name of 1 to 40 characters.');
        return null;
      }
      return name;
    }

    function currentSeat(requestedId) {
      const seat = socket.data.seat;
      if (!seat || seat.room.id !== normalizeRoomId(requestedId)) {
        error('Join the room first.');
        return null;
      }
      return seat;
    }

    socket.on('createRoom', value => {
      const name = checkedName(value);
      if (!name) return;
      let id;
      do { id = uuidv4().slice(0, 6).toUpperCase(); } while (rooms.has(id));
      const room = {
        id, players: [], hostId: null, phase: 'waiting', round: 0, votes: new Map(),
        killedPlayer: null, result: null, winner: null, timer: null, deadline: null
      };
      rooms.set(id, room);
      addSeat(socket, room, name);
    });

    socket.on('joinRoom', data => {
      const name = checkedName(data?.playerName);
      if (!name) return;
      const room = rooms.get(normalizeRoomId(data?.roomId));
      if (!room) return error('Room not found.');
      if (room.phase !== 'waiting') return error('This room is no longer in the lobby.');
      addSeat(socket, room, name);
    });

    socket.on('resumeRoom', data => {
      const room = rooms.get(normalizeRoomId(data?.roomId));
      const player = typeof data?.token === 'string' && room?.players.find(p => p.token === data.token);
      if (!player) return socket.emit('sessionExpired', 'Your seat has expired. Create or join a room.');
      if (socket.data.seat && socket.data.seat.player !== player) return error('You already have a seat.');
      attach(socket, room, player);
    });

    function start(roomId, phase, solo = false) {
      const seat = currentSeat(roomId);
      if (!seat) return;
      const { room, player } = seat;
      if (room.hostId !== player.id) return error('Only the host can start a game.');
      if (room.phase !== phase) return error('A new game cannot start in this phase.');
      if (solo) {
        if (room.players.length !== 1) return error('Solo practice needs a lobby with only you in it.');
        room.solo = true;
        for (const name of ['Marina', 'Rowan']) {
          room.players.push({ id: uuidv4(), name, role: null, isAlive: true, isBot: true });
        }
      }
      const connected = room.players.filter(p => p.socketId || p.isBot);
      if (phase === 'waiting' && connected.length < 3) return error('At least three connected players are required.');
      beginGame(room, connected);
    }
    socket.on('startGame', roomId => start(roomId, 'waiting'));
    socket.on('startSolo', roomId => start(roomId, 'waiting', true));
    socket.on('rematch', roomId => start(roomId, 'gameover'));
    socket.on('returnToLobby', roomId => {
      const seat = currentSeat(roomId);
      if (!seat) return;
      const { room, player } = seat;
      if (!room.solo || room.phase !== 'gameover' || room.hostId !== player.id) {
        return error('Only the host of a finished solo game can reopen this lobby.');
      }
      room.solo = false;
      beginGame(room, [player]);
    });

    socket.on('mafiaKill', data => {
      const seat = currentSeat(data?.roomId);
      if (!seat) return;
      const { room, player } = seat;
      if (!chooseVictim(room, player, data.targetId)) error('That night action is unavailable.');
    });

    socket.on('vote', data => {
      const seat = currentSeat(data?.roomId);
      if (!seat) return;
      const { room, player } = seat;
      if (!castVote(room, player, data.targetId)) error('That ballot is unavailable.');
    });

    socket.on('disconnect', () => {
      const seat = socket.data.seat;
      if (!seat) return;
      const { room, player } = seat;
      player.socketId = null;
      socket.data.seat = null;
      chooseHost(room);
      if (room.solo) {
        room.pausedAt = Date.now();
        clearRoomTimers(room);
      }
      player.reconnectTimer = setTimeout(() => expireSeat(room, player), reconnectMs);
      player.reconnectTimer.unref();
      broadcast(room);
    });
  });

  server.on('close', () => {
    for (const room of rooms.values()) {
      clearRoomTimers(room);
      for (const player of room.players) clearTimeout(player.reconnectTimer);
    }
    rooms.clear();
  });
  return { server, io };
}

if (require.main === module) {
  const port = process.env.PORT || 3001;
  const { server } = createGameServer();
  server.listen(port, () => console.log('Server running on port ' + port));
}

module.exports = { createGameServer, inviteHostsFor };
