// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

// Pictures are drawn on a canvas, which the test page doesn't have.
vi.mock('../puzzle/gallery', () => ({
  GALLERY: [],
  findGallery: (id: string) => ({ id, name: id, draw: () => undefined }),
  galleryUrl: () => 'data:,',
  galleryThumbUrl: () => 'data:,',
  galleryImage: () => document.createElement('canvas'),
}));

import { localBackend as b } from '../net/local';
import { MyPuzzles } from './MyPuzzles';
import { Lobby } from './Lobby';
import type { PieceRecord } from '../engine/store';
import { dailyDate } from '../lib/daily';

const TESS = 'tess-id', SAM = 'sam-id', NIA = 'nia-id';
const as = <T,>(who: string, fn: () => Promise<T>) => { sessionStorage.setItem('interlock:local:uid', who); return fn(); };
const viewAs = (who: string, name: string) => { sessionStorage.setItem('interlock:local:uid', who); sessionStorage.setItem('interlock:name', name); };
const opts = { puzzleId: 'harbour-dusk', cols: 3, rows: 2, rotation: false, edgesFirst: true, capacity: 2 as const };
const pieces = (placed: number): PieceRecord[] =>
  Array.from({ length: 6 }, (_, idx) => ({ idx, x: 0.1, y: 0.9, rot: 0, group: idx, placed: idx < placed, placedBy: idx < placed ? TESS : null, placedAt: idx < placed ? Date.now() : null }));

function Where() { const l = useLocation(); return <p data-testid="where">{l.pathname + l.hash}</p>; }
function at(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/puzzles" element={<MyPuzzles />} />
        <Route path="/r/:code" element={<Lobby />} />
        <Route path="*" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  );
}

async function sharedRoom(placed = 2) {
  const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
  await as(SAM, () => b.joinRoom(room.code, 'Sam'));
  await as(TESS, () => b.startRoom(room, pieces(placed)));
  return room;
}

describe('My puzzles', () => {
  it('invites a new player to the library', async () => {
    viewAs(NIA, 'Nia');
    at('/puzzles');
    expect(await screen.findByRole('heading', { name: 'No puzzles yet' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Browse the library' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/#library');
  });

  it('says when the list fails to load', async () => {
    viewAs(TESS, 'Tess');
    const spy = vi.spyOn(b, 'myRooms').mockRejectedValueOnce(new Error('offline'));
    at('/puzzles');
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your puzzles. Check your connection and reload.");
    spy.mockRestore();
  });

  it('leaves Daily Challenges out of My puzzles, unfinished or finished', async () => {
    const solved = await as(NIA, () => b.startDaily(false, 'Nia'));
    await as(NIA, () => b.startRoom(solved, Array.from({ length: 24 }, (_, idx) => ({ idx, x: 0.5, y: 0.5, rot: 0, group: idx, placed: true, placedBy: NIA, placedAt: 1000 + idx }))));
    await as(NIA, () => b.finish(solved.id, 0));
    expect((await as(NIA, () => b.myRooms())).map((r) => r.status)).toEqual(['finished']);
    viewAs(NIA, 'Nia');
    const { container } = at('/puzzles');
    expect(await screen.findByRole('heading', { name: 'No puzzles yet' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'In progress' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Finished' })).toBeNull();
    expect(container.querySelector('main')?.textContent).not.toMatch(/Daily Challenge/);
  });

  it("a Daily from an earlier day opens as ended, with a way to today's", async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-02-01T22:00:00Z'));
    const room = await as(NIA, () => b.startDaily(true, 'Nia'));
    vi.setSystemTime(new Date('2027-02-02T09:00:00Z'));
    viewAs(NIA, 'Nia');
    at(`/r/${room.code}`);
    expect(await screen.findByRole('heading', { name: 'This Daily has ended' })).toBeInTheDocument();
    expect(screen.getByText(new RegExp(dailyDate(room.dailyEdition!, false)))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: "Play today's Daily" }));
    expect(screen.getByTestId('where')).toHaveTextContent('/daily');
    vi.useRealTimers();
  });

  it('splits puzzles into in progress and finished, with progress and partner', async () => {
    await sharedRoom(2);
    const done = await sharedRoom(6);
    await as(TESS, () => b.finish(done.id, 0));
    viewAs(TESS, 'Tess');
    at('/puzzles');
    const open = await screen.findByRole('region', { name: 'In progress' });
    expect(within(open).getByRole('progressbar')).toHaveAttribute('aria-valuenow', '2');
    expect(within(open).getByText('2 of 6 pieces')).toBeInTheDocument();
    expect(within(open).getByText('With Sam')).toBeInTheDocument();
    expect(within(open).getByText('Last played today')).toBeInTheDocument();
    const finished = screen.getByRole('region', { name: 'Finished' });
    expect(within(finished).getByText(/^Finished today · 6 pieces$/)).toBeInTheDocument();
    expect(within(finished).queryByRole('button', { name: /Delete/ })).toBeNull();
  });

  it('opens a puzzle in progress, or the finish of a finished one', async () => {
    const room = await sharedRoom(1);
    viewAs(SAM, 'Sam');
    at('/puzzles');
    await userEvent.click(await screen.findByRole('button', { name: 'Continue: Harbour at dusk' }));
    // Through the Lobby, which sends a running game on to the board.
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(`/r/${room.code}/play`));
  });

  it('lets the host delete a puzzle for both, after asking', async () => {
    const room = await sharedRoom();
    viewAs(TESS, 'Tess');
    at('/puzzles');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Harbour at dusk' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete this puzzle?' });
    expect(dialog).toHaveTextContent('Harbour at dusk and its progress will be gone for you and Sam. The room code will stop working.');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(await as(TESS, () => b.myRooms())).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Delete Harbour at dusk' }));
    await userEvent.click(within(screen.getByRole('dialog', { name: 'Delete this puzzle?' })).getByRole('button', { name: 'Delete puzzle' }));
    expect(await screen.findByRole('heading', { name: 'No puzzles yet' })).toBeInTheDocument();
    await expect(as(SAM, () => b.joinRoom(room.code, 'Sam'))).rejects.toThrow('room_not_found');
  });

  it('lets the partner leave instead, keeping it for the host', async () => {
    await sharedRoom();
    viewAs(SAM, 'Sam');
    at('/puzzles');
    await userEvent.click(await screen.findByRole('button', { name: 'Leave Harbour at dusk' }));
    const dialog = screen.getByRole('dialog', { name: 'Leave this puzzle?' });
    expect(dialog).toHaveTextContent('Tess keeps the puzzle and its progress');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Leave puzzle' }));
    expect(await screen.findByRole('heading', { name: 'No puzzles yet' })).toBeInTheDocument();
    expect(await as(TESS, () => b.myRooms())).toHaveLength(1);
  });

  it('keeps the puzzle and says so when deleting fails', async () => {
    await sharedRoom();
    viewAs(TESS, 'Tess');
    const spy = vi.spyOn(b, 'deleteRoom').mockRejectedValueOnce(new Error('offline'));
    at('/puzzles');
    await userEvent.click(await screen.findByRole('button', { name: 'Delete Harbour at dusk' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete puzzle' }));
    expect(await screen.findByText("Couldn't delete it. Check your connection and try again.")).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Delete puzzle' })).toBeEnabled();
    spy.mockRestore();
  });

  it('lets the host remove the partner, leaving the puzzle waiting for one', async () => {
    await sharedRoom();
    viewAs(TESS, 'Tess');
    at('/puzzles');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Sam from this puzzle' }));
    const dialog = screen.getByRole('dialog', { name: 'Remove Sam from this puzzle?' });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove Sam' }));
    expect(await screen.findByText('Waiting for a partner')).toBeInTheDocument();
    expect(await as(SAM, () => b.myRooms())).toEqual([]);
  });

  it("doesn't offer Remove to the partner", async () => {
    await sharedRoom();
    viewAs(SAM, 'Sam');
    at('/puzzles');
    await screen.findByText('With Tess');
    expect(screen.queryByRole('button', { name: /Remove/ })).toBeNull();
  });
});

describe('Lobby', () => {
  it("says when a room doesn't exist", async () => {
    viewAs(SAM, 'Sam');
    at('/r/KQ74HM');
    expect(await screen.findByRole('heading', { name: "There's no room KQ7 4HM" })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to home' })).toHaveAttribute('href', '/');
  });

  it('says when a room already has two players', async () => {
    const room = await sharedRoom();
    viewAs(NIA, 'Nia');
    at(`/r/${room.code}`);
    expect(await screen.findByRole('heading', { name: 'This room already has two players' })).toBeInTheDocument();
  });

  it('keeps a Solo room private from someone with the code', async () => {
    const room = await as(TESS, () => b.createRoom({ ...opts, capacity: 1 }, 'Tess'));
    viewAs(SAM, 'Sam');
    at(`/r/${room.code}`);
    expect(await screen.findByRole('heading', { name: 'This puzzle is private' })).toBeInTheDocument();
  });

  it('shows a Solo owner just the puzzle setup: no code, players or Start anyway', async () => {
    const room = await as(TESS, () => b.createRoom({ ...opts, capacity: 1 }, 'Tess'));
    viewAs(TESS, '');
    at(`/r/${room.code}`);
    expect(await screen.findByRole('button', { name: 'Start puzzle' })).toBeEnabled();
    expect(screen.getByText(/^On your own · 6 pieces/)).toBeInTheDocument();
    expect(screen.queryByText('Room code')).toBeNull();
    expect(screen.queryByText('Players')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Start anyway' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull(); // no name needed
    expect(screen.getByRole('button', { name: 'Change puzzle' })).toBeEnabled();
  });

  it('lets only the host start; the guest sees who can', async () => {
    const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
    await as(SAM, () => b.joinRoom(room.code, 'Sam'));
    viewAs(SAM, 'Sam');
    at(`/r/${room.code}`);
    expect(await screen.findByText('Only Tess can start the puzzle')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start puzzle' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'View puzzles' })).toBeEnabled();
  });

  it('shows the host the code to share and a Start anyway while alone', async () => {
    const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
    viewAs(TESS, 'Tess');
    at(`/r/${room.code}`);
    expect(await screen.findByRole('button', { name: 'Start anyway' })).toBeEnabled();
    expect(screen.getByText(/Waiting for .* to join/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy link/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change puzzle' })).toBeEnabled();
  });

  it('asks a newcomer for their name before seating them', async () => {
    const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
    sessionStorage.setItem('interlock:local:uid', SAM);
    at(`/r/${room.code}`);
    expect(await screen.findByRole('heading', { name: 'What should your partner call you?' })).toBeInTheDocument();
    expect(await as(TESS, () => b.players(room.id))).toHaveLength(1);
  });

  it('puts a changed setting back and says so when it fails to save', async () => {
    const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
    viewAs(TESS, 'Tess');
    const spy = vi.spyOn(b, 'updateRoom').mockRejectedValue(new Error('offline'));
    at(`/r/${room.code}`);
    const rotate = await screen.findByRole('switch', { name: /Rotate pieces/ });
    expect(rotate).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(rotate);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent("Couldn't save that setting, so it's back to what it was."));
    expect(rotate).toHaveAttribute('aria-checked', 'false');
    spy.mockRestore();
  });

  it("goes home from a link that can't be a room code", async () => {
    viewAs(SAM, 'Sam');
    at('/r/O0O0O0');
    expect(await screen.findByTestId('where')).toHaveTextContent(/^\/$/);
  });

  it('opens a room from a code in lower case', async () => {
    const room = await as(TESS, () => b.createRoom(opts, 'Tess'));
    viewAs(TESS, 'Tess');
    at(`/r/${room.code.toLowerCase()}`);
    expect(await screen.findByRole('button', { name: 'Start anyway' })).toBeInTheDocument();
  });
});
