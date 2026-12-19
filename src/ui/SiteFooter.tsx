import { Link } from 'react-router-dom';
import './site-footer.css';

/** The small footer under Sign in and Home: the one way to the Terms and privacy page. */
export function SiteFooter() {
  return (
    <footer className="site-footer">
      <Link to="/terms">Terms and privacy</Link>
    </footer>
  );
}
