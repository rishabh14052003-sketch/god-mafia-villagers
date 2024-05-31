import { inviteLinks } from './inviteLinks';

test.each(['localhost', '127.0.0.1', '[::1]'])('invites from %s keep the frontend port and path', host => {
  const links = inviteLinks('http://' + host + ':3002/play/?old=value#room', 'A784A4', ['192.168.1.26'], '');
  expect(links).toEqual(['http://192.168.1.26:3002/play/?room=A784A4']);
});

test('a hosted frontend keeps its own address even if the backend has a LAN address', () => {
  expect(inviteLinks('https://game.example/village/', 'ABC123', ['192.168.1.25'], ''))
    .toEqual(['https://game.example/village/?room=ABC123']);
});

test('a configured public game URL takes precedence', () => {
  expect(inviteLinks('http://localhost:3002/', 'ABC123', ['192.168.1.25'], 'https://play.example/game/'))
    .toEqual(['https://play.example/game/?room=ABC123']);
});

test('no loopback invite is offered when a shareable address is unavailable', () => {
  expect(inviteLinks('http://localhost:3002', 'ABC123', [], '')).toEqual([]);
});
