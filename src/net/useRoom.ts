import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { puzzleById } from '../data/library';
import type { PieceRecord } from '../engine/store';
import { backend } from './index';
import { useName } from './identity';
import type { PlayerRow, Presence, RoomChannel, RoomEvent, RoomInfo } from './types';

export type RoomError = 'room_not_found' | 'room_full' | 'room_private' | 'offline';

export type RoomState =
  | { phase: 'need-name' }
  | { phase: 'joining' }
  | { phase: 'error'; error: RoomError }
  | { phase: 'ready' };

export interface RoomListeners {
  onEvent?: (ev: RoomEvent, from: string) => void;
  onPieces?: (records: PieceRecord[]) => void;
}

/**
 * Join a room by code (asking for a name first), then stay subscribed:
 * room settings, players, who is online, and the partner's events.
 */
export function useRoom(code: string, listeners: RoomListeners = {}) {
  const name = useName();
  const navigate = useNavigate();
  const [state, setState] = useState<RoomState>(name ? { phase: 'joining' } : { phase: 'need-name' });
  const [room, setRoom] = useState<RoomInfo | null>(null);
  const [players, setPlayers] = useState<PlayerRow[]>([]);
  const [online, setOnline] = useState<Presence[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const channel = useRef<RoomChannel | null>(null);
  const live = useRef(listeners);
  live.current = listeners;

  useEffect(() => {
    let cancelled = false;
    setState({ phase: 'joining' });
    (async () => {
      // A name is only for a partner to see. Coming back to your own Solo puzzle needs none.
      if (!name) {
        const mine = await backend.myRooms().catch(() => []);
        if (cancelled) return;
        if (!mine.some((m) => m.code === code && m.capacity === 1)) { setState({ phase: 'need-name' }); return; }
      }
      try {
        const uid = await backend.userId();
        const r = await backend.joinRoom(code, name);
        const ps = await backend.players(r.id);
        if (cancelled) return;
        setMe(uid);
        setRoom(r);
        setPlayers(ps);
        // Keep the stored name in step with the device's name.
        if (name && ps.find((p) => p.userId === uid)?.name !== name) backend.rename(r.id, name);
        channel.current = backend.connect(r, { userId: uid, name }, {
          onPresence: setOnline,
          onRoom: setRoom,
          onPlayers: setPlayers,
          onEvent: (ev, from) => {
            if (ev.type === 'kick') {
              if (ev.userId === uid) {
                // The host took us out: go home and say so.
                navigate('/', { replace: true, state: { notice: `${ev.by} removed you from ${ev.title}.` } });
              }
              return;
            }
            if (ev.type === 'deleted') {
              navigate('/', { replace: true, state: { notice: `${ev.by} deleted ${ev.title}.` } });
              return;
            }
            if (ev.type === 'left') {
              setPlayers((ps) => ps.filter((p) => p.userId !== ev.userId));
              return;
            }
            live.current.onEvent?.(ev, from);
          },
          onPieces: (recs) => live.current.onPieces?.(recs),
        });
        setState({ phase: 'ready' });
      } catch (e) {
        if (cancelled) return;
        const msg = (e as Error).message;
        setState({ phase: 'error', error: msg === 'room_not_found' || msg === 'room_full' || msg === 'room_private' ? msg : 'offline' });
      }
    })();
    return () => {
      cancelled = true;
      channel.current?.close();
      channel.current = null;
    };
  }, [code, name, navigate]);

  const send = useCallback((ev: RoomEvent) => channel.current?.send(ev), []);

  const partner = players.find((p) => p.userId !== me) ?? null;
  const partnerOnline = !!partner && online.some((p) => p.userId === partner.userId);
  const isHost = !!room && room.hostId === me;

  /** Host only: take the partner out, tell them, and drop them from the list here. */
  const removePartner = useCallback(async () => {
    if (!room || !partner) return;
    await backend.removePlayer(room.id, partner.userId);
    channel.current?.send({ type: 'kick', userId: partner.userId, by: name, title: puzzleById(room.puzzleId).title });
    setPlayers((ps) => ps.filter((p) => p.userId !== partner.userId));
  }, [room, partner, name]);

  return { state, room, setRoom, players, me, partner, partnerOnline, isHost, send, name, removePartner };
}
