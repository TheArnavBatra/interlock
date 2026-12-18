import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { isLocalMode } from './mode';
import { sb } from './supabase';
import { clearName, getName, onNameChange, setName } from './identity';

/**
 * Signing in (spec §7: anonymous players can upgrade to a full account).
 * Google, or an email and password. A guest who signs in with Google keeps the
 * same player id where possible; if that Google account already has its own
 * Interlock account, we sign in to that one instead.
 */

export interface Account {
  email: string | null;
  name: string | null;
}

const toAccount = (u: User | null | undefined): Account | null =>
  u && !u.is_anonymous
    ? { email: u.email ?? null, name: (u.user_metadata?.full_name as string) || (u.user_metadata?.name as string) || null }
    : null;

/** The signed-in account, or null for guests. `ready` is false until the session is known. */
export function useAccount() {
  const [state, setState] = useState<{ ready: boolean; account: Account | null }>({ ready: isLocalMode, account: null });
  useEffect(() => {
    if (isLocalMode) return;
    const auth = sb().auth;
    auth.getSession().then(({ data }) => {
      const account = toAccount(data.session?.user);
      if (account) claimName(data.session!.user.id, account);
      setState({ ready: true, account });
    });
    const { data } = auth.onAuthStateChange((_e, session) => {
      const account = toAccount(session?.user);
      if (account) claimName(session!.user.id, account);
      setState({ ready: true, account });
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return state;
}

const back = (next: string) => `${window.location.origin}/sign-in?next=${encodeURIComponent(next)}`;

async function isGuest() {
  const { data } = await sb().auth.getSession();
  return !!data.session?.user.is_anonymous;
}

/** Leaves the page for Google. Set `fresh` to skip linking (the Google account already has its own). */
export async function signInWithGoogle(next: string, fresh = false) {
  const options = { redirectTo: back(next) };
  if (!fresh && (await isGuest())) {
    const { error } = await sb().auth.linkIdentity({ provider: 'google', options });
    if (!error) return;
  }
  const { error } = await sb().auth.signInWithOAuth({ provider: 'google', options });
  if (error) throw error;
}

/** Signs in with an email and password. */
export async function signInWithPassword(email: string, password: string) {
  const { error } = await sb().auth.signInWithPassword({ email, password });
  if (error) throw error;
}

/** Makes a new account with an email and password. Email confirmation is off, so it signs in at once. */
export async function signUpWithPassword(email: string, password: string) {
  const { data, error } = await sb().auth.signUp({ email, password });
  if (error) throw error;
  // Supabase hides "already registered" by returning a user with no identities.
  if (data.user && data.user.identities?.length === 0) throw new Error('User already registered');
}

/** Keep the display name on the account too, so it follows the player to other devices. */
export async function saveProfileName(name: string) {
  if (isLocalMode) return;
  const { data } = await sb().auth.getSession();
  const user = data.session?.user;
  if (!user || user.is_anonymous) return;
  await sb().from('profiles').upsert({ id: user.id, display_name: name.trim().slice(0, 24), updated_at: new Date().toISOString() });
}

/** The name saved on the account, if any. */
export async function loadProfileName(): Promise<string | null> {
  if (isLocalMode) return null;
  const { data } = await sb().auth.getSession();
  const user = data.session?.user;
  if (!user || user.is_anonymous) return null;
  const res = await sb().from('profiles').select('display_name').eq('id', user.id).maybeSingle();
  return (res.data?.display_name as string | undefined) || null;
}

// Any name change (name sheet, Settings, profile) is saved to the account.
if (!isLocalMode) onNameChange(() => { const n = getName(); if (n) void saveProfileName(n); });

/**
 * The name on this device belongs to one account. When a different account signs in
 * on a shared browser, the last player's name is dropped for the one saved on this
 * account (or the first word of a Google name), so nobody joins a room as someone else.
 */
const OWNER = 'interlock:name-owner';
function claimName(userId: string, account: Account) {
  const fresh = localStorage.getItem(OWNER) !== userId;
  if (fresh) { localStorage.setItem(OWNER, userId); clearName(); }
  if (getName()) return;
  loadProfileName().then((n) => {
    if (getName()) return;
    if (n) setName(n);
    else if (account.name) setName(account.name.split(' ')[0]);
  });
}

export async function signOut() {
  await sb().auth.signOut();
  clearName();
  localStorage.removeItem(OWNER);
  // Start over as a fresh guest.
  window.location.assign('/');
}
