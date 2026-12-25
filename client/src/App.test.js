import React, { act, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import io from 'socket.io-client';
import App from './App';

jest.mock('socket.io-client', () => jest.fn());

function makeSocket() {
  const listeners = new Map();
  return {
    connected: false,
    emit: jest.fn(),
    on(event, handler) { listeners.set(event, handler); },
    off() { listeners.clear(); },
    receive(event, data) { listeners.get(event)?.(data); },
    connect() { this.connected = true; this.receive('connect'); },
    disconnect() { this.connected = false; this.receive('disconnect'); },
  };
}

let root;
let container;
let sockets;

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  window.sessionStorage.clear();
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  sockets = [];
  io.mockImplementation(() => {
    const socket = makeSocket();
    sockets.push(socket);
    return socket;
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete global.IS_REACT_ACT_ENVIRONMENT;
});

function mount() {
  act(() => root.render(<StrictMode><App /></StrictMode>));
  return sockets[sockets.length - 1];
}

function button(name) {
  return [...container.querySelectorAll('button')].find(el =>
    (el.getAttribute('aria-label') || el.textContent.trim()) === name
  );
}

function input(label) {
  return [...container.querySelectorAll('label')].find(el => el.textContent.trim() === label)?.control;
}

function type(field, value) {
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

const players = [
  { id: 'host', name: 'Ada', isAlive: true, connected: true },
  { id: 'guest', name: 'Bea', isAlive: true, connected: true },
  { id: 'third', name: 'Cam', isAlive: true, connected: true },
];
const lobby = {
  roomId: 'ABC123', playerId: 'guest', hostId: 'host', players,
  phase: 'waiting', round: 0, role: null, eligibleTargets: [],
  voteCounts: {}, myVote: null, deadline: null, killedPlayer: null, result: null, winner: null,
};

test('a guest can open Join, enter a code, and reach the lobby without host controls', () => {
  const socket = mount();
  expect(sockets).toHaveLength(2);
  expect(sockets[0].connected).toBe(false);
  expect(socket.connected).toBe(true);
  act(() => button('Join Room').click());
  type(input('Player name'), 'Bea');
  type(input('Room code'), 'abc123');
  act(() => button('Join Game').click());
  expect(socket.emit).toHaveBeenCalledWith('joinRoom', { roomId: 'ABC123', playerName: 'Bea' });
  act(() => socket.receive('state', lobby));
  expect(container.textContent).toContain('Game Lobby');
  expect(button('Start Game')).toBeUndefined();
  expect(button('Play Solo')).toBeUndefined();
});

test('a lone host can start solo from a new room, and another reserved seat keeps it multiplayer', () => {
  const socket = mount();
  expect(container.textContent).toContain('Create a room, then choose Play Solo');
  type(input('Player name'), 'Ada');
  act(() => button('Create New Room').click());
  expect(socket.emit).toHaveBeenCalledWith('createRoom', 'Ada');
  const hosting = { ...lobby, playerId: 'host' };
  act(() => socket.receive('state', { ...hosting, players: [players[0]] }));
  expect(container.textContent).toContain('two computer players');
  act(() => button('Play Solo').click());
  expect(socket.emit).toHaveBeenCalledWith('startSolo', 'ABC123');
  act(() => socket.receive('state', { ...hosting, players: [players[0], { ...players[1], connected: false }] }));
  expect(button('Play Solo')).toBeUndefined();
  expect(button('Start Game').disabled).toBe(true);
  act(() => socket.receive('state', hosting));
  act(() => button('Start Game').click());
  expect(socket.emit).toHaveBeenCalledWith('startGame', 'ABC123');
});

test('a solo player can identify the computers, vote and request another solo game', () => {
  const socket = mount();
  const solo = {
    ...lobby, solo: true, phase: 'voting', round: 1, role: 'villager', playerId: 'host',
    players: players.map(p => p.id === 'host' ? p : { ...p, isBot: true, connected: false }),
    eligibleTargets: players.map(p => p.id),
  };
  act(() => socket.receive('state', solo));
  act(() => button('Reveal my role').click());
  expect(container.querySelector('[role="dialog"]').textContent).toContain('computer player');
  act(() => button('Enter game').click());
  const computerRows = [...container.querySelectorAll('.roster li')].filter(row => row.textContent.includes('Computer'));
  expect(computerRows).toHaveLength(2);
  for (const row of computerRows) expect(row.textContent).not.toMatch(/offline|mafia|villager/i);
  expect(container.textContent).toContain('Solo · Round 1');
  act(() => container.querySelectorAll('button.target')[1].click());
  expect(socket.emit).toHaveBeenCalledWith('vote', { roomId: 'ABC123', targetId: 'guest' });
  act(() => socket.receive('state', { ...solo, phase: 'gameover', winner: 'villagers' }));
  act(() => button('Play Solo Again').click());
  expect(socket.emit).toHaveBeenCalledWith('rematch', 'ABC123');
  act(() => button('Back to lobby').click());
  expect(socket.emit).toHaveBeenCalledWith('returnToLobby', 'ABC123');
});

test('an invite prefills the code and a refresh resumes the saved seat', () => {
  window.history.replaceState(null, '', '/?room=ABC123');
  const socket = mount();
  expect(input('Room code').value).toBe('ABC123');
  const session = { roomId: 'ABC123', token: 'test-seat' };
  act(() => socket.receive('session', session));
  act(() => root.unmount());
  root = createRoot(container);
  const refreshed = mount();
  expect(refreshed.emit).toHaveBeenCalledWith('resumeRoom', session);
});

test('a local lobby offers links for the host’s available networks', () => {
  const socket = mount();
  act(() => socket.receive('state', { ...lobby, inviteHosts: ['192.168.1.26', '10.0.0.8'] }));
  const link = input('Invite link');
  expect(link.value).toBe('http://192.168.1.26/?room=ABC123');
  const network = input('Network address');
  act(() => {
    network.selectedIndex = 1;
    network.dispatchEvent(new Event('change', { bubbles: true }));
  });
  expect(link.value).toBe('http://10.0.0.8/?room=ABC123');
});

test('an eliminated player receives phase updates without action buttons', () => {
  const socket = mount();
  const spectator = {
    ...lobby, phase: 'voting', role: 'villager', round: 1,
    killedPlayer: { id: 'guest', name: 'Bea' },
    players: players.map(player => ({ ...player, isAlive: player.id !== 'guest' })),
    deadline: Date.now() + 90000,
  };
  act(() => socket.receive('state', spectator));
  expect(container.textContent.toLowerCase()).toContain('spectat');
  expect(button('Ada')).toBeUndefined();
  act(() => socket.receive('state', {
    ...spectator, phase: 'results', result: { outcome: 'tie', player: null }, deadline: null,
  }));
  expect(container.textContent.toLowerCase()).toMatch(/tie/);
});

test.each(['Mafia', 'Villager'])('%s receives a sealed card that can be revealed and concealed', role => {
  const socket = mount();
  const seated = [...players, { id: 'fourth', name: 'Dev', isAlive: true, connected: true }];
  const opening = {
    ...lobby, players: seated, round: 1, phase: 'night', role: role.toLowerCase(),
    eligibleTargets: role === 'Mafia' ? ['host', 'third', 'fourth'] : [],
  };
  act(() => socket.receive('state', opening));
  const card = () => container.querySelector('[role="dialog"][aria-label="Your role"]');
  expect(card().textContent).not.toMatch(/mafia|villager/i);
  act(() => button('Reveal my role').click());
  expect(card().querySelector('h2').textContent).toBe(role);
  for (const p of players) expect(card().textContent).not.toContain(p.name);
  act(() => button('Enter game').click());
  expect(card()).toBeNull();
  act(() => button('View my role').click());
  expect(card().textContent).not.toMatch(/mafia|villager/i);
  act(() => button('Skip reveal').click());
  expect(card()).toBeNull();
  act(() => socket.receive('state', {
    ...opening, phase: 'voting', killedPlayer: { id: 'host', name: 'Ada' },
  }));
  expect(card()).toBeNull();
});

test('a three-player opening ballot shows a sealed role once and accepts a vote', () => {
  const socket = mount();
  const ballot = {
    ...lobby, phase: 'voting', round: 1, role: 'villager',
    eligibleTargets: players.map(p => p.id), deadline: Date.now() + 90000,
  };
  act(() => socket.receive('state', ballot));
  const card = container.querySelector('[role="dialog"][aria-label="Your role"]');
  expect(card.textContent).not.toMatch(/mafia|villager/i);
  act(() => button('Reveal my role').click());
  expect(card.querySelector('h2').textContent).toBe('Villager');
  act(() => button('Enter game').click());
  act(() => socket.receive('state', { ...ballot, voteCounts: { third: 1 } }));
  expect(container.querySelector('[role="dialog"]')).toBeNull();
  act(() => container.querySelector('button.target').click());
  expect(socket.emit).toHaveBeenCalledWith('vote', { roomId: 'ABC123', targetId: 'host' });
});

test('the roster and elimination report do not identify individual roles, including after game over', () => {
  const socket = mount();
  // Even a record from an older server with extra fields must not expose a role.
  const result = {
    ...lobby, phase: 'results', round: 1, role: 'villager',
    players: players.map(p => ({ ...p, role: p.id === 'host' ? 'mafia' : 'villager' })),
    result: { outcome: 'eliminated', player: { id: 'host', name: 'Ada', role: 'mafia' } },
  };
  for (const state of [result, { ...result, phase: 'gameover', winner: 'villagers' }]) {
    act(() => socket.receive('state', state));
    const reports = [...container.querySelectorAll('p')].filter(p => p.textContent.includes('Ada was eliminated'));
    expect(reports.length).toBeGreaterThan(0);
    for (const report of reports) expect(report.textContent).not.toMatch(/mafia|villager/i);
    for (const row of container.querySelectorAll('li')) {
      expect(row.textContent).not.toMatch(/mafia|villager/i);
    }
  }
  expect(container.textContent).toMatch(/villagers win/i);
});

test('pausing a scene switches to its still frame until playback resumes', () => {
  mount();
  expect(container.querySelector('video')).not.toBeNull();
  act(() => button('Pause animation').click());
  expect(container.querySelector('video')).toBeNull();
  act(() => button('Play animation').click());
  expect(container.querySelector('video')).not.toBeNull();
});

test('the system reduced-motion preference starts the game with a still scene', () => {
  const previous = window.matchMedia;
  window.matchMedia = query => ({
    matches: query === '(prefers-reduced-motion: reduce)',
    addEventListener() {},
    removeEventListener() {},
  });
  try {
    mount();
    expect(container.querySelector('video')).toBeNull();
    expect(button('Create Room')).toBeDefined();
  } finally {
    if (previous) window.matchMedia = previous;
    else delete window.matchMedia;
  }
});
