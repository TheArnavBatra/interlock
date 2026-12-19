// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { cutPuzzle } from '../engine/cut';
import { makeLayout } from '../engine/layout';
import { PuzzleStore } from '../engine/store';
import { SNAP_TOLERANCE } from '../settings';
import { localBackend as b } from '../net/local';
import { dropRecords, settleClaim, undoMove } from './moves';

function scattered(cols: number, rows: number) {
  const cut = cutPuzzle(cols * 40, rows * 40, cols, rows, 3);
  const layout = makeLayout(cut);
  const s = new PuzzleStore(cut, layout, PuzzleStore.fresh(layout, cut.pieces.map((p) => ({ idx: p.idx, x: 0, y: 0, rot: 0 }))));
  const perRow = Math.max(1, Math.floor((layout.w - cut.cw) / (cut.cw * 1.5)));
  s.pieces.forEach((p, i) => { p.x = (i % perRow) * cut.cw * 1.5; p.y = Math.min(layout.h - cut.ch, Math.floor(i / perRow) * cut.ch * 1.5); });
  return s;
}

describe('saving a drop', () => {
  it('saves one row per added piece on a 500-piece solve, through the real save adapter', async () => {
    sessionStorage.setItem('interlock:local:uid', 'tess');
    const room = await b.createRoom({ puzzleId: 'harbour-dusk', cols: 25, rows: 20, rotation: false, edgesFirst: false, capacity: 2 }, 'Tess');
    const s = scattered(25, 20);
    await b.startRoom(room, s.records());
    const saved = vi.spyOn(b, 'savePieces');
    let sent = 0, wholeGroup = 0;
    for (let i = 0; i < 500; i++) {
      const [tx, ty] = s.target(i);
      s.pieces[i].x = tx + 3; s.pieces[i].y = ty - 2;
      const res = s.drop(s.pieces[i].group, 0, 0, 'tess', SNAP_TOLERANCE.normal);
      const { send, save } = dropRecords(s, res);
      sent += send.length;
      wholeGroup += s.members(res.group).length;
      await b.savePieces(room.id, save.map((k) => s.record(k)));
    }
    const rows = saved.mock.calls.reduce((n, [, recs]) => n + recs.length, 0);
    expect(s.isComplete()).toBe(true);
    expect(rows).toBeLessThanOrEqual(1000);
    expect(wholeGroup).toBeGreaterThan(100_000); // what saving the whole group used to cost
    expect(sent).toBeGreaterThanOrEqual(500);
    const back = await b.loadPieces(room.id);
    expect(back.every((r) => r.placed)).toBe(true);
  });

  it('still sends the partner every member of the dropped group', () => {
    const s = scattered(4, 3);
    s.pieces[1].x = s.pieces[0].x + s.cut.cw; s.pieces[1].y = s.pieces[0].y;
    const first = s.drop(1, 0, 0, 'tess', SNAP_TOLERANCE.normal);
    s.pieces[2].x = s.pieces[1].x + s.cut.cw; s.pieces[2].y = s.pieces[1].y;
    const res = s.drop(2, 0, 0, 'tess', SNAP_TOLERANCE.normal);
    const { send, save } = dropRecords(s, res);
    expect(first.snapped && res.snapped).toBe(true);
    expect(send.sort()).toEqual([0, 1, 2]);
    expect(save).toEqual(res.changed);
  });

  it('saves a moved group whole, because every piece in it moved', () => {
    const s = scattered(4, 3);
    s.pieces[1].x = s.pieces[0].x + s.cut.cw; s.pieces[1].y = s.pieces[0].y;
    s.drop(1, 0, 0, 'tess', SNAP_TOLERANCE.normal);
    const res = s.drop(s.pieces[0].group, 0, 30, 'tess', SNAP_TOLERANCE.normal);
    expect(dropRecords(s, res).save.sort()).toEqual([0, 1]);
  });
});

describe('settling a claim', () => {
  it('no claim in flight counts as won', async () => {
    expect(await settleClaim(null, () => Promise.resolve(false))).toBe('won');
  });
  it('a refused claim is lost, without asking again', async () => {
    const retry = vi.fn(() => Promise.resolve(true));
    expect(await settleClaim(Promise.resolve(false), retry)).toBe('lost');
    expect(retry).not.toHaveBeenCalled();
  });
  it('a claim that failed is asked once more', async () => {
    expect(await settleClaim(Promise.reject(new Error('offline')), () => Promise.resolve(true))).toBe('won');
    expect(await settleClaim(Promise.reject(new Error('offline')), () => Promise.resolve(false))).toBe('lost');
  });
  it('two failures leave the move unresolved, never won', async () => {
    expect(await settleClaim(Promise.reject(new Error('offline')), () => Promise.reject(new Error('offline')))).toBe('failed');
  });
});

describe('undoing a refused move', () => {
  it('puts back only the pieces the move touched, keeping newer live changes elsewhere', () => {
    const s = scattered(4, 3);
    // The table already shows the partner's piece 5 placed (it arrived live); the
    // saved copy loaded after the refusal is older and still has it loose.
    s.apply([{ ...s.record(5), placed: true, placedBy: 'sam' }]);
    s.moveGroup(s.pieces[2].group, 40, 0); // this player's refused move
    const saved = s.records().map((r) => (r.idx === 5 ? { ...r, placed: false, placedBy: null } : r.idx === 2 ? { ...r, x: 0.1, y: 0.1 } : r));
    s.apply(undoMove(saved, [2]));
    expect(s.pieces[5].placed).toBe(true);
    expect(s.record(2).x).toBeCloseTo(0.1);
    expect(s.record(2).y).toBeCloseTo(0.1);
  });
  it('with nothing touched, changes nothing', () => {
    const s = scattered(4, 3);
    expect(undoMove(s.records(), [])).toEqual([]);
  });
});

