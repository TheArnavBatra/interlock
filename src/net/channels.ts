/**
 * Realtime channels without the shared-topic trap.
 *
 * supabase-js hands back the existing channel when one with the same topic is
 * already open in this tab. So a second connection to a room made while the first
 * is still closing (React remounting the board, the room hook reconnecting) got the
 * channel being torn down, and the page silently stopped hearing its partner. And a
 * one-off message to a room the player was in (remove partner, delete room) closed
 * the player's own live channel after sending.
 *
 * Here a new channel waits until any channel with its topic has finished closing,
 * and a one-off message rides on the live channel when there is one.
 */

/** The parts of a realtime channel used here. */
export interface Chan {
  subscribe(cb?: (status: string) => void): unknown;
  send(msg: { type: 'broadcast'; event: string; payload: unknown }): Promise<unknown>;
}

/** The parts of the realtime client used here. */
export interface ChanClient<C extends Chan> {
  channel(topic: string, params: { config: Record<string, unknown> }): C;
  removeChannel(ch: C): Promise<unknown>;
}

export interface Opened<C extends Chan> {
  /** Runs `fn` on the channel now if it's open, or as soon as it is. Never after close. */
  use(fn: (ch: C) => void): void;
  close(): Promise<void>;
}

export function channelRegistry<C extends Chan>(client: () => ChanClient<C>) {
  const closing = new Map<string, Promise<unknown>>();
  const live = new Map<string, C>();

  /**
   * Open a channel on `topic`. `setup` adds the handlers and subscribes; it runs once
   * any earlier channel on the same topic has finished closing.
   */
  function open(topic: string, params: { config: Record<string, unknown> }, setup: (ch: C) => void): Opened<C> {
    let ch: C | null = null;
    let closed = false;
    const waiting: ((ch: C) => void)[] = [];
    const ready = (closing.get(topic) ?? Promise.resolve()).catch(() => {}).then(() => {
      if (closed) return;
      ch = client().channel(topic, params);
      live.set(topic, ch);
      setup(ch);
      for (const fn of waiting.splice(0)) fn(ch);
    });
    return {
      use(fn) {
        if (closed) return;
        if (ch) fn(ch);
        else waiting.push(fn);
      },
      close() {
        if (closed) return closing.get(topic)?.then(() => {}) ?? Promise.resolve();
        closed = true;
        waiting.length = 0;
        const done: Promise<unknown> = ready.then(async () => {
          if (!ch) return;
          if (live.get(topic) === ch) live.delete(topic);
          await client().removeChannel(ch).catch(() => {});
        });
        closing.set(topic, done);
        void done.finally(() => { if (closing.get(topic) === done) closing.delete(topic); });
        return done.then(() => {});
      },
    };
  }

  /**
   * Send one broadcast on `topic`: on the live channel if this tab has one open,
   * otherwise on a short-lived channel that is closed after sending.
   */
  async function sendOnce(topic: string, params: { config: Record<string, unknown> }, msg: { type: 'broadcast'; event: string; payload: unknown }, timeoutMs = 3000) {
    const open_ = live.get(topic);
    if (open_) { await open_.send(msg); return; }
    let subscribed!: () => void;
    const joined = new Promise<void>((ok) => { subscribed = ok; });
    const tmp = open(topic, params, (ch) => ch.subscribe((s) => { if (s === 'SUBSCRIBED') subscribed(); }));
    await Promise.race([joined, new Promise((ok) => setTimeout(ok, timeoutMs))]);
    await new Promise<void>((ok) => tmp.use(async (ch) => { await ch.send(msg); ok(); }));
    await tmp.close();
  }

  return { open, sendOnce, isLive: (topic: string) => live.has(topic) };
}
