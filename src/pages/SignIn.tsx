import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import { SiteFooter } from '../ui/SiteFooter';
import { isLocalMode } from '../net';
import { signInWithGoogle, signInWithPassword, signUpWithPassword, useAccount } from '../net/account';
import './sign-in.css';

/** Errors Supabase sends back from Google, in the query or the hash. */
function returnError(): string | null {
  const q = new URLSearchParams(window.location.search);
  const h = new URLSearchParams(window.location.hash.slice(1));
  return q.get('error_code') ?? h.get('error_code') ?? q.get('error') ?? h.get('error');
}

type Mode = 'in' | 'up';

/** Where to go after signing in: a page of this site only. "//x" and "/\\x" are other sites. */
/**
 * Where to go after signing in: only a path on this site. Refuses '//host' and
 * '/\\host', and any whitespace, control character or backslash, which browsers
 * strip or turn into '/' (so '/\t/evil.example' would become '//evil.example').
 */
export const safeNext = (next: string | null) =>
  (next && /^\/(?![/\\])[^\\\s\u0000-\u001f\u007f]*$/u.test(next) ? next : '/');
const MIN_PASSWORD = 8;

export function SignIn() {
  const [params] = useSearchParams();
  const next = safeNext(params.get('next'));
  const navigate = useNavigate();
  const { ready, account } = useAccount();
  const id = useId();
  const [mode, setMode] = useState<Mode>('in');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState<'google' | 'email' | null>(null);
  const [error, setError] = useState<{ text: string; field?: 'email' | 'password' } | null>(null);
  const retried = useRef(false);

  // Back from Google.
  useEffect(() => {
    const code = returnError();
    if (!code || retried.current) return;
    retried.current = true;
    if (code === 'identity_already_exists') {
      // That Google account already has its own Interlock account: sign in to it.
      signInWithGoogle(next, true).catch(() => setError({ text: "Couldn't reach Google. Try again." }));
      return;
    }
    setError({ text: "Google sign-in didn't finish. Try again." });
  }, [next]);

  useEffect(() => {
    if (ready && account) navigate(next, { replace: true });
  }, [ready, account, next, navigate]);

  const google = async () => {
    setError(null);
    setBusy('google');
    try {
      await signInWithGoogle(next);
    } catch {
      setBusy(null);
      setError({ text: "Google sign-in isn't available right now. Use your email instead." });
    }
  };

  const switchMode = (m: Mode) => { setMode(m); setError(null); setPassword(''); };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(value)) return setError({ text: 'Enter an email address, like name@example.com.', field: 'email' });
    if (!password) return setError({ text: 'Enter your password.', field: 'password' });
    if (mode === 'up' && password.length < MIN_PASSWORD) {
      return setError({ text: `Use at least ${MIN_PASSWORD} characters for your password.`, field: 'password' });
    }
    setError(null);
    setBusy('email');
    try {
      if (mode === 'in') await signInWithPassword(value, password);
      else await signUpWithPassword(value, password);
      // useAccount sees the new session and sends the player on.
    } catch (err) {
      const msg = (err as Error).message;
      if (/invalid login credentials/i.test(msg)) setError({ text: "That email and password don't match. Check them and try again.", field: 'password' });
      else if (/already registered|already exists/i.test(msg)) setError({ text: 'That email already has an account. Sign in instead.', field: 'email' });
      else if (/password/i.test(msg) && /weak|short|least/i.test(msg)) setError({ text: `Use at least ${MIN_PASSWORD} characters for your password.`, field: 'password' });
      else if (/rate|too many|seconds/i.test(msg)) setError({ text: 'Too many tries just now. Wait a minute and try again.' });
      else setError({ text: "Couldn't sign in right now. Try again." });
      setBusy(null);
    }
  };

  const errId = `${id}-err`;
  const signingUp = mode === 'up';

  return (
    <div className="il-root page">
      <TopNav />
      <main className="sign-in">
        <Card className="sign-in-card">
          <h1 className="sign-in-title">{signingUp ? 'Create your account' : 'Sign in'}</h1>
          <p className="sign-in-body">
            {signingUp
              ? 'Make an account to start a room or join your partner’s.'
              : 'Sign in to make a room or join your partner’s. Your puzzles stay with you on every device.'}
          </p>

          {isLocalMode ? (
            <p className="sign-in-note" role="status">Sign-in works once the app is connected to Supabase.</p>
          ) : (
            <>
              <Button variant="secondary" className="sign-in-google" onClick={google} disabled={busy !== null}>
                {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
              </Button>

              <p className="sign-in-or" aria-hidden="true"><span>or</span></p>

              <form className="sign-in-form" onSubmit={submit} noValidate>
                <label htmlFor={`${id}-email`} className="sign-in-label">Email</label>
                <input
                  id={`${id}-email`}
                  className="sign-in-input"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  placeholder="name@example.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  aria-invalid={error?.field === 'email' || undefined}
                  aria-describedby={error?.field === 'email' ? errId : undefined}
                />

                <label htmlFor={`${id}-pw`} className="sign-in-label">Password</label>
                <div className="sign-in-pw">
                  <input
                    id={`${id}-pw`}
                    className="sign-in-input"
                    type={show ? 'text' : 'password'}
                    autoComplete={signingUp ? 'new-password' : 'current-password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    aria-invalid={error?.field === 'password' || undefined}
                    aria-describedby={[error?.field === 'password' ? errId : '', signingUp ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined}
                  />
                  <button
                    type="button"
                    className="sign-in-show"
                    onClick={() => setShow((v) => !v)}
                    aria-pressed={show}
                    aria-controls={`${id}-pw`}
                  >
                    {show ? 'Hide' : 'Show'}
                  </button>
                </div>
                {signingUp && (
                  <p className="sign-in-hint" id={`${id}-hint`}>
                    At least {MIN_PASSWORD} characters. Passwords can’t be reset yet, so pick one you’ll remember.
                  </p>
                )}

                <Button type="submit" disabled={busy !== null}>
                  {busy === 'email' ? (signingUp ? 'Creating account…' : 'Signing in…') : (signingUp ? 'Create account' : 'Sign in')}
                </Button>
              </form>
            </>
          )}
          {error && <p className="sign-in-error" id={errId} role="alert">{error.text}</p>}

          {!isLocalMode && (
            <p className="sign-in-switch">
              {signingUp ? 'Already have an account?' : 'New to Interlock?'}{' '}
              <button type="button" className="sign-in-link" onClick={() => switchMode(signingUp ? 'in' : 'up')}>
                {signingUp ? 'Sign in' : 'Create an account'}
              </button>
            </p>
          )}
        </Card>
      </main>
      <SiteFooter />
    </div>
  );
}
