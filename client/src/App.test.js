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
  return [...container.querySelectorAll('button')].find(el => el.textContent.trim() === name);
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
  phase: 'waiting', round: 0, role: null, mafiaPlayers: [], eligibleTargets: [],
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

test('an eliminated player receives phase updates without action buttons', () => {
  const socket = mount();
  const spectator = {
    ...lobby, phase: 'voting', role: 'villager', round: 1,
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
