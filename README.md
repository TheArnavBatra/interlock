# Interlock

A real-time jigsaw puzzle for two people, played in the browser.

### [▶ Play it live](https://interlock-coral.vercel.app)

Playing needs a free account (Google, or email and password).

## Demo

https://github.com/user-attachments/assets/9ec00330-8331-41b2-8872-59dcb2baf035

## Screenshots

**Two players.** Sam is moving a piece on Tess's screen.

![Two players on one board, with Sam's named cursor carrying a piece](docs/screenshots/two-players-desktop.png)

**Solo.** A 120-piece puzzle with the picture guide on.

![A solo puzzle, partly solved, with loose pieces around the board](docs/screenshots/solo-desktop.png)

**The Daily Challenge on a phone.** The picture stays hidden until it's solved.

<p>
  <img src="docs/screenshots/daily-start-phone.png" width="260" alt="Daily Challenge start page with a clue and the week's progress">
  <img src="docs/screenshots/daily-board-phone.png" width="260" alt="Daily Challenge board on a phone, 11 of 24 pieces placed">
</p>

## Features

- Share a link or code; see your partner's cursor, moves, pings and reactions live
- Solo or two-player rooms, 48 to 500 pieces, optional rotation
- **Imagine:** describe a scene, pick a style, and play the AI-made picture as a jigsaw. Two pictures a day per player; refused or failed ones don't count (on for the live site, off by default in the code)
- Your own photos as puzzles, visible only to you and players in rooms that use them
- One 24-piece Daily Challenge for everyone, with streaks; it locks at midnight UTC
- Mouse, touch and keyboard play

## How it works

React, TypeScript and Vite; Supabase for sign-in, Postgres, Realtime and storage; Vercel for hosting, two server functions and a daily cron job. Pieces are SVG.

Both browsers cut identical pieces from a shared seed, so only positions are synced.

```mermaid
sequenceDiagram
    participant A as Player A
    participant S as Supabase
    participant B as Player B
    A->>S: Claim piece (Postgres)
    A->>S: Cursor and drag (broadcast)
    S-->>B: Live movement
    S-->>A: Claim granted
    A->>S: Drop (broadcast) and save (Postgres)
    S-->>B: Final position
```

## Hard problems

- **Both players grab one piece.** A single conditional `UPDATE` in Postgres decides who holds it. A drop is shared and saved only after that claim succeeds; otherwise the piece goes back.
- **Late updates moved placed pieces.** Database changes could arrive after the live drop message and carry the old position. Clients now skip their own changes and any row whose piece is still held ([echo.ts](src/net/echo.ts)).
- **Too many writes.** Each drop re-saved the whole connected group: about 125,000 rows over a 500-piece solve. Saving only changed pieces cut an in-order solve to about 500 ([moves.ts](src/pages/moves.ts)).
- **Letting players generate pictures safely.** Imagine checks the description before anything is generated, then checks the finished picture before the player sees it. If either check fails or can't run, no picture is shown ([run.ts](server/imagine/run.ts)).
- **One AI budget for two features.** Imagine and the Daily Challenge share a daily allowance. Postgres reserves each Imagine call in one transaction and keeps part of the allowance for the Daily, so a retry or a second tab can't get around the limits ([0019](supabase/migrations/0019_imagine_fair_allowance.sql)).

## Run it locally

```bash
npm install
npm run dev:sim   # http://localhost:5174, no Supabase needed
```

In this local mode, two tabs of one browser act as two players. To use Supabase, copy `.env.example` to `.env`, fill in the two `VITE_` values, run the files in `supabase/migrations` in order, then `npm run dev`.

```bash
npm test                          # unit, database and screen tests
npx playwright install chromium   # once
npm run e2e                       # two-player browser tests
```

## More docs

- [Deployment](docs/deploy.md)
- [Daily picture setup](docs/daily-art-setup.md)
- [Imagine setup](docs/imagine-setup.md)
