import { useEffect, useState } from 'react';
import type { User } from '@supabase/supabase-js';
import { isLocalMode } from './mode';
import { sb } from './supabase';
import { getName, setName } from './identity';

/**
 * Signing in (spec §7: anonymous players can upgrade to a full account).
 * A guest who signs in keeps the same player id where possible, so rooms they're
 * in stay theirs: Google is linked to the guest, and an email is added to it.
 * If that Google account or email already has an Interlock account, we sign in
 * to that one instead.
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
    auth.getSession().then(({ data }) => setState({ ready: true, account: toAccount(data.session?.user) }));
    const { data } = auth.onAuthStateChange((_e, session) => {
      const account = toAccount(session?.user);
      // A Google account brings a name; use its first word if the player hasn't picked one.
      if (account?.name && !getName()) setName(account.name.split(' ')[0]);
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

/** Sends a one-time sign-in link. */
export async function emailSignInLink(email: string, next: string) {
  const emailRedirectTo = back(next);
  if (await isGuest()) {
    const { error } = await sb().auth.updateUser({ email }, { emailRedirectTo });
    if (!error) return;
    if (!/already|exists|registered/i.test(error.message)) throw error;
  }
  const { error } = await sb().auth.signInWithOtp({ email, options: { emailRedirectTo } });
  if (error) throw error;
}

export async function signOut() {
  await sb().auth.signOut();
  // Start over as a fresh guest.
  window.location.assign('/');
}
