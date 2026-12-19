/**
 * Whether a pieces-row change heard over realtime should move a piece on this
 * board. Two kinds are skipped:
 * - this player's own writes coming back (saves, claims and releases all set
 *   updated_by; claims and releases since 0018);
 * - any row whose piece is held. A claim never moves a piece, but its row still has
 *   where the piece was before the move, and it can arrive after the partner's live
 *   "dropped here" message, putting a placed piece back on the table. The mover's
 *   save and then their release follow; whichever commits last has the piece's
 *   final state with nobody holding it, and that one is applied.
 */
export function appliesToBoard(row: { updated_by?: string | null; held_by?: string | null }, me: string): boolean {
  return row.updated_by !== me && !row.held_by;
}
