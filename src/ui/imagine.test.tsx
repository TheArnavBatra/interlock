// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../puzzle/gallery', () => ({
  GALLERY: [],
  findGallery: (id: string) => ({ id, name: id, draw: () => undefined }),
  galleryUrl: () => 'data:,',
  galleryThumbUrl: () => 'data:,',
  galleryImage: () => document.createElement('canvas'),
}));

import { localBackend as b } from '../net/local';
import { IMAGINE_FAKE, IMAGINE_JOBS } from '../net/local-imagine';
import { PuzzleLibrary } from './PuzzleLibrary';
import { resetPhrase } from './ImaginePanel';
import { codeText, EXAMPLE, SAFE_EXAMPLE } from '../lib/imagine';

/** A message is shown and also announced, so it appears twice. */
const shows = async (text: string) => expect((await screen.findAllByText(text)).length).toBeGreaterThan(0);

const fake = (v: object) => localStorage.setItem(IMAGINE_FAKE, JSON.stringify({ delayMs: 0, ...v }));
const SCENE = 'A lighthouse on a rocky island at sunset, with seagulls and fishing boats.';

function library(onPick = vi.fn(), viewOnly = false) {
  render(
    <MemoryRouter>
      <PuzzleLibrary titleId="t" title="Pick a puzzle" onPick={onPick} actionLabel={(t) => `Start ${t}`}
        imagineLabel="Save and start a room" onError={() => {}} viewOnly={viewOnly} />
    </MemoryRouter>,
  );
  return onPick;
}
async function openImagine() {
  await userEvent.click(screen.getByRole('button', { name: 'Imagine a picture' }));
  await screen.findByText('2 attempts left today');
}
const box = () => screen.getByRole('textbox', { name: 'Your scene' });
const generate = () => screen.getByRole('button', { name: /Generate picture|Try another/ });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.setItem('interlock:local:uid', 'tess-id');
  sessionStorage.setItem('interlock:name', 'Tess');
  fake({});
});
afterEach(() => vi.restoreAllMocks());

describe('Imagine tab', () => {
  it('shows the allowance, the two-attempt rule and the local-mode notice, and makes nothing on opening', async () => {
    const spy = vi.spyOn(b, 'imagine');
    library();
    await openImagine();
    expect(screen.getByText(/Generate uses an attempt once it's sent/)).toBeInTheDocument();
    expect(screen.getByText(/Local mode: pictures are stand-ins/)).toBeInTheDocument();
    expect(box()).toHaveAttribute('placeholder', EXAMPLE);
    expect(generate()).toBeDisabled();
    expect(spy).not.toHaveBeenCalled();
  });

  it('checks the description before sending: links and personal details never use an attempt', async () => {
    const spy = vi.spyOn(b, 'imagine');
    library();
    await openImagine();
    await userEvent.type(box(), 'my garden at www.example.com');
    await userEvent.click(generate());
    expect(await screen.findByText(/Leave out links/)).toBeInTheDocument();
    expect(box()).toHaveAttribute('aria-invalid', 'true');
    expect(box()).toHaveValue('my garden at www.example.com'); // kept for editing
    expect(spy).not.toHaveBeenCalled();
    expect(screen.getByText('2 attempts left today')).toBeInTheDocument();
  });

  it('counts characters and marks a description over 400', async () => {
    library();
    await openImagine();
    await userEvent.click(box());
    await userEvent.paste('a'.repeat(401));
    expect(screen.getByText('401 / 400')).toHaveClass('is-over');
  });

  it('makes a picture, then saves it and starts a room at the chosen size', async () => {
    const onPick = library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    expect(await screen.findByRole('heading', { name: 'Your picture' })).toHaveFocus();
    expect(screen.getByText('1 attempt left today')).toBeInTheDocument();
    expect(screen.getByText('Test picture')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try another (uses 1 of 1)' })).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('textbox', { name: 'Name' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Lighthouse');
    await userEvent.click(screen.getByRole('radio', { name: '48' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save and start a room' }));
    await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.stringMatching(/^upload:local:imagined-/), 48));
    // It's listed under Imagined, not Your photos.
    await userEvent.click(screen.getByRole('button', { name: 'Imagined' }));
    expect(await screen.findByText('Lighthouse')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Your photos' }));
    expect(screen.queryByText('Lighthouse')).not.toBeInTheDocument();
  });

  it('sends one request for a double press', async () => {
    fake({ delayMs: 300 }); // a real picture takes seconds; the second click lands while it's being made
    const spy = vi.spyOn(b, 'imagine');
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.dblClick(generate());
    await screen.findByRole('heading', { name: 'Your picture' });
    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('asks again with the same key when the connection drops, so only one picture is made', async () => {
    const real = b.imagine.bind(b);
    const keys: string[] = [];
    vi.spyOn(b, 'imagine')
      .mockImplementationOnce(async (r) => { keys.push(r.key); throw new Error('offline'); })
      .mockImplementation(async (r) => { keys.push(r.key); return real(r); });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    await vi.advanceTimersByTimeAsync(3500);
    await screen.findByRole('heading', { name: 'Your picture' });
    vi.useRealTimers();
    expect(new Set(keys).size).toBe(1);
    expect(screen.getByText('1 attempt left today')).toBeInTheDocument();
  });

  it('explains a refused description, keeps it, offers an example and uses no attempt', async () => {
    fake({ next: 'prompt_refused' });
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    await shows(codeText('prompt_refused', false));
    expect(box()).toHaveValue(SCENE);
    expect(screen.getByText('2 attempts left today')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try an example' }));
    expect(box()).toHaveValue(SAFE_EXAMPLE);
  });

  it('says a refused picture used the attempt', async () => {
    fake({ next: 'output_refused' });
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    await shows(codeText('output_refused', true));
    expect(screen.getByText('1 attempt left today')).toBeInTheDocument();
  });

  it('says when Interlock is out of pictures for today, without using an attempt', async () => {
    fake({ next: 'capacity' });
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    await shows(codeText('capacity', false));
    expect(screen.getByText('2 attempts left today')).toBeInTheDocument();
  });

  it('stops at two attempts a day and says when more come', async () => {
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    await screen.findByText('1 attempt left today');
    await userEvent.click(screen.getByRole('button', { name: 'Try another (uses 1 of 1)' }));
    await screen.findByText('0 attempts left today');
    expect(screen.getByText(codeText('no_attempts'))).toBeInTheDocument();
    expect(screen.getByText(/more (at|tomorrow at)/)).toBeInTheDocument();
    expect(generate()).toBeDisabled();
  });

  it('brings back a waiting preview after a reload, without making another', async () => {
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    await screen.findByRole('heading', { name: 'Your picture' });
    const spy = vi.spyOn(b, 'imagine');
    document.body.innerHTML = '';
    library();
    await openImagine().catch(() => {});
    expect(await screen.findByRole('heading', { name: 'Your picture' })).toBeInTheDocument();
    expect(screen.getByText('1 attempt left today')).toBeInTheDocument();
    expect(spy).not.toHaveBeenCalled();
  });

  it('discards a preview', async () => {
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    await screen.findByRole('heading', { name: 'Your picture' });
    await userEvent.click(screen.getByRole('button', { name: 'Discard' }));
    await shows('Picture discarded.');
    expect(screen.queryByRole('heading', { name: 'Your picture' })).not.toBeInTheDocument();
  });

  it('refuses a name already used by one of your photos', async () => {
    localStorage.setItem('interlock:local:photos', JSON.stringify([{ puzzleId: 'upload:local:x', owner: 'tess-id', name: 'Lighthouse', at: 1 }]));
    library();
    await openImagine();
    await userEvent.type(box(), SCENE);
    await userEvent.click(generate());
    await screen.findByRole('heading', { name: 'Your picture' });
    await userEvent.clear(screen.getByRole('textbox', { name: 'Name' }));
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'lighthouse');
    await userEvent.click(screen.getByRole('button', { name: 'Save for later' }));
    await shows(codeText('name_taken', true));
  });

  it('says Imagine is unavailable when the server has it off', async () => {
    vi.spyOn(b, 'imagineStatus').mockResolvedValue({ state: 'off' });
    library();
    await userEvent.click(screen.getByRole('button', { name: 'Imagine a picture' }));
    expect(await screen.findByText(/Imagine isn't available right now/)).toBeInTheDocument();
  });

  it('is not offered to a guest who can only browse', async () => {
    library(vi.fn(), true);
    expect(screen.getByRole('button', { name: 'Imagined' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Imagine a picture' })).not.toBeInTheDocument();
  });
});

describe('resetPhrase', () => {
  it('says today or tomorrow in local time', () => {
    const now = new Date(2026, 11, 19, 10, 0);
    expect(resetPhrase(new Date(2026, 11, 19, 19, 0).toISOString(), now)).toMatch(/^at /);
    expect(resetPhrase(new Date(2026, 11, 20, 1, 0).toISOString(), now)).toMatch(/^tomorrow at /);
  });
});

describe('local stand-in maker', () => {
  it('keeps each player to their own attempts and previews', async () => {
    const tess = await b.imagine({ key: 'tess-key-0000000000000001', prompt: SCENE, style: 'gouache' });
    expect(tess.state).toBe('ready');
    sessionStorage.setItem('interlock:local:uid', 'sam-id');
    const s = await b.imagineStatus();
    expect(s.state === 'status' && s.allowance.remaining).toBe(2);
    if (tess.state === 'ready') {
      await expect(b.imaginePreviewUrl(tess.preview.path)).rejects.toThrow('not_yours');
      expect((await b.imagineSave(tess.preview.job, 'Mine now')).state).toBe('error');
    }
  });

  it('never reuses a key for a different description', async () => {
    await b.imagine({ key: 'tess-key-0000000000000002', prompt: SCENE, style: 'gouache' });
    const again = await b.imagine({ key: 'tess-key-0000000000000002', prompt: 'Something else entirely', style: 'gouache' });
    expect(again).toMatchObject({ state: 'error', code: 'key_reused' });
    const same = await b.imagine({ key: 'tess-key-0000000000000002', prompt: SCENE, style: 'gouache' });
    expect(same.state).toBe('ready');
    const jobs = JSON.parse(localStorage.getItem(IMAGINE_JOBS)!).jobs;
    expect(jobs).toHaveLength(1);
  });

  it('gives the attempts back the next UTC day', async () => {
    vi.useFakeTimers({ now: new Date('2026-12-19T23:59:00Z'), shouldAdvanceTime: true });
    await b.imagine({ key: 'tess-key-0000000000000003', prompt: SCENE, style: 'gouache' });
    await b.imagine({ key: 'tess-key-0000000000000004', prompt: SCENE + ' Again.', style: 'gouache' });
    expect(await b.imagine({ key: 'tess-key-0000000000000005', prompt: SCENE + ' More.', style: 'gouache' })).toMatchObject({ code: 'no_attempts' });
    vi.setSystemTime(new Date('2026-12-20T00:00:30Z'));
    const s = await b.imagineStatus();
    expect(s.state === 'status' && s.allowance.remaining).toBe(2);
    vi.useRealTimers();
  });
});
