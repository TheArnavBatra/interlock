import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, Card } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import { isLocalMode } from '../net';
import { emailSignInLink, signInWithGoogle, useAccount } from '../net/account';
import './sign-in.css';

/** Errors Supabase sends back on the return trip, in the query or the hash. */
function returnError(): { code: string; text: string } | null {
  const q = new URLSearchParams(window.location.search);
  const h = new URLSearchParams(window.location.hash.slice(1));
  const code = q.get('error_code') ?? h.get('error_code') ?? q.get('error') ?? h.get('error');
  if (!code) return null;
  return { code, text: (q.get('error_description') ?? h.get('error_description') ?? '').replace(/\+/g, ' ') };
}

export function SignIn() {
  const [params] = useSearchParams();
  const next = params.get('next')?.startsWith('/') ? params.get('next')! : '/';
  const navigate = useNavigate();
  const { ready, account } = useAccount();
  const emailId = useId();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState<'google' | 'email' | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const retried = useRef(false);

  // Back from Google or an email link.
  useEffect(() => {
    const err = returnError();
    if (!err || retried.current) return;
    retried.current = true;
    if (err.code === 'identity_already_exists') {
      // That Google account already has its own Interlock account: sign in to it.
      signInWithGoogle(next, true).catch(() => setError("Couldn't reach Google. Try again."));
      return;
    }
    setError(/expired|invalid/i.test(err.text) ? 'That link has expired. Ask for a new one below.' : "Sign-in didn't finish. Try again.");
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
      setError("Google sign-in isn't available right now. Use your email instead.");
    }
  };

  const sendLink = async (e: FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!/^\S+@\S+\.\S+$/.test(value)) {
      setError('Enter an email address, like name@example.com.');
      return;
    }
    setError(null);
    setBusy('email');
    try {
      await emailSignInLink(value, next);
      setSent(value);
    } catch (err) {
      setError(/rate|security purposes|seconds/i.test((err as Error).message)
        ? 'Too many links sent just now. Wait a minute and try again.'
        : "Couldn't send the link. Check the address and try again.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="il-root page">
      <TopNav />
      <main className="sign-in">
        <Card className="sign-in-card">
          {sent ? (
            <>
              <h1 className="sign-in-title">Check your inbox</h1>
              <p className="sign-in-body">
                We sent a sign-in link to <strong>{sent}</strong>. Open it on this device to finish.
              </p>
              <Button variant="secondary" onClick={() => { setSent(null); setEmail(''); }}>Use a different email</Button>
            </>
          ) : (
            <>
              <h1 className="sign-in-title">Sign in</h1>
              <p className="sign-in-body">Keep your puzzles on every device. You can still play without an account.</p>

              {isLocalMode ? (
                <p className="sign-in-note" role="status">Sign-in works once the app is connected to Supabase.</p>
              ) : (
                <>
                  <Button variant="secondary" className="sign-in-google" onClick={google} disabled={busy !== null}>
                    {busy === 'google' ? 'Opening Google…' : 'Continue with Google'}
                  </Button>

                  <p className="sign-in-or" aria-hidden="true"><span>or</span></p>

                  <form className="sign-in-form" onSubmit={sendLink} noValidate>
                    <label htmlFor={emailId} className="sign-in-label">Email</label>
                    <input
                      id={emailId}
                      className="sign-in-input"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      placeholder="name@example.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      aria-invalid={error?.startsWith('Enter an email') || undefined}
                      aria-describedby={error ? `${emailId}-err` : undefined}
                    />
                    <Button type="submit" disabled={busy !== null}>
                      {busy === 'email' ? 'Sending…' : 'Email me a sign-in link'}
                    </Button>
                  </form>
                </>
              )}
              {error && <p className="sign-in-error" id={`${emailId}-err`} role="alert">{error}</p>}
            </>
          )}
          <Link to={next} className="sign-in-skip">Keep playing as a guest</Link>
        </Card>
      </main>
    </div>
  );
}
