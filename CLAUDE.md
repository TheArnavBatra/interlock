# Interlock

A two-player, real-time co-op jigsaw for the web. One player creates a room and
shares the link or code. Both drag pieces on the same table and see each other's
moves, cursor, pings and reactions live.

The design and behaviour follow the **Paper Table spec** at
`~/Downloads/paper-table-spec.md`. It is the source of truth. Its checklist
(steps 1–7) is fully built.

## Working rules

- **Follow the spec.** Before adding anything the spec doesn't cover, ask the user,
  and ask them about design decisions too.
- **Commits are atomic.** Each commit is one feature, type-checks on its own, and
  is pushed to `origin main` (https://github.com/TheArnavBatra/puzzle-together, public).
- **No AI attribution.** Never add `Co-Authored-By: Claude` or
  "Generated with Claude Code" lines to commits or PRs.
- **`.env` is never committed.** It holds the Supabase URL and publishable key.
  Server secrets (Cloudflare, Supabase service role, cron) live only in Vercel's
  settings and the git-ignored `.env`, never with a `VITE_` prefix.
- **Database changes go in a new file** in `supabase/migrations/` (`0004_…`). The
  user's Supabase project has to be updated by hand: paste the file into the SQL
  editor and run it. Already applied: 0001 to 0018 (Dec 19), 0019 and 0020 (Dec 20).
- **No live AI calls** (Cloudflare, OpenAI) and no live migrations, pushes or
  deploys for Imagine without the user's explicit approval.
- **Verify changes in the browser** before calling them done (see Testing).

## Commands

```bash
npm run dev      # http://localhost:5173, real Supabase, plus the api/ handlers (needs .env.local)
npm run dev:sim  # http://localhost:5174, local mode (no Supabase, no providers)
npm run preview  # the production build on http://localhost:4173, with the api/ handlers
npm run build    # tsc + vite build; must pass before committing
npm test         # type-check the tests, then Vitest (unit, backend, database, screens)
npm run e2e      # Playwright: two-player runs in a real browser, local mode
npm run live     # Playwright against the real project: two test accounts (.live-test-accounts.json);
                 #   LIVE_URL=… for another server, LIVE_IMAGINE=1 makes one real Imagine picture
npm run daily:sheet   # Daily art for editions 1–30 into docs/daily/ (needs a dev server)
npm run daily:screens # Daily screens into docs/daily/screens/ (local-mode server on 5174)
npm run daily:init -- --dry-run   # the next seven Daily AI plans; without --dry-run, makes them
npm run daily:admin   # preview the coming week (daily-preview/), redo N, use N photo.jpg, check photo.jpg
npm run daily:cron    # call the local cron endpoint once, as Vercel would (CRON_SECRET from .env.local)
```

## Stack

React 18 + TypeScript + Vite, react-router, Supabase (anonymous auth, Postgres
with RLS, Realtime broadcast/presence/postgres_changes, Storage). Deploys to Vercel:
`vercel.json` rewrites routes so links like `/r/CODE` load the app. Live at
**https://interlock-coral.vercel.app** since 20 Dec (Vercel project `interlock`,
deploys every push to `main`; Vercel's login protection covers previews only;
Vercel Web Analytics is on since Dec 20, with room codes and query strings scrubbed
by `src/lib/analytics.ts`, and noted on `/terms`);
`docs/deploy.md` has the steps. Files in `api/` run
as plain Node modules there, so their relative imports name `.js` files
(`server/dev/api-imports.test.ts` checks). Locally, `server/dev/api-plugin.ts`
serves `api/*` inside Vite (dev and preview), answering only localhost and never
serving dotfiles or server folders.

## Layout

| Path | What it is |
| --- | --- |
| `src/ui/` | Design tokens (`tokens.css`), base components, icons, top nav, Settings dialog, name sheet |
| `src/pages/` | Home, NewPuzzle (`/new` and `/r/:code/puzzle`), Lobby, Play (the board screen), Finish, MyPuzzles, Profile, SignIn, DailyPage (`/daily`, with `DailyCard`, `useDaily`, `hint.ts`), Showcase (`/components`) and DailySheet (`/daily-sheet`), both dev-only. One CSS file per screen |
| `src/board/` | `Board.tsx`: the SVG table (one `<g role=button>` per piece, camera in the viewBox, lift/settle/remote layers, fall and spread motion). `Overlays.tsx`: partner cursor, pings, reactions |
| `src/engine/` | `cut.ts` (seeded bezier piece outlines), `sprites.ts` (pre-cut PNG per piece), `layout.ts` (table size, starting pile, `spread()`), `store.ts` (pieces, groups, snapping, placing), `build.ts`, `art.ts`, `filters.ts` (colour groups) |
| `src/net/` | The `Backend` interface (`types.ts`) and two implementations: `supabase.ts` and `local.ts` (with `local-imagine.ts`, Imagine's stand-in maker). `useRoom.ts` is the room hook the screens use |
| `src/lib/` | `rng.ts` (mulberry32), `code.ts` (room codes), `feedback.ts` (WebAudio tones and taps, vibration), `photo.ts` (downscale uploads), `daily.ts` (Daily editions, streaks, week, share text) |
| `src/puzzle/` | Built-in pictures drawn on canvas (`gallery.ts`); Daily editions: `daily-spec.ts` (which picture and clue each day gets) and `daily-art.ts` (drawing) |
| `src/data/library.ts` | Built-in puzzles, piece-count options |
| `server/daily/` | Server only: Daily AI art. `plan.ts`/`places.ts` (prompts, titles, clues), `cloudflare.ts` (Workers AI REST), `image.ts` (3:2 crop, checks, duplicate hash), `run.ts` (the job), `store.ts` (Supabase, service role), `admin.ts` (preview and replace) |
| `api/cron/daily-art.ts` | The Vercel Cron endpoint (12:00 UTC daily, `CRON_SECRET`); also clears expired Imagine previews. Every file in `api/` is a public endpoint: keep tests out |
| `api/imagine.ts`, `server/imagine/` | Imagine: the endpoint, the order of checks (`run.ts`), OpenAI moderation, Supabase store, clean-up. Off unless `IMAGINE_ENABLED=true` |
| `src/lib/imagine.ts` | Shared by app and server: description checks, styles, reply types, messages |
| `src/settings.ts` | Per-player settings in localStorage |
| `supabase/migrations/` | Schema, RLS, RPCs (`create_room`, `join_room`, `claim_piece`, `release_piece`, `start_room`, `finish_room`, `set_guide`, `my_rooms`, `remove_player`, `delete_room`, `leave_room`), storage bucket |

## How it works

- **Same cut on both screens.** A room stores `{puzzleId, cols, rows, seed}`, and
  both clients generate identical pieces from the seed. Only positions are synced.
- **Positions are normalized 0–1 of the table** in records, in the DB and over the
  wire. The store works in table units. A group's id is one of its pieces' index; when
  two groups join, the bigger keeps its id, so joins re-save as few rows as possible.
- **Backend choice.** Local mode runs when `VITE_SUPABASE_URL` or
  `VITE_SUPABASE_ANON_KEY` is missing: localStorage plus BroadcastChannel, so two
  tabs act as two players.
- **Realtime.** Live events (cursor, drag, grab, release, drop, spread, guide,
  ping, react, start, rematch) go over broadcast; cursor and drag are throttled to
  50ms. Saved state arrives through postgres_changes. Grabbing a piece calls
  `claim_piece`; if it fails, the partner has it and a toast says so.
- **Table.** The board is centred with a ring for loose pieces that grows with the
  piece count. A new room opens on the whole picture, which cracks and falls into
  a pile below the board (once per tab, only while nobody has moved a piece).
  "Spread pieces around the board" scatters the pile for both players.
- **Sign-in** (`src/net/account.ts`, `/sign-in`): required for every screen
  except `/sign-in` and `/terms` (Terms and privacy, one page, linked only from the
  small footer under Sign in and Home; Google's OAuth Branding points to it). Google, or email + password (one form, with a link to
  switch to "Create an account"; passwords 8+). No emails are sent: email
  confirmation and magic links are off, and there's no password reset yet. A
  signed-out visitor is sent to `/sign-in?next=…` and returned after. Sessions
  last until Sign out. The nav avatar opens `/profile` (name, account, Sign out).
- **My puzzles** (`/puzzles`, in the top nav): every room you're in, from the
  `my_rooms()` RPC. In progress (Continue) and Finished (opens the finish screen).
  The Home Continue card links to it. The trash button on an in-progress card
  deletes the room for both (host, `delete_room`) or leaves it (partner, `leave_room`).
- **Removing a partner.** Only the host can, from the Lobby, the board's side panel (the Players sheet on phones)
  or a My puzzles card (`remove_player` RPC), after a confirm dialog. A `kick` event
  sends the partner home with a note; the seat opens again for anyone.
- **Picking a puzzle.** Create a room opens `/new` (the library and your photos);
  clicking a picture on Home also starts a room with it. The library grid is
  `src/ui/PuzzleLibrary.tsx`; `useCreateRoom` makes the room. In the Lobby the
  host can Change puzzle (`/r/:code/puzzle`) until the game starts, with no
  in-progress warning. The guest sees the same page as View puzzles, to browse
  only (it stays connected to the room, so they move to the board when the host
  starts), and a greyed-out Start. Picking under the Quick filter starts at 48
  pieces.
- **Tall pictures.** Starting a tall photo turns the grid (10 x 12, not 12 x 10),
  and tab size comes from a cell's shorter side, so pieces keep their shape.
- **Starting a puzzle you already have going.** If any unfinished room of yours
  uses the same picture (any piece count), Home lists them with Resume buttons
  before making a new one.
- **Your photos** are cropped (`src/ui/Cropper.tsx`, free shape, at most 2:1) and named on upload (unique per player, any case) and stored in
  the `photos` table, so they follow the account. `usePuzzle()` in
  `src/net/photos.tsx` loads a photo's name for screens that show the title.
  The photo bucket is private (0011): only the owner and players in a room using
  a photo can read it, and the app downloads it as the signed-in player
  (`setUploadFetcher` in `supabase.ts`; show pictures with `<ArtImg>`).
  A trash button on your photo cards deletes one (0012, `delete_photo`), but not
  while an unfinished room uses it. Finished rooms keep the name and show
  "Photo deleted"; their finish screen hides rematch, share and replay.
- **Solo and Duo.** `/new` has a switch (With someone / On your own, remembered);
  a room's seat count (`capacity` 1 or 2, 0014) is fixed when it's made. A Solo
  room is private: no code, invite, partner, pings or name sheet.
- **The Daily Challenge** (`/daily`, 0015). One 24-piece (6 x 4) picture a day, the same
  for everyone. Players see the date, never a number; internally editions count from
  `DAILY_LAUNCH` (2026-12-19) and
  changing at midnight UTC by the server's clock. Its picture stays hidden until
  solved: number and clue only, no break, guide, lobby art or thumbnail; pieces
  start spread. Play solo goes straight to the board; Play together opens a
  lobby the host can start alone. Starting again the same day resumes the same
  room (`start_daily`). `finish_room` credits every member who placed a piece,
  once per player per edition (`daily_results`), if it finished that day. A Daily
  locks at midnight UTC (0020, user's choice Dec 20, like Wordle): an unfinished one
  can't be started, moved or claimed (`daily_over`), and Lobby and Play show "This
  Daily has ended" (`src/pages/DailyEnded.tsx`). Dailies never appear in My
  puzzles (In progress or Finished) or Home's Continue; results, streak and week
  live on the Daily page. Hint outlines one piece's spot. The result shows time,
  hints, streak and the week, and Share copies spoiler-free text. Home shows a
  Today card beside Continue.
- **Daily pictures** (0016) are AI-made by a daily Vercel cron job a week ahead
  (Cloudflare Workers AI, flux-1-schnell, free tier), checked, cropped to 3:2 and
  stored in the private `daily-art` bucket with their title and clue
  (`daily_puzzles`). An edition is locked at midnight UTC: its stored picture if one
  was ready, otherwise the procedural drawing (`daily-art.ts`), the same for
  everyone. The app reads `daily_puzzle(n)` and never generates. Setup:
  `docs/daily-art-setup.md`; design: `docs/daily-and-modes-plan.md`.
- **Imagine** (0017, `docs/imagine-setup.md`). The library's "Imagine a picture"
  tab (`src/ui/ImaginePanel.tsx`): describe a scene, pick a style, get a private
  preview, name it, save it and play it. Saved ones are photos with
  `source='imagined'`, listed under the Imagined filter, with the usual rooms,
  privacy and delete. Two approved pictures per account per UTC day (0019): refusals
  and failures use none, but every Cloudflare call counts toward a safety limit of
  five a day. One Generate makes one Cloudflare call; the prompt steers toward a
  family-friendly, animated-film look with stylized, bloodless action. Moderation
  refuses only sexual content and nudity, child safety, graphic gore, self-harm and
  hate (strict limits); fights, weapons and battles are allowed, and OpenAI's overall
  flag is ignored when only violence, harassment or illicit caused it. Only Imagine is
  moderated: uploads and the Daily are not (user's choice, Dec 20). Text and final picture are checked by OpenAI moderation;
  anything uncertain fails closed. Refusals are noted by stage and category only
  (`imagine_rejections`, 30 days, server key only). Limits live in `ai_settings` (50 pictures and an
  estimated 5,000 Neurons a day, 3,000 kept for the Daily); every Cloudflare call,
  Daily ones included, goes in `ai_calls`. Local mode uses a stand-in maker that
  never contacts a provider (tests force outcomes with
  `interlock:local:imagine-fake`). Not offered to a guest browsing Change puzzle.
  "Surprise your partner" was left out (user's choice).
- **Rematch.** The first player to ask creates the room and records it on the
  finished room (`rematch_code`, `claim_rematch`, 0010), so both always land in
  the same one. Finishing alone says You finished it and offers Play this one again.
- **Finishing safely.** Finishing waits for pending saves and retries (saving the
  placed pieces) until the database agrees; closing the tab meanwhile asks first. A
  partner's hold clears when they go offline or are silent for 10s.
- **Sync details** (found by `npm run live`, Dec 19). Realtime piece rows are skipped
  when this player wrote them or someone holds the piece (`src/net/echo.ts`; claims
  record who since 0018). A refused move undoes only the pieces it touched
  (`undoMove`). One channel per topic (`src/net/channels.ts`). Room and players are
  re-read once subscribed and when someone's presence joins. Supabase requests time
  out (`src/net/timeout.ts`: 20s, uploads 2 min) and a failed save is retried once.
- **Moving the view.** Drag empty table or scroll to pan; pinch with two fingers
  or ctrl+scroll to zoom. The view can't leave the table, and a "Back to the board" button shows
  once you've moved it. Phones show the board and heap until Spread, then the whole
  table ("Show all pieces"); turning the phone refits unless you moved the view.
  On a phone on its side the tools open from a Tools button as a drawer.
- **Picture guide.** A room setting (`guide_mode`: board, side or off) that either
  player can change, from the Board / Side / Off control under the piece filters
  (not in Settings). Board is the faint art on the board; Side is a draggable,
  minimisable card over the table (`src/board/GuideCard.tsx`), positioned per device.
- **Sound** comes from short WebAudio tones and noise taps, quiet by design.
  Audio unlocks on the first click in the Lobby or Play.

## Sign-in setup (outside the code)

- **Supabase:** Site URL `http://localhost:5173`; redirect URLs allow
  `http://localhost:5173/**`; anonymous sign-ins and manual linking are on; the Google
  provider is on. Email provider: "Confirm email" off, magic links off, minimum
  password length 8. Site URL is `https://interlock-coral.vercel.app` (Dec 20), and
  redirects allow it too.
- **Google Cloud:** project "Interlock", OAuth client "Interlock web", redirect URI
  `https://fcyqvgvpxqpatznhhfna.supabase.co/auth/v1/callback`. Published (In
  production) on Dec 20, so any Google account can sign in.
- **Email:** the app sends none. There's no domain (see Open items), so there's
  no email sender and no password reset.
- **Never paste secrets** (OAuth client secret, service keys) into any form; the user
  does that.

## Testing

- **Automated tests.** Run `npm test` and `npm run e2e` before committing a change
  they cover, and add a test with every bug fix.
  - `src/engine/*.test.ts`, `src/lib/lib.test.ts`: the rules (cut, join, place,
    turn, spread, save), codes, dates, library, crop.
  - `src/net/local.test.ts`: the local backend as two players.
  - `src/lib/daily.test.ts`: the Daily clock (time zones, DST, leap days), streaks,
    share text, and a fingerprint of editions 1–60. `src/net/daily.database.test.ts`:
    the Daily's database rules with a movable clock. `src/net/upgrade.test.ts`: an
    old game survives migrations 0014 and later. `src/net/daily-art.database.test.ts`:
    planning, job reservation, the call cap, midnight locking, hidden future art.
  - `server/**/*.test.ts`: the Daily art job with stand-in pictures and fake
    Cloudflare replies (never real calls), the cron endpoint's auth, prompts and clues;
    Imagine's moderation, flow, endpoint and idempotency (they fail on any real request).
  - `src/net/imagine.database.test.ts`: Imagine's attempts, budget, the Daily's
    reserve, rate limits, saving, clean-up and RLS. PGlite is one connection, so
    the races are tested as interleavings, not truly simultaneous.
  - `src/ui/imagine.test.tsx`, `e2e/imagine.spec.ts`: the Imagine tab with the local
    stand-in maker.
  - `src/net/database.test.ts`: every migration in an in-memory Postgres (PGlite)
    with Supabase stubbed (`supabase/test/supabase-stub.sql`), checking the RPCs
    and row-level security as different users. A new migration is picked up on
    its own; extend the stub if it needs more of Supabase.
  - `*.test.tsx`: screens with Testing Library (happy-dom). Canvas pictures are mocked.
  - `e2e/`: Playwright, two tabs as two players, on port 5175 in local mode
    (desktop, 375px phone and sideways). Uses `reduceMotion` and no sound.
  - Tests always run in local mode. Test files have their own type-check
    (`tsconfig.test.json`, with Node types), not part of `npm run build`.
  - Not covered: the Supabase client code in `src/net/supabase.ts` (realtime,
    storage downloads) against a live project. That still needs the manual
    two-browser test below.
- **Two players in local mode:** two tabs of the same browser.
- **Two players with Supabase:** use two separate browsers, or a normal window
  plus a private one. Tabs in the same browser share one anonymous sign-in.
- **To force local mode** while `.env` exists:
  `VITE_SUPABASE_URL= VITE_SUPABASE_ANON_KEY= npx vite --port 5174`.

## Decisions already made

- Names are asked for once, in a small sheet, and can be edited in Settings.
- Rotation: when the room turns it on, tap or click a piece to turn it 90°, or
  press R on a focused piece.
- Players can upload their own photo; it is shrunk to 2400px (1400px in local mode)
  and must be named.
- The Friends link was removed until there's a spec for it.
- In the Lobby only the host starts; the guest sees a greyed-out Start puzzle.
- Share links use whatever host the app runs on.

## Open items

- **Accounts, next steps.** Sign-in (Google + email/password) and the profile page
  are built. There's no password reset (no domain for email). Test account `interlock-test@example.com` exists in
  Supabase from testing.
- **No domain (decided Dec 18).** The user won't buy one; Interlock launches on
  its free `*.vercel.app` address. So: no email from Interlock and no password
  reset; Google's sign-in screen keeps showing the Supabase address.
- **Vercel deploy (Dec 20).** Live at https://interlock-coral.vercel.app; Supabase's
  Site URL and redirects point there (localhost kept). `npm run live` passed against
  it (Duo, Solo, photos). The Google OAuth app is published (In production, Dec 20):
  Branding has the home page, `/terms` as privacy and terms links, and authorized
  domains `fcyqvgvpxqpatznhhfna.supabase.co` and `interlock-coral.vercel.app`. No
  verification needed (no logo, only email and profile). Adding a logo would need it.
- **Phones.** Tested at 375px in local mode (Dec 18): every screen, two players, drag, snap, spread, rotate, pinch zoom, guide card, finish and replay. On the phone board the header avatars open a Players sheet (Invite, and Remove for the host), and the status strip has Invite until the partner joins. Landscape (844 x 390) and turning the phone tested Dec 18.
- **Review fixes (Dec 18).** An outside review's bugs are fixed (wrong-slot win,
  rematch split, landscape, save size, crop, portrait shapes, sync edge cases,
  public photos). Not taken up: letting signed-out visitors browse first (the
  user kept sign-in first) and merging Create a room with the Home gallery. Photo
  delete and the first-visit preview were added after.
- **Live checks (Dec 19)**, two real accounts on localhost (dev and production build):
  Duo play, reload, finish and rematch into one room; Solo; photo upload and its
  privacy; the Daily Challenge result; one real Imagine picture. Accounts
  `interlock-live-a@example.com` (Ada) and `interlock-live-b@example.com` (Ben); their
  passwords are only in the git-ignored `.live-test-accounts.json`.
- **Not yet tested:** a full accessibility pass, Google sign-in on the deployed site,
  share image on Supabase, and reduced motion on screen.
- **Test data.** Rooms EWQJR4, 73GYEX, DRCCA3 and TATNHD and the photo "Beach day"
  belong to the test account (`interlock-test@example.com`, shown as Tess) and can
  be deleted with it.
