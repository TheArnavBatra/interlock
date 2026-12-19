// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

/** The sign-in page as it is with Supabase connected, with the account calls stubbed. */
const account = vi.hoisted(() => ({
  state: { ready: true, account: null as null | { email: string } },
  google: vi.fn(), password: vi.fn(), signUp: vi.fn(),
}));
vi.mock('../net/account', () => ({
  useAccount: () => account.state,
  signInWithGoogle: account.google,
  signInWithPassword: account.password,
  signUpWithPassword: account.signUp,
}));
vi.mock('../net/mode', () => ({ isLocalMode: false, SUPABASE_URL: 'x', SUPABASE_ANON_KEY: 'y' }));
vi.mock('../net', async (orig) => ({ ...(await orig<object>()), isLocalMode: false }));

import { SignIn } from './SignIn';
import { Terms } from './Terms';

function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname + l.search + l.hash}</p>; }
const page = (url = '/sign-in') => render(
  <MemoryRouter initialEntries={[url]}>
    <Routes><Route path="/sign-in" element={<SignIn />} /><Route path="*" element={<Where />} /></Routes>
  </MemoryRouter>,
);
const email = () => screen.getByLabelText('Email');
const password = () => screen.getByLabelText('Password');
const submit = () => document.querySelector<HTMLButtonElement>('form button[type="submit"]')!;

beforeEach(() => {
  account.state = { ready: true, account: null };
  account.google.mockReset(); account.password.mockReset(); account.signUp.mockReset();
});

describe('sign in', () => {
  it('asks for a real email address first', async () => {
    page();
    await userEvent.type(email(), 'not-an-email');
    await userEvent.type(password(), 'whatever1');
    await userEvent.click(submit());
    expect(screen.getByRole('alert')).toHaveTextContent('Enter an email address, like name@example.com.');
    expect(email()).toHaveAttribute('aria-invalid', 'true');
    expect(account.password).not.toHaveBeenCalled();
  });

  it('asks for the password', async () => {
    page();
    await userEvent.type(email(), 'tess@example.com');
    await userEvent.click(submit());
    expect(screen.getByRole('alert')).toHaveTextContent('Enter your password.');
    expect(password()).toHaveAttribute('aria-invalid', 'true');
  });

  it('signs in with a trimmed email', async () => {
    account.password.mockResolvedValue(undefined);
    page();
    await userEvent.type(email(), '  tess@example.com ');
    await userEvent.type(password(), 'pw');
    await userEvent.click(submit());
    expect(account.password).toHaveBeenCalledWith('tess@example.com', 'pw');
  });

  it.each([
    ['Invalid login credentials', "That email and password don't match. Check them and try again."],
    ['User already registered', 'That email already has an account. Sign in instead.'],
    ['Password should be at least 8 characters (weak)', 'Use at least 8 characters for your password.'],
    ['Too many requests, try again in 60 seconds', 'Too many tries just now. Wait a minute and try again.'],
    ['Failed to fetch', "Couldn't sign in right now. Try again."],
  ])('explains "%s" in plain words and lets the player try again', async (msg, shown) => {
    account.password.mockRejectedValue(new Error(msg));
    page();
    await userEvent.type(email(), 'tess@example.com');
    await userEvent.type(password(), 'password1');
    await userEvent.click(submit());
    expect(await screen.findByRole('alert')).toHaveTextContent(shown);
    expect(submit()).toBeEnabled();
  });

  it('shows "Signing in…" and blocks a second press while waiting', async () => {
    let finish!: () => void;
    account.password.mockReturnValue(new Promise<void>((r) => { finish = r; }));
    page();
    await userEvent.type(email(), 'tess@example.com');
    await userEvent.type(password(), 'pw');
    await userEvent.click(submit());
    expect(screen.getByRole('button', { name: 'Signing in…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeDisabled();
    finish();
  });

  it('shows and hides the password', async () => {
    page();
    expect(password()).toHaveAttribute('type', 'password');
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(password()).toHaveAttribute('type', 'text');
    expect(screen.getByRole('button', { name: 'Hide' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('create an account', () => {
  it('switches forms, clearing the password and any error', async () => {
    page();
    await userEvent.type(password(), 'secret');
    await userEvent.click(submit());
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    expect(screen.getByRole('heading', { name: 'Create your account' })).toBeInTheDocument();
    expect(password()).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByText(/Passwords can’t be reset yet/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('needs at least 8 characters', async () => {
    page();
    await userEvent.click(screen.getByRole('button', { name: 'Create an account' }));
    await userEvent.type(email(), 'sam@example.com');
    await userEvent.type(password(), '1234567');
    await userEvent.click(submit());
    expect(screen.getByRole('alert')).toHaveTextContent('Use at least 8 characters for your password.');
    expect(account.signUp).not.toHaveBeenCalled();
    await userEvent.type(password(), '8');
    account.signUp.mockResolvedValue(undefined);
    await userEvent.click(submit());
    expect(account.signUp).toHaveBeenCalledWith('sam@example.com', '12345678');
  });
});

describe('Google', () => {
  it('says when Google is unavailable and points to email', async () => {
    account.google.mockRejectedValue(new Error('provider disabled'));
    page();
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(await screen.findByRole('alert')).toHaveTextContent("Google sign-in isn't available right now. Use your email instead.");
    expect(screen.getByRole('button', { name: 'Continue with Google' })).toBeEnabled();
  });

  it('passes where to return to', async () => {
    account.google.mockReturnValue(new Promise(() => {}));
    page('/sign-in?next=%2Fr%2FKQ74HM');
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(account.google).toHaveBeenCalledWith('/r/KQ74HM');
    expect(screen.getByRole('button', { name: 'Opening Google…' })).toBeDisabled();
  });

  it('says when Google sign-in came back unfinished', () => {
    window.history.replaceState(null, '', '/sign-in?error=access_denied');
    page();
    expect(screen.getByRole('alert')).toHaveTextContent("Google sign-in didn't finish. Try again.");
    window.history.replaceState(null, '', '/');
  });
});

describe('after signing in', () => {
  it('returns to the page the player was going to, hash included', async () => {
    account.state = { ready: true, account: { email: 'x' } };
    page('/sign-in?next=%2F%23daily');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/#daily'));
  });

  it('goes home when there is nowhere to return to', async () => {
    account.state = { ready: true, account: { email: 'x' } };
    page('/sign-in');
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
  });

  it.each(['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)'])('never sends the player off the site (next=%s)', async (next) => {
    account.state = { ready: true, account: { email: 'x' } };
    page(`/sign-in?next=${encodeURIComponent(next)}`);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
  });

  it('never hands an off-site address to Google', async () => {
    account.google.mockReturnValue(new Promise(() => {}));
    page(`/sign-in?next=${encodeURIComponent('//evil.example')}`);
    await userEvent.click(screen.getByRole('button', { name: 'Continue with Google' }));
    expect(account.google).toHaveBeenCalledWith('/');
  });
});

describe('the return path after signing in', () => {
  it('keeps paths on this site and refuses anything a browser could turn into another site', async () => {
    const { safeNext } = await import('./SignIn');
    for (const ok of ['/', '/r/ABC123', '/daily', '/new?mode=solo#library', '/puzzles/%2F']) expect(safeNext(ok), ok).toBe(ok);
    for (const bad of [null, '', 'https://evil.example', '//evil.example', '/\\evil.example', '/\t/evil.example',
      '/\n/evil.example', '/ /evil.example', '/a\\b', '/\u0000x', 'r/ABC123', 'javascript:alert(1)']) {
      expect(safeNext(bad), JSON.stringify(bad)).toBe('/');
    }
  });
});

describe('terms and privacy', () => {
  it('the footer under sign in opens the Terms and privacy page, readable while signed out', async () => {
    render(
      <MemoryRouter initialEntries={['/sign-in']}>
        <Routes><Route path="/sign-in" element={<SignIn />} /><Route path="/terms" element={<Terms />} /></Routes>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('link', { name: 'Terms and privacy' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Terms and privacy' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'What we keep' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Imagine a picture' })).toBeTruthy();
  });
});
