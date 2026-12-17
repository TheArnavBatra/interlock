import { useMemo } from 'react';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { Game } from '../components/Game';
import { galleryImage } from '../puzzle/gallery';
import { isValidCode, normalizeCode } from '../lib/code';
import { loadRoom } from '../data/mock';
import './play.css';

/**
 * Temporary board: the step-1 engine, so "Start puzzle" leads somewhere.
 * Checklist step 3 rebuilds the board to the spec (SVG pieces, normalized coords, side panel).
 */
export function Play() {
  const navigate = useNavigate();
  const code = normalizeCode(useParams().code ?? '');
  const room = useMemo(() => (isValidCode(code) ? loadRoom(code) : null), [code]);
  const image = useMemo(() => (room ? galleryImage(room.puzzleId) : null), [room]);
  if (!room || !image) return <Navigate to="/" replace />;
  // Seed from the code so both players would get the same cut.
  const seed = [...code].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  return <Game image={image} count={room.count} seed={seed} onExit={() => navigate(`/r/${code}`)} />;
}
