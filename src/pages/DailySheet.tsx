import { useSearchParams } from 'react-router-dom';
import { dailySpec } from '../puzzle/daily-spec';
import { galleryThumbUrl } from '../puzzle/gallery';
import { dailyId, editionDate } from '../lib/daily';
import './daily-sheet.css';

/**
 * /daily-sheet (development only): a contact sheet of Daily editions, to check the
 * art before it goes out. ?from=1&n=30 picks the range. Shows future pictures, so
 * it's never in a production build.
 */
export function DailySheet() {
  const [params] = useSearchParams();
  const from = Math.max(1, Number(params.get('from')) || 1);
  const n = Math.min(120, Math.max(1, Number(params.get('n')) || 30));
  const editions = Array.from({ length: n }, (_, i) => dailySpec(from + i));
  return (
    <main className="il-root daily-sheet">
      <h1 className="h2">Daily editions {from}–{from + n - 1}</h1>
      <ol className="sheet-grid">
        {editions.map((s) => (
          <li key={s.edition} className="sheet-card">
            <img src={galleryThumbUrl(dailyId(s.edition))} alt={s.title} />
            <p className="sheet-title"><strong>#{s.edition}</strong> {s.title}</p>
            <p className="sheet-meta">{editionDate(s.edition)} · {s.scene} / {s.subject} · {s.palette} · x {s.comp.x}, horizon {s.comp.horizon}, size {s.comp.size}</p>
            <p className="sheet-clue">“{s.clue}”</p>
          </li>
        ))}
      </ol>
    </main>
  );
}
