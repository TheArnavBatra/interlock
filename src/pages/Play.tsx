import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DailyEnded, useDailyOver } from './DailyEnded';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Avatar, AvatarStack, Button, Card, Chip, IconButton, Label, Segmented, ToastRegion, useToast } from '../ui/components';
import { RemovePartner } from '../ui/RemovePartner';
import { PlayersSheet } from '../ui/PlayersSheet';
import { SettingsDialog } from '../ui/SettingsDialog';
import { NameSheet } from '../ui/NameSheet';
import { Board, type BoardHandle, type Motion, type RemoteHold } from '../board/Board';
import { Effects, PartnerCursor, type CursorTarget, type Fx } from '../board/Overlays';
import { isArtGone, loadArt, type Art } from '../engine/art';
import { buildPuzzle, freshRecords } from '../engine/build';
import { makeSprites, releaseSprites, type Sprite } from '../engine/sprites';
import { PuzzleStore, type DropResult, type PieceRecord } from '../engine/store';
import { spread } from '../engine/layout';
import { inGroup } from '../engine/filters';
import { feedback, unlockAudio } from '../lib/feedback';
import { formatCode, isValidCode, normalizeCode } from '../lib/code';
import { useSettings, SNAP_TOLERANCE } from '../settings';
import { backend, type GuideMode } from '../net';
import { useRoom } from '../net/useRoom';
import type { RoomEvent } from '../net/types';
import './play.css';
import { usePuzzle } from '../net/photos';
import { GuideCard } from '../board/GuideCard';
import { dropRecords, settleClaim, undoMove } from './moves';
import { hintText, pickHint } from './hint';

const GUIDE_OPTIONS: { value: GuideMode; label: string }[] = [
  { value: 'board', label: 'Board' },
  { value: 'side', label: 'Side' },
  { value: 'off', label: 'Off' },
];
/** The note your partner sees, after their name. */
const GUIDE_NOTE: Record<GuideMode, string> = {
  board: 'put the picture guide on the board',
  side: 'moved the picture guide to the side',
  off: 'turned the picture guide off',
};

export function Play() {
  const code = normalizeCode(useParams().code ?? '');
  if (!isValidCode(code)) return <Navigate to="/" replace />;
  return <PlayRoom key={code} code={code} />;
}

function useMedia(q: string) {
  const [on, setOn] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const mq = window.matchMedia(q);
    const change = () => setOn(mq.matches);
    mq.addEventListener('change', change);
    return () => mq.removeEventListener('change', change);
  }, [q]);
  return on;
}
const useIsPhone = () => useMedia('(max-width: 1023px)');
/** A phone on its side: too short for the tools under the table, so they open from a button. */
const useIsShort = () => useMedia('(max-height: 560px) and (orientation: landscape)');

/** Calls through at most every `ms` (spec §7: cursor and drag at about 20/s). */
/** Calls at most every `ms`, sending the latest call late; `.cancel()` drops that late call. */
function useThrottle<A extends unknown[]>(fn: (...a: A) => void, ms: number) {
  const last = useRef(0);
  const pending = useRef<A | null>(null);
  const timer = useRef<number | null>(null);
  const f = useRef(fn);
  f.current = fn;
  const call = useCallback((...a: A) => {
    const now = performance.now();
    if (now - last.current >= ms) {
      last.current = now;
      f.current(...a);
    } else {
      pending.current = a;
      timer.current ??= window.setTimeout(() => {
        timer.current = null;
        last.current = performance.now();
        if (pending.current) f.current(...pending.current);
      }, ms - (now - last.current));
    }
  }, [ms]);
  return useMemo(() => Object.assign(call, {
    cancel: () => {
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = null;
      pending.current = null;
    },
  }), [call]);
}

interface Loaded { art: Art; store: PuzzleStore; before: Set<number> }

const FALL_MS = 1150;
const SPREAD_MS = 700;

/** Still exactly the heap the room started with: nobody has moved a piece yet. */
function untouched(records: PieceRecord[], fresh: PieceRecord[]) {
  const at = new Map(fresh.map((f) => [f.idx, f]));
  return records.every((rec) => {
    const f = at.get(rec.idx);
    return !!f && !rec.placed && rec.group === rec.idx && Math.abs(rec.x - f.x) < 1e-4 && Math.abs(rec.y - f.y) < 1e-4;
  });
}

/** The picture breaks: every piece starts at its solved spot, upright, and drops into the pile. Bottom rows go first. */
function fallMotion(store: PuzzleStore): Motion {
  const { cut, layout } = store;
  const b = layout.board;
  const from: Motion['from'] = new Map();
  for (const p of store.pieces) {
    const shape = cut.pieces[p.idx];
    from.set(p.idx, {
      dx: b.x + shape.col * cut.cw - p.x,
      dy: b.y + shape.row * cut.ch - p.y,
      r: -p.rot * 90,
      delay: 650 + (cut.rows - 1 - shape.row) * Math.min(90, 900 / cut.rows) + Math.random() * 160,
    });
  }
  return { key: Date.now(), kind: 'fall', from };
}

/** Pieces glide from their old spots to the new ones. */
function spreadMotion(store: PuzzleStore, before: Map<number, { x: number; y: number }>): Motion {
  const from: Motion['from'] = new Map();
  for (const [idx, old] of before) {
    const p = store.pieces[idx];
    from.set(idx, { dx: old.x - p.x, dy: old.y - p.y, r: 0, delay: Math.random() * 300 });
  }
  return { key: Date.now(), kind: 'spread', from };
}

const motionLength = (m: Motion) => Math.max(0, ...[...m.from.values()].map((f) => f.delay)) + (m.kind === 'fall' ? FALL_MS : SPREAD_MS);

function PlayRoom({ code }: { code: string }) {
  const navigate = useNavigate();
  const [settings] = useSettings();
  const isPhone = useIsPhone();
  const short = useIsShort() && isPhone;
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsRef = useRef<HTMLElement>(null);
  const toolsWasOpen = useRef(false);
  // Opening the drawer moves focus into it; closing returns it to the Tools button.
  useEffect(() => {
    if (toolsOpen) toolsRef.current?.querySelector<HTMLElement>('button')?.focus();
    else if (toolsWasOpen.current) document.querySelector<HTMLElement>('.tools-toggle')?.focus();
    toolsWasOpen.current = toolsOpen;
  }, [toolsOpen]);
  const [viewMoved, setViewMoved] = useState(false);
  /** Phone view: the board and its heap until the pieces are spread, then the whole table. */
  const [phoneView, setPhoneView] = useState<'board' | 'contain'>('board');
  const [playersOpen, setPlayersOpen] = useState(false);
  const toast = useToast();
  const boardRef = useRef<BoardHandle>(null);

  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const storeRef = useRef<PuzzleStore | null>(null);
  storeRef.current = loaded?.store ?? null;
  const heldRef = useRef<number | null>(null);
  const [holding, setHolding] = useState(false);
  const [remote, setRemoteState] = useState<RemoteHold | null>(null);
  const remoteRef = useRef<RemoteHold | null>(null);
  const remoteAt = useRef(0);
  const setRemote = (r: RemoteHold | null) => { remoteRef.current = r; remoteAt.current = Date.now(); setRemoteState(r); };
  const cursorRef = useRef<CursorTarget | null>(null);
  const myPointer = useRef<{ x: number; y: number } | null>(null);
  const [fx, setFx] = useState<Fx[]>([]);
  const fxId = useRef(0);
  const streak = useRef({ now: 0, best: 0 });
  // Daily hints asked for in this tab (the result shows them), and what was last said aloud.
  const hints = useRef(0);
  const [hintSaid, setHintSaid] = useState('');
  const [motion, setMotion] = useState<Motion | null>(null);
  const finishedSent = useRef(false);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  /** Saves still on their way to the database. */
  const pendingSaves = useRef(new Set<Promise<unknown>>());

  const unitsPerPx = useCallback(() => boardRef.current?.unitsPerPx() ?? 1, []);
  const addFx = (f: Omit<Fx, 'id' | 'k'>) => setFx((list) => [...list, { ...f, id: ++fxId.current, k: unitsPerPx() }]);

  const onEvent = (ev: RoomEvent) => {
    const store = storeRef.current;
    if (!store) return;
    const { w, h } = store.layout;
    switch (ev.type) {
      case 'cursor': cursorRef.current = { x: ev.x * w, y: ev.y * h, at: performance.now() }; break;
      case 'grab': setRemote({ group: ev.group, dx: 0, dy: 0 }); break;
      case 'drag':
        // A late position for a piece that's already in place must not pick it back up.
        if (store.pieces[ev.group]?.placed) break;
        setRemote({ group: ev.group, dx: ev.dx * w, dy: ev.dy * h });
        break;
      case 'release': if (remoteRef.current?.group === ev.group) setRemote(null); break;
      case 'drop': {
        const rem = remoteRef.current;
        const root = store.pieces[ev.records[0]?.idx ?? ev.group];
        const from = rem ? { x: root.x + rem.dx, y: root.y + rem.dy } : { x: root.x, y: root.y };
        applyRemote(ev.records);
        setRemote(null);
        const to = store.pieces[root.idx];
        boardRef.current?.settle({
          group: to.group, fromDx: from.x - to.x, fromDy: from.y - to.y, fromScale: rem ? 1.06 : 1,
          flash: ev.snapped ? 'them' : null,
        });
        if (ev.snapped) feedback.partnerSnap();
        break;
      }
      case 'spread': {
        const before = new Map(ev.records.map((rec) => [rec.idx, { x: store.pieces[rec.idx].x, y: store.pieces[rec.idx].y }]));
        applyRemote(ev.records);
        setMotion(spreadMotion(store, before));
        break;
      }
      case 'guide':
        r.setRoom((cur) => (cur ? { ...cur, guide: ev.mode } : cur));
        toast.show(`${partnerNameRef.current} ${GUIDE_NOTE[ev.mode]}`);
        break;
      case 'ping':
        if (settingsRef.current.pings) { addFx({ kind: 'ping', x: ev.x * w, y: ev.y * h, player: 'them' }); feedback.ping(true); }
        break;
      case 'react':
        if (settingsRef.current.pings) { addFx({ kind: ev.kind, x: ev.x * w, y: ev.y * h, player: 'them' }); feedback.react(); }
        break;
    }
  };
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  /** Saved changes from the partner. Pieces in the group I'm holding wait for my own drop. */
  const applyRemote = (records: PieceRecord[]) => {
    const store = storeRef.current;
    if (!store) return;
    const held = heldRef.current;
    store.apply(held == null ? records : records.filter((rec) => store.pieces[rec.idx].group !== held));
  };

  const r = useRoom(code, { onEvent, onPieces: applyRemote });
  const room = r.room;
  const partnerName = r.partner?.name ?? 'your partner';
  // A Solo room: no invite, partner, pings or reactions.
  const solo = room?.capacity === 1;
  // A Daily room: no picture until it's solved (no break, no guide), and a hint.
  const daily = room?.dailyEdition ?? null;
  const dailyOver = useDailyOver(daily, room?.status);
  const partnerNameRef = useRef(partnerName);
  partnerNameRef.current = partnerName;
  const guideMode: GuideMode = daily ? 'off' : room?.guide ?? 'board';
  const setGuide = (mode: GuideMode) => {
    if (!room || mode === guideMode) return;
    r.setRoom({ ...room, guide: mode });
    r.send({ type: 'guide', mode });
    backend.setGuide(room, mode).catch(() => toast.show("Couldn't save that. Check your connection."));
  };

  // Load the art and the board once the room is known.
  useEffect(() => {
    if (r.state.phase !== 'ready' || !room || loaded) return;
    if (room.status === 'lobby') { navigate(`/r/${code}`, { replace: true }); return; }
    let cancelled = false;
    (async () => {
      const art = await loadArt(room.puzzleId);
      const { cut, layout } = buildPuzzle(art, room);
      let records = await backend.loadPieces(room.id);
      const fresh = freshRecords(art, room);
      if (records.length !== cut.pieces.length) {
        records = fresh;
        await backend.startRoom(room, records).catch(() => backend.savePieces(room.id, records));
      }
      if (cancelled) return;
      const store = new PuzzleStore(cut, layout, records);
      // Play the break once per tab, and only while nobody has touched a piece.
      const seenKey = `interlock:intro:${room.id}`;
      const intro = untouched(records, fresh) && !sessionStorage.getItem(seenKey);
      sessionStorage.setItem(seenKey, '1');
      if (intro && !daily) setMotion(fallMotion(store));
      setLoaded({ art, store, before: new Set(store.pieces.filter((p) => p.placed).map((p) => p.idx)) });
    })().catch((e) => toast.show(isArtGone(e) ? "This puzzle's picture isn't available, so it can't be played here." : "Couldn't load this puzzle. Reload to try again."));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [r.state.phase, room?.id, room?.status]);

  const [sprites, setSprites] = useState<Sprite[] | null>(null);
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    let made: Sprite[] = [];
    makeSprites(loaded.art.source, loaded.art.width, loaded.store.cut).then((s) => {
      made = s;
      if (live) setSprites(s); else releaseSprites(s);
    });
    return () => { live = false; releaseSprites(made); };
  }, [loaded]);

  // Motion ends on its own; start the clock once the pieces are on screen.
  useEffect(() => {
    if (!motion || !sprites) return;
    // Sound follows the pieces: each lands about 78% into the fall, or early in the ease-out of a spread.
    const delays = [...motion.from.values()].map((f) => f.delay);
    if (document.documentElement.dataset.motion === 'reduce') feedback.settle();
    else if (motion.kind === 'fall') feedback.fall(Math.min(...delays) + 0.14 * FALL_MS, delays.map((d) => d + 0.78 * FALL_MS));
    else feedback.spread(delays.map((d) => d + 0.45 * SPREAD_MS));
    const t = window.setTimeout(() => setMotion((m) => (m === motion ? null : m)), motionLength(motion) + 60);
    return () => window.clearTimeout(t);
  }, [motion, sprites]);

  const [, setTick] = useState(0);
  useEffect(() => loaded?.store.subscribe(() => setTick((t) => t + 1)), [loaded]);

  const [filter, setFilter] = useState<string>('All');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [finishedSeen, setFinishedSeen] = useState(false);

  const store = loaded?.store;
  const puzzle = usePuzzle(room?.puzzleId);
  const complete = !!store?.isComplete();

  // Both players report the finish; the database marks it once and counts who placed what.
  // The last piece's save may still be on its way (or have failed), so wait for this
  // player's saves, check the answer, and if the database still sees a loose piece,
  // save the whole finished table and ask again.
  // 'saving' until the database agrees; the finish screen opens only after that,
  // since it sends anyone back to the board while the room isn't finished.
  const [finishState, setFinishState] = useState<'saving' | 'saved' | 'failed'>('saving');
  const finishSaved = finishState === 'saved' || room?.status === 'finished';
  const saveFinish = async () => {
    if (!room || !store) return;
    setFinishState('saving');
    await Promise.allSettled([...pendingSaves.current]);
    // A last move that was refused or never confirmed is undone, so the table isn't done after all.
    if (!store.isComplete()) { finishedSent.current = false; return; }
    for (let attempt = 0; attempt < 5 && mounted.current; attempt++) {
      try {
        if (attempt > 0) {
          // Save the finished table again, in case a save was lost. Only while this
          // board is still complete, and only placed pieces: a piece that briefly looks
          // loose here must never be written over the partner's placement.
          if (!store.isComplete()) { finishedSent.current = false; return; }
          await backend.savePieces(room.id, store.records().filter((rec) => rec.placed));
        }
        const res = await backend.finish(room.id, streak.current.best, hints.current);
        if (res.status === 'finished') { setFinishState('saved'); return; }
      } catch { /* try again */ }
      // No wait after the last try: say so at once.
      if (attempt < 4) await new Promise((ok) => setTimeout(ok, 1000 * (attempt + 1)));
    }
    if (mounted.current) setFinishState('failed');
  };
  // Closing or reloading the tab cancels saves still on their way, and the finish
  // with them (a Daily result, a streak). While any are, the browser asks first.
  const finishUnsaved = complete && !finishSaved && finishState !== 'failed';
  useEffect(() => {
    const onLeave = (e: BeforeUnloadEvent) => {
      if (!pendingSaves.current.size && !finishUnsaved) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [finishUnsaved]);

  useEffect(() => {
    if (!complete || !room || !store || finishedSent.current) return;
    finishedSent.current = true;
    feedback.finish();
    saveFinish();
  }, [complete, room?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // A partner who vanished mid-drag (closed the tab, lost signal) must not leave their
  // piece locked: drop the hold when they go offline or go quiet for as long as the
  // database keeps a claim (10s), and put the piece back where it was last saved.
  useEffect(() => {
    const clear = async () => {
      const rem = remoteRef.current;
      if (!rem || !room || !storeRef.current) return;
      setRemote(null);
      const members = new Set(storeRef.current.members(rem.group).map((p) => p.idx));
      const saved = await backend.loadPieces(room.id).catch(() => []);
      applyRemote(saved.filter((rec) => members.has(rec.idx)));
    };
    if (!r.partnerOnline) { clear(); return; }
    const t = window.setInterval(() => { if (remoteRef.current && Date.now() - remoteAt.current > 10_000) clear(); }, 2000);
    return () => window.clearInterval(t);
  }, [r.partnerOnline, room?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const dimmed = useMemo(() => {
    const out = new Set<number>();
    if (filter === 'All' || !sprites || !store) return out;
    for (const shape of store.cut.pieces) {
      const match = filter === 'Edges'
        ? shape.isEdge
        : inGroup(puzzle.groups.find((g) => g.name === filter)!.rule, shape.idx, store.cut, sprites[shape.idx]);
      if (!match) out.add(shape.idx);
    }
    return out;
  }, [filter, sprites, store, puzzle.groups]);

  /* ---------- my actions ---------- */

  const sendDrag = useThrottle((group: number, dx: number, dy: number) => {
    if (!store) return;
    r.send({ type: 'drag', group, dx: dx / store.layout.w, dy: dy / store.layout.h });
  }, 50);
  const sendCursor = useThrottle((x: number, y: number) => {
    if (!store) return;
    r.send({ type: 'cursor', x: x / store.layout.w, y: y / store.layout.h });
  }, 50);

  const onGrab = (group: number) => {
    if (!room) return false;
    if (remoteRef.current?.group === group) {
      toast.show(`${partnerName} is holding that piece`);
      return false;
    }
    heldRef.current = group;
    setHolding(true);
    feedback.pickUp();
    r.send({ type: 'grab', group });
    const claim = backend.claim(room.id, group);
    claimRef.current = claim;
    claim.then((ok) => {
      if (ok || heldRef.current !== group) return;
      if (claimRef.current === claim) claimRef.current = null; // nothing left to wait for
      boardRef.current?.cancel(group);
      heldRef.current = null;
      setHolding(false);
      r.send({ type: 'release', group });
      toast.show(`${partnerName} is holding that piece`);
    }, () => { /* unresolved: the drop asks again (whenClaimed) */ });
    return true;
  };

  /**
   * The database's answer to the last grab. A move can end before it arrives (Enter
   * places a piece at once, a flick is quick), so the move is only shared and saved
   * once the piece is ours; if the partner had it, the table goes back to what's saved.
   */
  const claimRef = useRef<Promise<boolean> | null>(null);
  const whenClaimed = (group: number, touched: number[], then: () => void) => {
    const claim = claimRef.current;
    claimRef.current = null;
    // The finish waits for this too, so a move that isn't confirmed can't finish the puzzle.
    const p = (async () => {
      const outcome = await settleClaim(claim, () => (room ? backend.claim(room.id, group) : Promise.resolve(true)));
      if (outcome === 'won') { then(); return; }
      r.send({ type: 'release', group });
      toast.show(outcome === 'lost' ? `${partnerName} is holding that piece` : "Couldn't reach the server, so that piece went back.");
      if (!room) return;
      const saved = await backend.loadPieces(room.id).catch(() => null);
      if (saved && storeRef.current) storeRef.current.apply(undoMove(saved, touched));
    })().finally(() => pendingSaves.current.delete(p));
    pendingSaves.current.add(p);
  };

  const save = (records: PieceRecord[]) => {
    if (!room) return;
    // One retry: a request that hung on a dead connection gets a fresh one.
    const p = backend.savePieces(room.id, records)
      .catch(() => backend.savePieces(room.id, records))
      .catch(() => toast.show("Couldn't save that move. Check your connection."))
      .finally(() => pendingSaves.current.delete(p));
    pendingSaves.current.add(p);
  };

  /** Show the partner `send` and save only `saved` (the pieces that changed). */
  const share = (group: number, send: number[], saved: number[], snapped: boolean) => {
    if (!store || !room) return;
    sendDrag.cancel(); // a late drag message would arrive after the drop
    r.send({ type: 'drop', group, records: send.map((i) => store.record(i)), snapped });
    if (saved.length) save(saved.map((i) => store.record(i)));
  };

  const onDrop = (res: DropResult) => {
    const grabbed = heldRef.current;
    heldRef.current = null;
    setHolding(false);
    if (res.snapped) {
      feedback.mySnap();
      streak.current.now += 1;
      streak.current.best = Math.max(streak.current.best, streak.current.now);
    } else {
      streak.current.now = 0;
    }
    whenClaimed(grabbed ?? res.group, [...new Set([...store!.members(res.group).map((p) => p.idx), ...res.changed])], () => {
      const { send, save: changed } = dropRecords(store!, res);
      share(res.group, send, changed, res.snapped);
      if (grabbed != null && room) backend.release(room.id, grabbed);
    });
  };

  const onRotate = (idx: number[]) => {
    const grabbed = heldRef.current;
    heldRef.current = null;
    setHolding(false);
    whenClaimed(grabbed ?? store!.pieces[idx[0]]?.group ?? -1, idx, () => {
      if (idx.length) share(store!.pieces[idx[0]].group, idx, idx, false);
      if (grabbed != null && room) backend.release(room.id, grabbed);
    });
  };

  /** Daily hint: outline one loose piece's spot for 2s and say where it goes. */
  const showHint = () => {
    if (!store) return;
    const busy = new Set([heldRef.current, remoteRef.current?.group].filter((g): g is number => g != null));
    const h = pickHint(store, busy);
    if (!h) return;
    hints.current += 1;
    const [x, y] = store.target(h.idx);
    addFx({ kind: 'hint', x, y, w: store.cut.cw, h: store.cut.ch, player: 'me' });
    const p = store.pieces[h.idx];
    addFx({ kind: 'ping', x: p.x + store.cut.cw / 2, y: p.y + store.cut.ch / 2, player: 'me' });
    setHintSaid(hintText(h));
  };

  /** Toss every single loose piece to a random spot around the board, for both players. */
  const spreadPieces = () => {
    if (!store || !room) return;
    const busy = new Set([heldRef.current, remoteRef.current?.group].filter((g) => g != null));
    const ids = store.singles().filter((i) => !busy.has(store.pieces[i].group));
    const before = new Map(ids.map((i) => [i, { x: store.pieces[i].x, y: store.pieces[i].y }]));
    const moved = store.moveTo(spread(store.cut, store.layout, ids, room.edgesFirst));
    for (const i of before.keys()) if (!moved.includes(i)) before.delete(i);
    setMotion(spreadMotion(store, before));
    const records = moved.map((i) => store.record(i));
    r.send({ type: 'spread', records });
    save(records);
  };

  const onPointerTable = (x: number, y: number) => {
    myPointer.current = { x, y };
    if (settings.partnerCursor) sendCursor(x, y);
  };

  const onHoldTable = (x: number, y: number) => {
    if (!settings.pings || !store) return;
    addFx({ kind: 'ping', x, y, player: 'me' });
    feedback.ping(false);
    r.send({ type: 'ping', x: x / store.layout.w, y: y / store.layout.h });
  };

  const react = (kind: 'heart' | 'sparkle' | 'smile') => {
    if (!store) return;
    const b = store.layout.board;
    const at = myPointer.current ?? { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    addFx({ kind, x: at.x, y: at.y, player: 'me' });
    feedback.react();
    if (settings.pings) r.send({ type: 'react', kind, x: at.x / store.layout.w, y: at.y / store.layout.h });
  };

  const invite = async () => {
    const url = `${window.location.origin}/r/${code}`;
    try {
      await navigator.clipboard.writeText(url);
      toast.show('Link copied. Send it to your partner.');
    } catch {
      toast.show(`Send ${window.location.host}/r/${code}`);
    }
  };

  /* ---------- screen ---------- */


  const total = store?.pieces.length ?? room?.count ?? 0;
  const done = store?.placedCount() ?? 0;
  const before = loaded?.before ?? new Set<number>();
  const mine = store ? store.pieces.filter((p) => p.placed && !before.has(p.idx) && p.placedBy === r.me).length : 0;
  const theirs = store ? store.pieces.filter((p) => p.placed && !before.has(p.idx) && p.placedBy !== r.me).length : 0;

  const status = holding
    ? 'You are holding a piece'
    : remote
      ? `${partnerName} is placing a piece`
      : r.partnerOnline
        ? `${partnerName} is looking for a fit`
        : r.partner
          ? `${partnerName} is away`
          : 'Waiting for your partner to join';

  const singles = store?.singles() ?? [];
  const below = store ? singles.filter((i) => store.pieces[i].y > store.layout.board.y + store.layout.board.h).length : 0;
  // A heap worth spreading: the starting pile, not the last few pieces lying below the board.
  const piled = !!store && !motion && singles.length >= 8 && below / singles.length > 0.6;
  // Changes only once the pieces stop moving, so the fall and the spread don't make the view jump.
  // One way only: once the whole table is shown it stays, even if the last few loose
  // pieces happen to sit below the board (zooming back in would hide the others).
  const settledView = !store || motion ? null : piled ? 'board' : 'contain';
  useEffect(() => { if (settledView === 'contain') setPhoneView('contain'); }, [settledView]);

  // After every hook: these screens replace the table.
  if (daily && dailyOver) return <DailyEnded edition={daily} />;
  if (r.state.phase === 'need-name') return <NameSheet open onDone={() => {}} onCancel={() => navigate('/')} />;
  if (r.state.phase === 'error') return <Navigate to={`/r/${code}`} replace />;

  const pct = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  const progress = (
    <div
      className="progress-bar"
      role="progressbar"
      aria-label="Pieces placed"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={`${done} of ${total} pieces placed`}
    >
      <span className="seg seg-before" style={{ width: pct(before.size) }} />
      <span className="seg seg-me" style={{ width: pct(mine) }} />
      <span className="seg seg-them" style={{ width: pct(theirs) }} />
    </div>
  );
  const filters = ['All', 'Edges', ...puzzle.groups.map((g) => g.name)];
  const chips = (
    <div className="board-chips" role="group" aria-label="Show pieces">
      {filters.map((f) => <Chip key={f} selected={filter === f} onClick={() => setFilter(f)}>{f}</Chip>)}
    </div>
  );
  const guide = daily ? (
    <div className="hint-row">
      <Button variant="secondary" onClick={showHint} disabled={!store || complete}>Hint</Button>
      <p className="muted">Shows where one piece goes.</p>
      <p className="visually-hidden" aria-live="polite">{hintSaid}</p>
    </div>
  ) : (
    <div className="guide-row">
      <span id="guide-label">Picture guide</span>
      <Segmented
        label="Picture guide"
        options={GUIDE_OPTIONS}
        value={guideMode}
        onChange={setGuide}
      />
    </div>
  );
  const reactions = (
    <div className="reactions">
      <IconButton icon="heart" label="Send a heart" tone="me" onClick={() => react('heart')} />
      <IconButton icon="sparkle" label="Send a sparkle" tone="me" onClick={() => react('sparkle')} />
      <IconButton icon="smile" label="Send a smile" tone="me" onClick={() => react('smile')} />
    </div>
  );
  const players = [
    { name: r.name, player: 'me' as const },
    ...(r.partner ? [{ name: r.partner.name, player: 'them' as const }] : []),
  ];
  const title = room ? puzzle.title : 'Opening room';
  const playerList = (
    <ul className="panel-players">
      <li>
        <Avatar name={r.name} player="me" size={32} />
        <div><p className="pp-name">{r.name}</p><p className="muted">{mine} placed this session</p></div>
      </li>
      <li>
        <Avatar name={r.partner?.name ?? '?'} player="them" size={32} />
        <div>
          <p className="pp-name">
            {r.partner?.name ?? 'Your partner'}
            {remote && <span className="dots" aria-label="holding a piece"><i /><i /><i /></span>}
          </p>
          <p className="muted">{r.partner ? `${theirs} placed this session` : 'Not here yet'}</p>
        </div>
        {r.isHost && r.partner && <RemovePartner partnerName={r.partner.name} onRemove={r.removePartner} />}
      </li>
    </ul>
  );

  return (
    <div className={`il-root play${short ? ' play--short' : ''}`} onPointerDownCapture={unlockAudio}>
      {isPhone ? (
        <>
          <header className="play-head">
            <IconButton icon="back" label="Back to home" onClick={() => navigate('/')} />
            <div className="play-title-wrap">
              <h1 className="play-title">{title}</h1>
              <p className="muted">
                {solo ? <>{done} of {total}</>
                  : short ? <span aria-live="polite">{done} of {total} · {status}</span> : <>{done} of {total} · Room {formatCode(code)}</>}
              </p>
            </div>
            {!solo && (
              <button type="button" className="play-players-btn" onClick={() => setPlayersOpen(true)} aria-label="Players and invite">
                <AvatarStack players={players} size={30} />
              </button>
            )}
            <IconButton icon="settings" label="Settings" onClick={() => setSettingsOpen(true)} />
          </header>
          {!short && !solo && (
            <div className="status-strip">
              <span className="status-dot" aria-hidden="true" />
              <span aria-live="polite">{status}</span>
              {!r.partner && <button type="button" className="status-invite" onClick={invite}>Invite</button>}
            </div>
          )}
          {!solo && <PlayersSheet open={playersOpen} onClose={() => setPlayersOpen(false)} code={code} hasPartner={!!r.partner} onInvite={invite}>
            {playerList}
          </PlayersSheet>}
        </>
      ) : (
        <header className="play-bar">
          <IconButton icon="back" label="Back to home" onClick={() => navigate('/')} />
          <div className="play-title-wrap">
            <h1 className="play-title">{title}</h1>
            <p className="muted">{total} pieces · {solo ? 'On your own' : `Room ${formatCode(code)}`}</p>
          </div>
          <div className="spacer" />
          {!solo && (
            <>
              <p className="play-status" aria-live="polite">{status}</p>
              <AvatarStack players={players} size={32} />
              <Button variant="secondary" onClick={invite}>Invite</Button>
            </>
          )}
          <IconButton icon="settings" label="Settings" onClick={() => setSettingsOpen(true)} />
        </header>
      )}

      <div className="play-body">
        <div className="play-table">
          <ToastRegion message={toast.message} />
          {store && sprites ? (
            <Board
              ref={boardRef}
              store={store}
              sprites={sprites}
              artUrl={loaded!.art.url}
              meId={r.me!}
              partnerName={partnerName}
              rotateEnabled={!!room?.rotation}
              dimmed={dimmed}
              snapTolerance={SNAP_TOLERANCE[settings.snap]}
              boldEdges={settings.boldEdges}
              guide={guideMode === 'board'}
              fitMode={isPhone ? phoneView : 'contain'}
              motion={motion}
              remote={remote}
              onGrab={onGrab}
              onDrag={sendDrag}
              onDrop={onDrop}
              onRotate={onRotate}
              onRelease={(g) => { sendDrag.cancel(); r.send({ type: 'release', group: g }); }}
              onPointerTable={onPointerTable}
              onHoldTable={solo ? undefined : onHoldTable}
              onViewMoved={setViewMoved}
            >
              {settings.partnerCursor && r.partnerOnline && (
                <PartnerCursor target={cursorRef} name={partnerName} unitsPerPx={unitsPerPx} />
              )}
              <Effects items={fx} onDone={(id) => setFx((list) => list.filter((f) => f.id !== id))} />
            </Board>
          ) : null}
          {store && sprites && guideMode === 'side' && <GuideCard artUrl={loaded!.art.url} title={puzzle.title} />}
          {store && sprites && (piled || viewMoved) && (
            <div className="table-actions">
              {piled && <Button onClick={spreadPieces}>Spread pieces around the board</Button>}
              {viewMoved && (
                <Button variant="secondary" className="recentre" onClick={() => boardRef.current?.fit()}>
                  {isPhone && phoneView === 'contain' ? 'Show all pieces' : 'Back to the board'}
                </Button>
              )}
            </div>
          )}
          {short && store && sprites && !toolsOpen && (
            <Button
              variant="secondary"
              className="tools-toggle"
              aria-controls="puzzle-tools"
              aria-expanded={toolsOpen}
              onClick={() => setToolsOpen(true)}
            >
              Tools
            </Button>
          )}
          {!(store && sprites) && (
            <p className="cutting" role="status">{room ? `Cutting ${total} pieces…` : 'Opening room…'}</p>
          )}
        </div>

        {isPhone ? (
          <section
            id="puzzle-tools"
            ref={toolsRef}
            className={`sheet${short ? ' sheet--drawer' : ''}`}
            aria-label="Puzzle tools"
            hidden={short && !toolsOpen}
            onKeyDown={(e) => { if (e.key === 'Escape') setToolsOpen(false); }}
          >
            {short && (
              <div className="drawer-head">
                <Label as="h2">Tools</Label>
                <IconButton icon="close" label="Close tools" onClick={() => setToolsOpen(false)} />
              </div>
            )}
            {progress}
            {chips}
            {guide}
            {!solo && (
              <div className="sheet-foot">
                <p className="muted">Hold the table to ping a spot for {partnerName}</p>
                {reactions}
              </div>
            )}
          </section>
        ) : (
          <aside className="panel" aria-label="Puzzle tools">
            {!solo && (
              <section>
                <Label as="h2">Playing now</Label>
                {playerList}
              </section>
            )}
            <section>
              <Label as="h2">Progress</Label>
              <p className="panel-count"><strong>{done}</strong> of {total}</p>
              {progress}
              <p className="muted">{solo ? 'Grey was placed before this session.' : 'Grey was placed before this session. Colors show who placed what since.'}</p>
            </section>
            <section>
              <Label as="h2">Show pieces</Label>
              {chips}
              {guide}
            </section>
            {!solo && (
              <section>
                <Label as="h2">React</Label>
                {reactions}
              </section>
            )}
            <p className="muted panel-tip">
              {solo ? '' : `Press and hold on the table to ping a spot for ${partnerName}. `}Focus a piece and press Enter to place it.
            </p>
          </aside>
        )}
      </div>

      {complete && !finishedSeen && (
        <div className="finish-overlay">
          <Card className="finish-card">
            <Label as="p">All pieces in</Label>
            <h2 className="finish-title">
              {solo || !r.partner && store?.pieces.every((p) => !p.placedBy || p.placedBy === r.me) ? 'You finished it' : 'You finished it together'}
            </h2>
            {finishSaved ? (
              daily
                ? <Button onClick={() => navigate('/daily', { state: { finishedEdition: daily } })}>See your result</Button>
                : <Button onClick={() => navigate(`/r/${code}/finish`)}>See the finish</Button>
            ) : finishState === 'failed' ? (
              <>
                <p className="muted" role="alert">Couldn't save the finish. Check your connection.</p>
                <Button onClick={saveFinish}>Try again</Button>
              </>
            ) : (
              <Button disabled aria-live="polite">Saving the finish…</Button>
            )}
            <button type="button" className="finish-stay" onClick={() => setFinishedSeen(true)}>Stay on the table</button>
          </Card>
        </div>
      )}

      <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} partnerName={r.partner?.name} />
    </div>
  );
}
