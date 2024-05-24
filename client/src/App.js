import React, { useEffect, useRef, useState } from 'react';
import useRoomConnection from './useRoomConnection';
import './App.css';

const roleNames = { mafia: 'Mafia', god: 'God', villager: 'Villager' };

function Home({ invitedRoom, enabled, send }) {
  const [mode, setMode] = useState(invitedRoom ? 'join' : 'create');
  const [code, setCode] = useState(invitedRoom);
  const [name, setName] = useState('');
  const joining = mode === 'join';
  const valid = name.trim() && (!joining || /^[A-Z0-9]{6}$/.test(code));

  function submit(event) {
    event.preventDefault();
    if (!enabled || !valid) return;
    if (joining) send('joinRoom', { roomId: code, playerName: name.trim() });
    else send('createRoom', name.trim());
  }

  return (
    <>
      <h1 className="title">God Mafia and Villagers</h1>
      <p className="subtitle">A multiplayer social deduction game</p>
      <div className="tabs" role="group" aria-label="Room options">
        <button className={joining ? 'tab' : 'tab active'} aria-pressed={!joining}
          onClick={() => setMode('create')}>Create Room</button>
        <button className={joining ? 'tab active' : 'tab'} aria-pressed={joining}
          onClick={() => setMode('join')}>Join Room</button>
      </div>
      <form className="form" onSubmit={submit}>
        <label htmlFor="player-name">Player name</label>
        <input id="player-name" className="input" value={name} maxLength={40}
          autoComplete="nickname" required onChange={event => setName(event.target.value)} />
        {joining && <>
          <label htmlFor="room-code">Room code</label>
          <input id="room-code" className="input" value={code} required
            maxLength={6} pattern="[A-Z0-9]{6}" autoComplete="off" spellCheck={false}
            onChange={event => setCode(event.target.value.trim().toUpperCase())} />
        </>}
        <button className="button primary" type="submit" disabled={!enabled || !valid}>
          {joining ? 'Join Game' : 'Create New Room'}
        </button>
      </form>
      <section className="rules">
        <h2>Game rules</h2>
        <ul>
          <li><strong>Mafia</strong> choose a victim each night. The first valid choice settles the night.</li>
          <li><strong>God</strong> knows the Mafia and helps the villagers identify them.</li>
          <li><strong>Living players</strong> have 90 seconds to vote. A tie or an empty ballot eliminates nobody.</li>
          <li><strong>Villagers win</strong> when all Mafia are gone. Mafia win when they equal or outnumber the other living players.</li>
        </ul>
      </section>
    </>
  );
}

function Invite({ roomId }) {
  const [feedback, setFeedback] = useState('');
  const field = useRef(null);
  const invite = new URL(window.location.pathname, window.location.origin);
  invite.searchParams.set('room', roomId);

  async function copy() {
    try {
      await navigator.clipboard.writeText(invite.href);
      setFeedback('Invite link copied.');
    } catch {
      // LAN HTTP origins often have no Clipboard API.
      field.current?.focus();
      field.current?.select();
      setFeedback('Select and copy the invite link above.');
    }
  }

  return (
    <div className="invite">
      <label htmlFor="invite-link">Invite link</label>
      <input ref={field} id="invite-link" className="input" readOnly value={invite.href}
        onFocus={event => event.target.select()} />
      <button className="button secondary" onClick={copy}>Copy invite link</button>
      <span role="status">{feedback}</span>
    </div>
  );
}

function Roster({ state }) {
  return (
    <section className="players-list">
      <h2>Players ({state.players.length})</h2>
      <ul>{state.players.map(player => (
        <li className="player-card" key={player.id}>
          <span>{player.name}{player.id === state.playerId && ' (you)'}</span>
          <span className="badges">
            {player.id === state.hostId && <span className="badge admin">Host</span>}
            {state.phase === 'gameover' && <span className="badge">{roleNames[player.role]}</span>}
            {!player.isAlive && <span className="badge dead">Eliminated</span>}
            {!player.connected && <span className="badge">Offline</span>}
          </span>
        </li>
      ))}</ul>
    </section>
  );
}

function Countdown({ deadline }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <p className="timer" role="timer">Time remaining: {seconds}s</p>;
}

function Result({ result }) {
  if (!result) return null;
  if (result.outcome === 'tie') return <p>The vote tied. Nobody was eliminated.</p>;
  if (result.outcome === 'noVotes') return <p>No votes were cast. Nobody was eliminated.</p>;
  return <p>{result.player.name} was eliminated. Their role was {roleNames[result.player.role]}.</p>;
}

function Round({ state, enabled, send }) {
  const { phase, role, roomId, players, eligibleTargets, voteCounts } = state;
  const alive = players.find(player => player.id === state.playerId)?.isAlive;
  const targets = players.filter(player => eligibleTargets.includes(player.id));
  const night = phase === 'night';

  return (
    <>
      <header className="game-header">
        <h1>Round {state.round}</h1>
        <p className="role-display">Your role: {roleNames[role]}</p>
      </header>
      {!alive && <p className="spectator" role="status"><strong>Spectating</strong> · You were eliminated. Follow the rest of the game here.</p>}
      <section className={'phase-content ' + phase}>
        <h2 aria-live="polite">{{ night: 'Night', voting: 'Voting', results: 'Voting results' }[phase]}</h2>
        {night && alive && role === 'god' && (
          <div className="god-info">
            <h3>Known Mafia</h3>
            <p>{state.mafiaPlayers.map(player => player.name).join(', ')}</p>
          </div>
        )}
        {night && (!alive || role !== 'mafia') && <p>Waiting for the Mafia to choose.</p>}
        {phase === 'voting' && <>
          {state.deadline && <Countdown key={state.deadline} deadline={state.deadline} />}
          {state.killedPlayer && <p className="killed-announcement">{state.killedPlayer.name} was killed last night.</p>}
        </>}
        {alive && targets.length > 0 && (night || phase === 'voting') && <>
          <h3>{night ? 'Choose a victim' : 'Vote to eliminate a suspect'}</h3>
          <div className="players-grid">
            {targets.map(player => (
              <div key={player.id} className="player-vote-card">
                <button className={'player-button ' + (night ? 'kill' : 'vote')}
                  disabled={!enabled} aria-pressed={night ? undefined : state.myVote === player.id}
                  onClick={() => send(night ? 'mafiaKill' : 'vote', { roomId, targetId: player.id })}>
                  {player.name}
                </button>
                {!night && <span className="vote-count">
                  {voteCounts[player.id] || 0} votes{state.myVote === player.id && ' · Your vote'}
                </span>}
              </div>
            ))}
          </div>
        </>}
        {phase === 'voting' && !alive && (
          <ul className="spectator-votes">{players.filter(player => player.isAlive).map(player =>
            <li key={player.id}>{player.name} · {voteCounts[player.id] || 0} votes</li>
          )}</ul>
        )}
        {phase === 'results' && <>
          <Result result={state.result} />
          <p className="waiting">The next round starts shortly.</p>
        </>}
      </section>
    </>
  );
}

function Room({ state, enabled, send }) {
  const { phase, roomId } = state;
  const host = state.hostId === state.playerId;
  const enoughPlayers = state.players.filter(player => player.connected).length >= 3;
  return (
    <>
      {phase === 'waiting' && <>
        <h1 className="title">Game Lobby</h1>
        <p className="room-info">Room code <strong>{roomId}</strong></p>
        <Invite roomId={roomId} />
        {host && <button className="button primary" disabled={!enabled || !enoughPlayers}
          onClick={() => send('startGame', roomId)}>Start Game</button>}
        <p className="waiting" role="status">{!enoughPlayers ? 'At least 3 connected players are needed.'
          : !host ? 'Waiting for the host to start.' : ''}</p>
      </>}
      {phase === 'gameover' && <>
        <h1 className="title">Game over</h1>
        <section className={'result ' + state.winner}>
          <h2>{state.winner === 'mafia' ? 'Mafia win!' : 'Villagers win!'}</h2>
          {state.killedPlayer && <p>{state.killedPlayer.name} was killed last night.</p>}
          <Result result={state.result} />
        </section>
        {host ? <button className="button primary" disabled={!enabled}
          onClick={() => send('rematch', roomId)}>{enoughPlayers ? 'Rematch' : 'Reopen lobby'}</button>
          : <p className="waiting">Waiting for the host to start the next game.</p>}
      </>}
      {phase !== 'waiting' && phase !== 'gameover' && <Round state={state} enabled={enabled} send={send} />}
      <Roster state={state} />
    </>
  );
}

export default function App() {
  const [invitedRoom] = useState(() =>
    (new URLSearchParams(window.location.search).get('room') || '').trim().toUpperCase());
  const { state, status, error, entering, send } = useRoomConnection(invitedRoom);
  const ready = status === 'ready';
  const connectionMessages = {
    connecting: 'Connecting to the game server…',
    resuming: 'Restoring your seat…',
    offline: 'Connection lost. Reconnecting…'
  };

  return (
    <main className="App">
      <div className="container">
        {!ready && <p className="connection-status" role="status">{connectionMessages[status]}</p>}
        {error && <p className="error" role="alert">{error}</p>}
        {state ? <Room state={state} enabled={ready} send={send} />
          : <Home invitedRoom={invitedRoom} enabled={ready && !entering} send={send} />}
      </div>
    </main>
  );
}
