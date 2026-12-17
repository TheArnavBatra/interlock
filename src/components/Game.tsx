import { useEffect, useMemo, useRef, useState } from 'react';
import { cutPuzzle } from '../puzzle/cut';
import { PuzzleState } from '../puzzle/state';
import { drawScene, fitCamera, hitTest, makePieceArt, type Camera } from '../puzzle/render';

interface Props {
  image: HTMLCanvasElement;
  count: number;
  seed: number;
  onExit: () => void;
}

type Drag =
  | { kind: 'piece'; group: number; wx: number; wy: number }
  | { kind: 'pan'; sx: number; sy: number; camX: number; camY: number };

export function Game({ image, count, seed, onExit }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const { state, art, hues } = useMemo(() => {
    const cut = cutPuzzle(image.width, image.height, count, seed);
    const art = makePieceArt(image, image.width, cut);
    return { state: new PuzzleState(cut, seed), art, hues: art.map((a) => a.hue) };
  }, [image, count, seed]);

  const cam = useRef<Camera>({ x: 0, y: 0, zoom: 1 });
  const drag = useRef<Drag | null>(null);
  const dirty = useRef(true);
  const [ghost, setGhost] = useState(false);
  const [placed, setPlaced] = useState(0);
  const [done, setDone] = useState(false);
  const ghostRef = useRef(ghost);
  ghostRef.current = ghost;
  dirty.current = true;

  const total = state.pieces.length;

  // Dev-only handle for poking at the puzzle from the console.
  if (import.meta.env.DEV) Object.assign(window, { __puzzle: { state, cam } });

  // Size the canvas to its box, fit the view once, and run the draw loop.
  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    let fitted = false;
    let raf = 0;

    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const { clientWidth: w, clientHeight: h } = canvas;
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      if (!fitted && w > 0) { cam.current = fitCamera(state, w, h); fitted = true; }
      dirty.current = true;
    };
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);
    resize();

    const loop = () => {
      if (dirty.current) {
        dirty.current = false;
        const lifted = drag.current?.kind === 'piece' ? drag.current.group : null;
        drawScene(ctx, canvas.clientWidth, canvas.clientHeight, window.devicePixelRatio || 1,
          cam.current, state, art, image, { ghost: ghostRef.current, lifted });
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [state, art, image]);

  const hitCtx = useMemo(() => document.createElement('canvas').getContext('2d')!, []);

  const toWorld = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const c = cam.current;
    return { wx: (e.clientX - r.left - c.x) / c.zoom, wy: (e.clientY - r.top - c.y) / c.zoom };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    canvasRef.current!.setPointerCapture(e.pointerId);
    const { wx, wy } = toWorld(e);
    const g = hitTest(hitCtx, state, wx, wy);
    if (g !== null && !state.pieces[g].placed) {
      state.bringToFront(g);
      drag.current = { kind: 'piece', group: g, wx, wy };
    } else {
      drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, camX: cam.current.x, camY: cam.current.y };
    }
    dirty.current = true;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    const canvas = canvasRef.current!;
    if (!d) {
      const { wx, wy } = toWorld(e);
      const g = hitTest(hitCtx, state, wx, wy);
      canvas.style.cursor = g !== null && !state.pieces[g].placed ? 'grab' : 'default';
      return;
    }
    if (d.kind === 'piece') {
      const { wx, wy } = toWorld(e);
      state.moveGroup(d.group, wx - d.wx, wy - d.wy);
      d.wx = wx; d.wy = wy;
      canvas.style.cursor = 'grabbing';
    } else {
      cam.current.x = d.camX + (e.clientX - d.sx);
      cam.current.y = d.camY + (e.clientY - d.sy);
      canvas.style.cursor = 'move';
    }
    dirty.current = true;
  };

  const onPointerUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'piece') {
      state.drop(d.group);
      setPlaced(state.placedCount());
      if (state.isComplete()) setDone(true);
    }
    dirty.current = true;
  };

  const onWheel = (e: React.WheelEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const c = cam.current;
    const factor = Math.exp(-e.deltaY * 0.0015);
    const zoom = Math.min(8, Math.max(0.15, c.zoom * factor));
    c.x = sx - ((sx - c.x) * zoom) / c.zoom;
    c.y = sy - ((sy - c.y) * zoom) / c.zoom;
    c.zoom = zoom;
    dirty.current = true;
  };

  const sort = () => { state.sortToTray(hues); dirty.current = true; };
  const fit = () => {
    const canvas = canvasRef.current!;
    cam.current = fitCamera(state, canvas.clientWidth, canvas.clientHeight);
    dirty.current = true;
  };

  return (
    <div className="game">
      <header className="toolbar">
        <button onClick={onExit}>Back</button>
        <span className="progress"><strong>{placed}</strong> of {total} in place</span>
        <div className="spacer" />
        <button onClick={sort}>Sort to tray</button>
        <button
          aria-pressed={ghost}
          onClick={() => { setGhost(!ghost); dirty.current = true; }}
        >
          {ghost ? 'Hide picture' : 'Show picture'}
        </button>
        <button onClick={fit}>Fit to screen</button>
      </header>
      <canvas
        ref={canvasRef}
        className="board"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
      />
      {done && (
        <div className="finish" role="status">
          <div>
            <h2>Finished!</h2>
            <p>All {total} pieces in place.</p>
          </div>
          <button onClick={onExit}>Pick another puzzle</button>
        </div>
      )}
    </div>
  );
}
