import type { DropResult, PieceRecord, PuzzleStore } from '../engine/store';

/**
 * What a drop sends to the partner and what it saves. The partner gets the whole
 * group so it lands as one on their screen (broadcast costs no rows). The database
 * gets only the pieces whose position, group or placed flag changed, so adding one
 * piece to a big finished area saves one row, not the whole area.
 */
export function dropRecords(store: PuzzleStore, res: DropResult): { send: number[]; save: number[] } {
  const members = store.members(res.group).map((p) => p.idx);
  return { send: [...new Set([...members, ...res.changed])], save: [...new Set(res.changed)] };
}

export type ClaimOutcome = 'won' | 'lost' | 'failed';

/**
 * Settles a grab's claim. A claim that couldn't reach the server is asked once more;
 * if that fails too the move is unresolved and must be undone, never saved.
 */
export async function settleClaim(claim: Promise<boolean> | null, retry: () => Promise<boolean>): Promise<ClaimOutcome> {
  if (!claim) return 'won';
  try {
    return (await claim) ? 'won' : 'lost';
  } catch {
    try {
      return (await retry()) ? 'won' : 'lost';
    } catch {
      return 'failed';
    }
  }
}

/**
 * Undoing a move the server refused: only the pieces that move touched go back to
 * their saved state. The rest of the table stays as it is, because the saved copy
 * can be older than what has already arrived live (the partner's latest drops, this
 * player's saves still on their way), and putting those back would undo real moves.
 */
export function undoMove(saved: PieceRecord[], touched: Iterable<number>): PieceRecord[] {
  const only = new Set(touched);
  return saved.filter((r) => only.has(r.idx));
}
