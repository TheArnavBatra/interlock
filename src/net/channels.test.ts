import { describe, expect, it } from 'vitest';
import { channelRegistry, type Chan, type ChanClient } from './channels';

/**
 * A stand-in for supabase-js realtime: like the real client, asking for a topic
 * that's already open hands back that same channel, and removing one finishes
 * later (the server has to answer the leave).
 */
class FakeChan implements Chan {
  sent: unknown[] = [];
  handlers = 0;
  torn = false;
  constructor(public topic: string) {}
  subscribe(cb?: (status: string) => void) { queueMicrotask(() => cb?.('SUBSCRIBED')); return this; }
  async send(msg: unknown) { if (this.torn) throw new Error('sent on a torn-down channel'); this.sent.push(msg); return 'ok'; }
}
function fakeClient() {
  const open: FakeChan[] = [];
  const made: FakeChan[] = [];
  let release: (() => void) | null = null;
  const client: ChanClient<FakeChan> = {
    channel(topic) {
      const found = open.find((c) => c.topic === topic);
      if (found) return found;
      const c = new FakeChan(topic);
      open.push(c);
      made.push(c);
      return c;
    },
    removeChannel(ch) {
      return new Promise<void>((ok) => {
        release = () => { ch.torn = true; open.splice(open.indexOf(ch), 1); ok(); };
      });
    },
  };
  return { client, made, finishRemove: () => { release?.(); release = null; } };
}
const tick = () => new Promise((ok) => setTimeout(ok, 0));
const params = { config: {} };
const msg = (n: number) => ({ type: 'broadcast' as const, event: 'ev', payload: n });

describe('room channels', () => {
  it('a reconnect while the old channel is closing gets a new channel, not the dying one', async () => {
    const f = fakeClient();
    const reg = channelRegistry(() => f.client);
    const first = reg.open('room:1', params, (ch) => { ch.handlers += 1; ch.subscribe(); });
    await tick();
    void first.close();
    const second = reg.open('room:1', params, (ch) => { ch.handlers += 1; ch.subscribe(); });
    second.use((ch) => ch.send(msg(1)));
    await tick();
    expect(f.made).toHaveLength(1); // still waiting for the first to close
    f.finishRemove();
    await tick(); await tick();
    expect(f.made).toHaveLength(2);
    const [old, now] = f.made;
    expect(old.torn).toBe(true);
    expect(now.torn).toBe(false);
    expect(now.handlers).toBe(1);
    expect(now.sent).toEqual([msg(1)]); // a send made while waiting goes out once it's open
  });

  it('a one-off message to a room this tab is in goes on the live channel and leaves it open', async () => {
    const f = fakeClient();
    const reg = channelRegistry(() => f.client);
    reg.open('room:1', params, (ch) => ch.subscribe());
    await tick();
    await reg.sendOnce('room:1', params, msg(7));
    expect(f.made).toHaveLength(1);
    expect(f.made[0].sent).toEqual([msg(7)]);
    expect(f.made[0].torn).toBe(false);
    expect(reg.isLive('room:1')).toBe(true);
  });

  it('a one-off message to another room opens a channel, sends, and closes it', async () => {
    const f = fakeClient();
    const reg = channelRegistry(() => f.client);
    const sending = reg.sendOnce('room:2', params, msg(3));
    await tick(); await tick();
    f.finishRemove();
    await sending;
    expect(f.made).toHaveLength(1);
    expect(f.made[0].sent).toEqual([msg(3)]);
    expect(f.made[0].torn).toBe(true);
    expect(reg.isLive('room:2')).toBe(false);
  });

  it('closing before the channel opened never opens it', async () => {
    const f = fakeClient();
    const reg = channelRegistry(() => f.client);
    const a = reg.open('room:1', params, (ch) => ch.subscribe());
    await tick();
    void a.close();
    const b = reg.open('room:1', params, (ch) => ch.subscribe());
    void b.close();
    f.finishRemove();
    await tick(); await tick();
    expect(f.made).toHaveLength(1);
  });
});
