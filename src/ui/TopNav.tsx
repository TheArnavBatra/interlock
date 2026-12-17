import { Link } from 'react-router-dom';
import { Avatar, IconButton, Logo } from './components';
import './nav.css';
import { ME } from '../data/mock';

/** Top nav (spec §3.1): logo, Library / Daily, settings, your avatar. Friends waits for its own spec. */
export function TopNav({ active, onSettings }: { active?: 'library' | 'daily'; onSettings: () => void }) {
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
        <IconButton icon="settings" label="Settings" onClick={onSettings} />
        <Avatar name={ME.name} player="me" size={32} />
      </div>
    </header>
  );
}
