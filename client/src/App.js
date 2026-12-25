import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import useRoomConnection from './useRoomConnection';
import { inviteLinks } from './inviteLinks';
import { Dialog, RoleReveal, Stage, useMotion } from './Cinema';
import './App.css';

function HomeForm({ invitedRoom, enabled, send }) {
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
  return <section className="panel entry">
    <div className="eyebrow">Game lobby</div>
    <h2>Enter the village.</h2>
    <div className="tabs" role="group" aria-label="Room options">
      <button type="button" aria-pressed={!joining} onClick={() => setMode('create')}>Create Room</button>
      <button type="button" aria-pressed={joining} onClick={() => setMode('join')}>Join Room</button>
    </div>
    <form onSubmit={submit} className="stack">
      <div className="field">
        <label htmlFor="player-name">Player name</label>
        <input id="player-name" placeholder="Enter your name" value={name} maxLength={40}
          autoComplete="nickname" required onChange={event => setName(event.target.value)} />
      </div>
      {joining && <div className="field">
        <label htmlFor="room-code">Room code</label>
        <input id="room-code" placeholder="6-character code" value={code} required maxLength={6}
          pattern="[A-Z0-9]{6}" autoComplete="off" spellCheck={false}
          onChange={event => setCode(event.target.value.trim().toUpperCase())} />
      </div>}
      <button className="action arrow" type="submit" disabled={!enabled || !valid}>
        {joining ? 'Join Game' : 'Create New Room'}
      </button>
    </form>
    {!joining && <p className="help">Playing alone? Create a room, then choose Play Solo.</p>}
  </section>;
}

function Rules({ close }) {
  return <Dialog label="Game rules" onClose={close}>
    <div className="dialog-body">
      <div className="eyebrow">How to play</div><h2>Game rules</h2>
      <dl className="rules">
        <dt>Solo play</dt><dd>Create a room and choose Play Solo to play with two computer players. They cast their own votes and take their night actions automatically.</dd>
        <dt>Private roles</dt><dd>Everyone receives a private Mafia or Villager assignment. Keep yours to yourself.</dd>
        <dt>First round</dt><dd>With three players, everyone discusses and votes before the first night. With four or more, the game starts at night.</dd>
        <dt>Night</dt><dd>The Mafia choose a living player. The first valid choice ends the night.</dd>
        <dt>Voting</dt><dd>Discuss your suspicions. Living players have 90 seconds to vote. A tied or empty ballot eliminates nobody.</dd>
        <dt>Winning</dt><dd>Villagers win when all Mafia are gone. Mafia win when they equal or outnumber the other living players.</dd>
      </dl>
      <button type="button" className="action" onClick={close}>Back to game</button>
    </div>
  </Dialog>;
}

function Invite({ roomId, lanHosts }) {
  const [feedback, setFeedback] = useState('');
  const [selection, setSelection] = useState('');
  const field = useRef(null);
  const links = inviteLinks(window.location.href, roomId, lanHosts);
  const invite = links.includes(selection) ? selection : links[0];
  if (!invite) return <p className="help">Open the game using this computer’s network address to share an invite link.</p>;
  async function copy() {
    try {
      await navigator.clipboard.writeText(invite);
      setFeedback('Invite link copied.');
    } catch {
      field.current?.focus();
      field.current?.select();
      setFeedback('Copy the selected link to invite a friend.');
    }
  }
  return <div className="invite">
    {links.length > 1 && <>
      <label htmlFor="invite-network">Network address</label>
      <select id="invite-network" value={invite} onChange={event => {
        setSelection(event.target.value);
        setFeedback('');
      }}>
        {links.map(link => <option key={link} value={link}>{new URL(link).host}</option>)}
      </select>
    </>}
    <label htmlFor="invite-link">Invite link</label>
    <div className="invite-field">
      <input ref={field} id="invite-link" readOnly value={invite} onFocus={event => event.target.select()} />
      <button type="button" onClick={copy} aria-label="Copy invite link">Copy</button>
    </div>
    {feedback && <small role="status">{feedback}</small>}
  </div>;
}

function Roster({ state }) {
  return <section className="roster">
    <h3>Players <span>{state.players.length}</span></h3>
    <ul>{state.players.map(player => <li className="player-card" key={player.id}>
      <span aria-hidden="true" className={'avatar' + (player.isAlive ? '' : ' out')}>{Array.from(player.name)[0]}</span>
      <span className="player-name">{player.name}{player.id === state.playerId && <small> (you)</small>}</span>
      <span className="tags">
        {player.id === state.hostId && <span>Host</span>}
        {player.isBot && <span>Computer</span>}
        {!player.isAlive && <span>Eliminated</span>}
        {!player.isBot && !player.connected && <span>Offline</span>}
      </span>
    </li>)}</ul>
  </section>;
}

function Countdown({ deadline }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  return <span role="timer" aria-label={seconds + ' seconds left'} className="timer">
    {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}
  </span>;
}

function outcome(result) {
  if (!result) return '';
  if (result.outcome === 'tie') return 'The vote tied. Nobody was eliminated.';
  if (result.outcome === 'noVotes') return 'No votes were cast. Nobody was eliminated.';
  return result.player.name + ' was eliminated.';
}

function Lobby({ state, enabled, send }) {
  const host = state.hostId === state.playerId;
  const connected = state.players.filter(p => p.connected).length;
  const canPlaySolo = host && state.players.length === 1 && connected === 1;
  return <>
    <div className="eyebrow">Room code</div><p className="room-code">{state.roomId}</p>
    <Invite roomId={state.roomId} lanHosts={state.inviteHosts} />
    {canPlaySolo && <>
      <button type="button" className="action arrow" disabled={!enabled}
        onClick={() => send('startSolo', state.roomId)}>Play Solo</button>
      <p className="help">Play Solo adds two computer players. To play with friends, share the invite above.</p>
    </>}
    {host && !canPlaySolo && <button type="button" className="action arrow" disabled={!enabled || connected < 3}
      onClick={() => send('startGame', state.roomId)}>Start Game</button>}
    {!canPlaySolo && (connected < 3 || !host) && <p className="help">{connected < 3 ? 'At least 3 connected players are needed.' : 'Waiting for the host to start.'}</p>}
  </>;
}

function Actions({ state, enabled, send, onRole }) {
  const { players, phase, voteCounts, playerId, roomId } = state;
  const alive = players.find(player => player.id === playerId)?.isAlive;
  const night = phase === 'night';
  const targets = players.filter(player => state.eligibleTargets.includes(player.id));
  return <>
    <div className="action-header"><span className="eyebrow">{state.solo && 'Solo · '}Round {state.round}</span>
      <button type="button" className="small-button" onClick={onRole}>View my role</button></div>
    {!alive && <p className="spectator" role="status"><strong>Spectating</strong> · You were eliminated.</p>}
    {phase === 'results' ? <><h2>The verdict</h2><p>{outcome(state.result)}</p><p className="help">The next round starts shortly.</p></>
      : <>
        <h2>{night ? (targets.length ? 'Choose a victim' : 'Night watch') : 'Cast your vote'}</h2>
        {night && !targets.length && <p>{state.solo ? 'The computer player is choosing a victim.' : 'The village is waiting for a night action.'}</p>}
        {!night && <div className="ballot-time"><span>Ballot closes in</span>
          {state.deadline && <Countdown key={state.deadline} deadline={state.deadline} />}</div>}
        {alive && targets.length > 0 && <div className="targets">
          {targets.map(player => <button key={player.id} className="target" disabled={!enabled} type="button"
            aria-pressed={night ? undefined : state.myVote === player.id}
            onClick={() => send(night ? 'mafiaKill' : 'vote', { roomId, targetId: player.id })}>
            <span>{player.name}</span>{!night && <small>{voteCounts[player.id] || 0} votes</small>}
          </button>)}
        </div>}
        {!night && !alive && <ul className="tallies">{players.filter(p => p.isAlive).map(p =>
          <li key={p.id}>{p.name}<span>{voteCounts[p.id] || 0} votes</span></li>)}</ul>}
      </>}
  </>;
}

function RoomPanel({ state, enabled, send, onRole }) {
  const enough = state.players.filter(p => p.connected).length >= 3;
  return <section className="panel room-panel">
    <div key={state.phase} className="phase-panel">
      {state.phase === 'waiting' ? <Lobby state={state} enabled={enabled} send={send} />
        : state.phase === 'gameover' ? <>
          <div className="eyebrow">Game over</div><h2>Play again?</h2>
          {state.hostId === state.playerId ? <>
            <button className="action arrow" type="button" disabled={!enabled}
              onClick={() => send('rematch', state.roomId)}>{state.solo ? 'Play Solo Again' : enough ? 'Rematch' : 'Reopen lobby'}</button>
            {state.solo && <button className="small-button" type="button" disabled={!enabled}
              onClick={() => send('returnToLobby', state.roomId)}>Back to lobby</button>}
          </> : <p>Waiting for the host to start the next game.</p>}
        </> : <Actions state={state} enabled={enabled} send={send} onRole={onRole} />}
    </div>
    <Roster state={state} />
  </section>;
}

function FilmCaption({ state }) {
  if (!state) return <>
    <div className="scene-kicker"><i /> Social deduction game</div>
    <h1 className="cover-title" aria-label="Mafia & Villagers">Mafia <em>&amp;</em><br />Villagers</h1>
    <p>Find the Mafia before the village falls.</p>
  </>;
  const captions = {
    waiting: ['Gathering at the harbor', 'Game Lobby', 'Invite your friends to take a seat.'],
    night: ['After dark', 'Night', 'The village waits for morning.'],
    voting: ['Daybreak', 'Voting', state.killedPlayer ? state.killedPlayer.name + ' was killed last night.'
      : state.solo ? 'Cast your vote. The computer players will cast theirs automatically.' : 'Discuss your suspicions before the ballot closes.'],
    results: ['The count is in', 'Voting results', outcome(state.result)],
    gameover: ['Game over', state.winner === 'mafia' ? 'Mafia win!' : 'Villagers win!',
      outcome(state.result) || (state.killedPlayer ? state.killedPlayer.name + ' was killed last night.' : 'The game has ended.')]
  };
  const [label, title, detail] = captions[state.phase];
  return <><div className="scene-kicker"><i />{label}</div><h1>{title}</h1><p>{detail}</p></>;
}

export default function App() {
  const [invitedRoom] = useState(() => (new URLSearchParams(window.location.search).get('room') || '').trim().toUpperCase());
  const { state, status, error, entering, send } = useRoomConnection(invitedRoom);
  const motion = useMotion();
  const [overlay, setOverlay] = useState(null);
  const phase = state?.phase || 'home';
  const round = state?.round;
  const role = state?.role;
  const openingBallot = phase === 'voting' && round === 1 && state.players.length === 3 && !state.killedPlayer;
  useLayoutEffect(() => {
    if (role && ((phase === 'night' && round === 1) || openingBallot)) setOverlay('role');
    else if (phase === 'home' || phase === 'waiting' || phase === 'gameover') setOverlay(current => current === 'role' ? null : current);
  }, [phase, round, role, openingBallot]);
  const scene = phase === 'results' && state.result?.outcome === 'eliminated' ? 'departure'
    : phase === 'gameover' && state.winner === 'mafia' ? 'storm'
    : ['voting', 'results', 'gameover'].includes(phase) ? 'dawn' : 'night';
  const departure = phase === 'gameover' && (state.result?.outcome === 'eliminated' || (!state.result && state.killedPlayer));
  const ready = status === 'ready';
  const statusText = { ready: 'Server online', connecting: 'Connecting…', resuming: 'Restoring seat…', offline: 'Reconnecting…' }[status];
  return <main className={'app' + (motion.paused ? ' motion-off' : '')}>
    <div inert={overlay ? '' : undefined} aria-hidden={overlay ? true : undefined}>
    <header className="masthead"><div className="mast-inner">
      <div className="wordmark"><span className="brand-mark" aria-hidden="true"><i className="lantern" /></span>Lampwick Harbor</div>
      <div className="nav"><span className={'connection' + (ready ? ' online' : '')} role="status"><i />{statusText}</span>
        <button type="button" className="rules-button" onClick={() => setOverlay('rules')}><span aria-hidden="true">?</span>Game rules</button></div>
    </div></header>
    <div className="layout">
      {error && <p className="error" role="alert">{error}</p>}
      <Stage key={phase + (round || '')} scene={scene} openingScene={departure ? 'departure' : null} motion={motion} phaseKey={phase + (round || '')}>
        <FilmCaption state={state} />
      </Stage>
      <aside>{state ? <RoomPanel state={state} enabled={ready} send={send} onRole={() => setOverlay('role')} />
        : <HomeForm enabled={ready && !entering} send={send} invitedRoom={invitedRoom} />}</aside>
    </div>
    {!state && <div className="game-facts"><span>Solo or multiplayer</span><i /><span>Private roles</span><i /><span>90-second ballots</span></div>}
    </div>
    {overlay === 'rules' && <Rules close={() => setOverlay(null)} />}
    {overlay === 'role' && role && <RoleReveal role={role} solo={state.solo} motion={motion} onClose={() => setOverlay(null)} />}
  </main>;
}
