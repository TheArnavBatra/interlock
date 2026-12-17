import { Link } from 'react-router-dom';
import { Avatar, IconButton, Logo } from './components';
import './nav.css';
import { useName } from '../net/identity';

/** Top nav (spec §3.1): logo, Library / Daily, settings, your avatar. Friends waits for its own spec. */
export function TopNav({ active, onSettings }: { active?: 'library' | 'daily'; onSettings?: () => void }) {
  const name = useName();
  const links = [
    { id: 'library', label: 'Library', href: '/#library' },
    { id: 'daily', label: 'Daily', href: '/#daily' },
  ] as const;
  return (
    <header className="nav">
      <Link to="/" className="nav-logo" aria-label="Interlock home">
        <Logo />
      </Link>
      <nav className="nav-links" aria-label="Main">
        {links.map((l) => (
          <a key={l.id} href={l.href} className="nav-link" aria-current={active === l.id ? 'page' : undefined}>
            {l.label}
          </a>
        ))}
      </nav>
      <div className="nav-right">
        {onSettings && <IconButton icon="settings" label="Settings" onClick={onSettings} />}
        <Avatar name={name || 'You'} player="me" size={32} />
      </div>
    </header>
  );
}
