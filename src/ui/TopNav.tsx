import { Link, useLocation } from 'react-router-dom';
import { Avatar, IconButton, Logo } from './components';
import './nav.css';
import { useName } from '../net/identity';
import { useAccount } from '../net/account';
import { isLocalMode } from '../net/mode';

/** Top nav (spec §3.1): logo, Library / Daily / My puzzles, settings, your avatar. Friends waits for its own spec. */
export function TopNav({ active, onSettings }: { active?: 'library' | 'daily' | 'puzzles'; onSettings?: () => void }) {
  const name = useName();
  const { ready, account } = useAccount();
  const { pathname } = useLocation();
  const showSignIn = !isLocalMode && ready && !account && pathname !== '/sign-in';
  const links = [
    { id: 'library', label: 'Library', href: '/#library' },
    { id: 'daily', label: 'Daily Challenge', href: '/daily' },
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
        <Link to="/puzzles" className="nav-link" aria-current={active === 'puzzles' ? 'page' : undefined}>
          My puzzles
        </Link>
      </nav>
      <div className="nav-right">
        {showSignIn && (
          <Link to={`/sign-in?next=${encodeURIComponent(pathname)}`} className="nav-sign-in">Sign in</Link>
        )}
        {onSettings && <IconButton icon="settings" label="Settings" onClick={onSettings} />}
        {isLocalMode ? (
          <Avatar name={name || 'You'} player="me" size={32} />
        ) : !account ? null : (
          <Link to="/profile" className="nav-avatar" aria-label="Your profile">
            <Avatar name={name || 'You'} player="me" size={32} />
          </Link>
        )}
      </div>
    </header>
  );
}
