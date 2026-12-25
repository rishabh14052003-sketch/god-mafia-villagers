import React, { useEffect, useRef, useState } from 'react';

export function useMotion() {
  const [reduced, setReduced] = useState(() => Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches));
  const [paused, setPaused] = useState(() => {
    try { return localStorage.getItem('harbor.motion') === 'paused'; } catch { return false; }
  });
  useEffect(() => {
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (!media) return undefined;
    const update = () => setReduced(media.matches);
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  }, []);
  function toggle() {
    try { localStorage.setItem('harbor.motion', paused ? 'play' : 'paused'); } catch { /* optional preference */ }
    setPaused(!paused);
  }
  return { paused: paused || reduced, reduced, toggle };
}

function Film({ scene, paused }) {
  const src = (process.env.PUBLIC_URL || '') + '/scenes/' + scene;
  return (
    <div className="film" style={{ backgroundImage: 'url("' + src + '.jpg")' }} aria-hidden="true">
      {!paused && <video key={scene} muted autoPlay loop playsInline poster={src + '.jpg'} preload="auto">
        <source src={src + '.webm'} type="video/webm" />
      </video>}
    </div>
  );
}

export function Stage({ scene, motion, phaseKey, openingScene, children }) {
  const [skipped, setSkipped] = useState(false);
  const opening = openingScene && !skipped && !motion.paused;
  useEffect(() => {
    if (!opening) return undefined;
    const timeout = setTimeout(() => setSkipped(true), 4200);
    return () => clearTimeout(timeout);
  }, [opening]);
  return (
    <section className="stage">
      <Film scene={opening ? openingScene : scene} paused={motion.paused} />
      <div className="stage-shade" />
      {opening && <button className="skip-scene" type="button" onClick={() => setSkipped(true)}>Skip scene</button>}
      {!motion.reduced && <button type="button" className="motion-button" onClick={motion.toggle}
        aria-label={motion.paused ? 'Play animation' : 'Pause animation'} title={motion.paused ? 'Play animation' : 'Pause animation'}>
        <span className={motion.paused ? 'play-mark' : 'pause-mark'} aria-hidden="true" />
      </button>}
      <div className="stage-caption" key={phaseKey}>{children}</div>
      <div className="film-cut" aria-hidden="true" key={'cut-' + phaseKey} />
    </section>
  );
}

export function Dialog({ label, onClose, children, className = '' }) {
  const surface = useRef(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const panel = surface.current;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panel.focus();
    const keydown = event => {
      if (event.key === 'Escape') { event.preventDefault(); close.current(); }
      if (event.key !== 'Tab') return;
      const buttons = Array.from(panel.querySelectorAll('button:not([disabled]), [href], input:not([disabled])'));
      if (!buttons.length) { event.preventDefault(); return; }
      const index = buttons.indexOf(document.activeElement);
      if (event.shiftKey && index <= 0) { event.preventDefault(); buttons[buttons.length - 1].focus(); }
      else if (!event.shiftKey && (index < 0 || index === buttons.length - 1)) { event.preventDefault(); buttons[0].focus(); }
    };
    panel.addEventListener('keydown', keydown);
    return () => {
      document.body.style.overflow = overflow;
      panel.removeEventListener('keydown', keydown);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return <div className="scrim" onClick={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section className={'dialog ' + className} ref={surface} tabIndex={-1} role="dialog" aria-modal="true" aria-label={label}>
      {children}
    </section>
  </div>;
}

export function RoleReveal({ role, solo, motion, onClose }) {
  const [revealed, setRevealed] = useState(false);
  const mafia = role === 'mafia';
  const mafiaTip = solo ? 'Vote during the day. If night falls, choose a Villager to eliminate.'
    : 'Choose another player at night. Other Mafia are hidden, so your choice can hit a teammate.';
  const villagerTip = solo ? 'Watch the votes and choose the computer player you suspect is Mafia.'
    : 'Listen to the village and vote for the player you suspect.';
  return <Dialog label="Your role" onClose={onClose} className="role-reveal">
    <Film scene={revealed && mafia ? 'storm' : 'night'} paused={motion.paused} />
    {revealed && <img className={'portrait ' + role} src={(process.env.PUBLIC_URL || '') + '/scenes/' + role + '-card.jpg'} alt="" />}
    <div className={'reveal-content ' + (revealed ? 'open ' + role : 'sealed')} key={String(revealed)}>
      <div className={'seal ' + (revealed && mafia ? 'red' : '')} aria-hidden="true">
        <span className={revealed && mafia ? 'eclipse' : 'lantern'} />
      </div>
      <div className="eyebrow">Private assignment</div>
      <h2>{revealed ? (mafia ? 'Mafia' : 'Villager') : 'Your role'}</h2>
      <p>{!revealed ? 'Open your assignment when only you can see the screen.'
        : mafia ? mafiaTip : villagerTip}</p>
      <button type="button" className="action" onClick={revealed ? onClose : () => setRevealed(true)}>
        {revealed ? 'Enter game' : 'Reveal my role'}
      </button>
      {!revealed && <button type="button" className="text-button" onClick={onClose}>Skip reveal</button>}
    </div>
  </Dialog>;
}
