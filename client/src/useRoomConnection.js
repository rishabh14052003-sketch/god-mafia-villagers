import { useEffect, useRef, useState } from 'react';
import io from 'socket.io-client';

const sessionKey = 'god-mafia-villagers.seat';

function readSeat(invitedRoom) {
  // A fresh invite opens the join form even if the browser copied an opener's storage.
  if (invitedRoom) return null;
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(sessionKey));
    if (saved?.roomId && saved.token) {
      return saved;
    }
  } catch {
    // A tab with unavailable storage can still play and reconnect while open.
  }
  return null;
}

function saveSeat(seat) {
  try {
    if (seat) window.sessionStorage.setItem(sessionKey, JSON.stringify(seat));
    else window.sessionStorage.removeItem(sessionKey);
  } catch {
    // The in-memory seat remains usable during this visit.
  }
}

function serverAddress() {
  if (process.env.REACT_APP_SERVER_URL) return process.env.REACT_APP_SERVER_URL;
  const address = new URL(window.location.origin);
  if (process.env.NODE_ENV === 'development') address.port = '3001';
  return address.origin;
}

export default function useRoomConnection(invitedRoom) {
  const socketRef = useRef(null);
  const [initialSeat] = useState(() => readSeat(invitedRoom));
  const seatRef = useRef(initialSeat);
  const [state, setState] = useState(null);
  const [status, setStatus] = useState('connecting');
  const [error, setError] = useState('');
  const [entering, setEntering] = useState(false);

  useEffect(() => {
    const socket = io(serverAddress(), { autoConnect: false });
    socketRef.current = socket;
    socket.on('connect', () => {
      if (seatRef.current) {
        setStatus('resuming');
        socket.emit('resumeRoom', seatRef.current);
      } else {
        setStatus('ready');
      }
    });
    const onDisconnect = () => {
      setStatus('offline');
      setEntering(false);
    };
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onDisconnect);
    socket.on('session', seat => {
      seatRef.current = seat;
      saveSeat(seat);
      const url = new URL(window.location.href);
      if (url.searchParams.has('room')) {
        url.searchParams.delete('room');
        window.history.replaceState(window.history.state, '', url);
      }
    });
    socket.on('state', snapshot => {
      setState(snapshot);
      setStatus('ready');
      setEntering(false);
      setError('');
    });
    socket.on('roomError', message => {
      setError(message);
      setEntering(false);
    });
    socket.on('sessionExpired', message => {
      seatRef.current = null;
      saveSeat(null);
      setState(null);
      setStatus('ready');
      setEntering(false);
      setError(message);
    });
    socket.connect();
    return () => {
      socket.off();
      socket.disconnect();
      socketRef.current = null;
    };
  }, []);

  function send(event, data) {
    if (!socketRef.current?.connected || status !== 'ready') return;
    setError('');
    if (event === 'createRoom' || event === 'joinRoom') setEntering(true);
    socketRef.current.emit(event, data);
  }

  return { state, status, error, entering, send };
}
