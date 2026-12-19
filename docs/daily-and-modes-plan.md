# Interlock Daily, Solo and Duo: plan

Status: Solo/Duo and the Daily are built (Dec 19). AI artwork (below, second brief) is built and tested locally with stand-in pictures; the procedural pictures are the emergency fallback. Not deployed.

## What the checkout looks like today

| Brief's assumption | What the code does |
| --- | --- |
| Today's Pick indexes 8 pictures by UTC day | True: `dailyPuzzle()` in `src/data/library.ts` picks `PUZZLES[day % 8]`. |
| Daily is a library filter target | True: the nav's Daily goes to `/#daily`, which scrolls to the card with the "Today" pill. Home's first-visit mini-board and "Try today's puzzle" also show today's picture: two Today entry points that already compete. |
| Unknown ids must not become today's image | **Not true today.** `puzzleById()` falls back to `dailyPuzzle()`, and `galleryImage()`/`galleryThumbUrl()` fall back to the first gallery picture. A saved room with an unknown id silently shows a different picture. |
| Rooms hold two players | Hard-coded: `join_room` (0006) and `local.joinRoom` refuse a third. No capacity anywhere. |
| Finish is authoritative | `finish_room` checks every piece is `placed`, but the "host changes settings" policy lets a host update any room column (status, puzzle, grid) directly, and members can write any piece row. Fine for casual play; not enough for Daily credit. |
| Claims | **Bug:** `supabase.claim` returns `true` when the RPC fails ("never block play"), so a network error counts as a won claim. |
| Save size | **Bug:** the engine reports only the smaller group, but `Play.share()` saves every member of the dropped group. A 500-piece in-order solve still sends about 125,000 rows. The earlier fix only measured the engine. |
| Latest migration | 0013, applied. New work starts at 0014. No prerequisites beyond 0001–0013. |
| Spec | The Paper Table spec only has a "Today" pill in the library and a two-player app. Daily as its own page, Solo, streaks and editions go beyond it. This brief approves them; the spec gets an addendum. |

## How it will work

### Daily editions

- **Edition number.** `#1` is a fixed launch date in UTC (question 1). Edition = whole UTC days since then, plus one. Same everywhere because it comes from UTC, never the device's zone.
- **The picture.** A new drawing module, `src/puzzle/daily-art.ts`, made the same way as the library (Canvas, seeded random numbers), but composed per day from parts:
  - a **scene** (still life on a table, hillside village, harbour, garden bed, night street, kitchen shelf, rooftops, beach…),
  - a **focal subject** placed by a composition rule (thirds, centred, diagonal, low horizon),
  - a **background** and a **palette** from a curated set with enough contrast between areas.
  - Each part list is versioned (`v1`). Edition N picks its parts from `mulberry32(hash(v1, N))`, with a rule that the same scene can't repeat within 7 days and the same palette within 3.
- **Stable forever.** A published edition never changes: the generator is frozen per version, and `src/data/daily-calendar.ts` can pin any edition to exact parts or a hand-made drawing (curated overrides). New scenes go into `v2`, which applies only to editions after a chosen number. Past editions keep `v1`. A test locks a fingerprint of editions 1–60, so any accidental change fails the tests.
- **Future days** need no maintenance: past the calendar, the generator's deterministic fallback runs.
- **Clue.** Each scene has a few clue lines with a slot for the subject ("Something round is resting by the window."). Picked by the same seed. Never names the subject outright.
- **Grid and start.** Always 6 × 4, rotation off, seed fixed per edition. Pieces start **scattered around the board, faces showing** (the same scatter for everyone), with no whole-picture intro. Guide off and locked until solved. The title is "Daily #42" until solved, then the picture's name.
- **Contact sheet.** `npm run daily:sheet` writes `docs/daily-sheet.html` with editions 1–30 at card and phone size, for review.

### Records and credit

- **New table `daily_results`** (migration 0014): `user_id`, `edition`, `room_id` (nullable, kept if the room goes), `mode` (solo | together), `placed`, `seconds`, `finished_at`. Primary key `(user_id, edition)`. No client writes; only the finish function inserts.
- **Rooms get** `capacity int not null default 2 check (capacity in (1,2))` and `daily_edition int null`. Existing rooms become Duo, non-Daily. A trigger makes `capacity`, `daily_edition`, `puzzle_id`, grid, seed and rotation unchangeable on Daily rooms, and `status`/`finished_at`/`last_piece_by` writable only by the finish function (the host can still change settings in a regular lobby).
- **`start_daily(p_together boolean)`**: computes the edition from `now()` at UTC, returns your existing unfinished room for that edition if there is one (so double clicks, refresh and a second device all land in one room), otherwise creates it with the fixed settings. It locks on `(user, edition)` so simultaneous starts give one room.
- **`finish_room`** for a Daily room checks: the edition, exactly indices 0–23, every piece placed at its exact slot (the 6×4 layout is fixed, so the 24 targets are constants), `placed_by` all room members, and a finish time before the end of that UTC day. Then, for each member with at least one saved placement and no result yet for that edition, it inserts a result (`on conflict do nothing`). A helper who already has a result is skipped, so they never block or replace anyone else's. Retries and both clients finishing together return the same thing. A late finish is saved as practice, with no result.
- **Streak** is computed from your results: current (consecutive editions ending today, or yesterday while today is unsolved), best, and the week's earned days. One RPC, `my_daily()`.
- **Local mode** mirrors all of it in localStorage behind the cross-tab lock, with an injectable clock.
- **Metrics** come from `daily_results` (unique solvers per edition, solo vs together, repeat solvers). No per-drag events.

### Solo and Duo

- One capacity field across the contract (`RoomInfo.capacity`), the database and local storage.
- `join_room` checks capacity and membership inside the existing row lock. Solo refuses a second person even with a copied link ("This puzzle is private").
- **Solo:** no code, invite, partner seat, pings, reactions or "Start anyway". The Lobby becomes a short setup card (picture, pieces, rotation, sort edges, Start). Resume across devices, replay and play again stay.
- **Duo:** unchanged, including starting alone and inviting later.
- The mode is chosen on `/new` and stays through the name sheet, Resume, photo upload and rematch (a rematch keeps capacity).

### Fixes on the way

1. A failed claim RPC counts as not yet won: the move waits and retries once, then cancels visibly ("Couldn't reach the server, so that piece went back").
2. Saves send only what changed: dropped pieces whose position, group or placed flag changed. The partner still gets the whole group over broadcast, which costs no rows. Test: 500-piece in-order solve ≤ 1,000 rows through the real save adapter.
3. Unknown puzzle ids show "This puzzle isn't available" instead of another picture.

## AI artwork (second brief, Dec 19)

The Daily's picture comes from an AI image model, made ahead of time and stored, with the procedural pictures kept as the fallback. Everything else above (24 pieces, clue, credit, streaks, Solo and Duo) is unchanged.

**What the docs say (checked Dec 19):**
- Cloudflare Workers AI, `@cf/black-forest-labs/flux-1-schnell`, through the REST API (`POST /client/v4/accounts/{id}/ai/run/@cf/black-forest-labs/flux-1-schnell`). Inputs: `prompt` (1–2,048 characters) and `steps` (at most 8, default 4). It has no width or height, and `seed` appears in the examples but not in the parameter list. Output: one base64 JPEG in `image`.
- Price: 4.8 neurons per 512×512 tile plus 9.6 per step, so a 1024×1024 picture at 4 steps is about 58 neurons. The free allocation is 10,000 neurons a day on the Workers Free plan, reset at 00:00 UTC; past it, requests fail with an error and nothing is billed. Text-to-image is limited to 720 requests a minute.
- Vercel Hobby: cron jobs run once a day at most, sometime within the scheduled UTC hour, only on production, never retried, and occasionally twice. Functions run up to 300 s. Vercel sends `Authorization: Bearer <CRON_SECRET>`.

**How it works:**
- **Made ahead.** A Vercel cron job runs once a day at 12:00 UTC. It keeps the next seven editions ready (tomorrow to a week ahead): it plans any missing ones, then makes pictures for those not ready, at most 3 per run. Normally that is one picture a day.
- **One picture per edition**, shared by everyone. Nothing is generated while people play or visit: the app only reads stored pictures.
- **Prompts.** `server/daily/plan.ts` composes each edition from a place (about 40, such as a Japanese countryside railway, a cosy Italian bakery, an underwater city, a lantern festival, a tiny bookstore on a rainy evening) and a scene within it, plus season, weather, time and light, palette and style. Styles: gouache storybook, paper cut-out collage, watercolour and ink. Rules stop a place repeating within 30 days, and a style or palette two days running. Every prompt asks for a full, detailed frame (no big empty sky, no lettering or watermarks), so each of the 24 pieces has something on it. The title and clue come from fixed templates per place, so no second AI is needed. Clues never name the place's main things (a test checks this).
- **Checks before use.** Each picture is cropped to 3:2 (the crop with the most detail, so less empty sky). It is then rejected if it isn't a JPEG, is too small, is blank, has more than two of its 24 piece areas without detail, or nearly matches any picture from the last 60 days (perceptual hash).
- **Storage.** The `daily_puzzles` table holds edition, status, theme, prompt, title, clue, seed, picture path, hash, size, attempts and the last error. The private bucket `daily-art` is separate from players' photos. The app reads an edition through `daily_puzzle(n)`, which refuses any edition after today, and the bucket only serves pictures of editions that are out.
- **Locked at midnight.** Whatever an edition is at 00:00 UTC on its day stays forever: an AI picture if it was ready, otherwise the procedural picture for that number, which is the same for everyone. A trigger refuses any change to an edition that is out, and generation only works on future editions. A picture finishing after midnight is thrown away.
- **No duplicates.** A database job reservation (`reserve_daily_job`, row lock, skip locked, 5-minute lease) means two cron runs at once never make the same edition. A run that dies mid-job is picked up after its lease ends.
- **Bounded cost.** At most 3 calls per run, 4 attempts per edition and 12 calls per UTC day (counted in the database, across all runs). A 60-second timeout per call. A rate-limit reply stops the run. At most 12 × 58 ≈ 700 neurons a day: 7% of the free allocation.
- **Failures** (Cloudflare down, timeout, rate limit, bad or duplicate picture, storage error) leave the edition for the next run, which has up to seven days to succeed. After 4 failed attempts the edition stays on its procedural picture.
- **Preview and replace** run from your computer, with the secret key only there: `npm run daily:admin` writes a local page of the next seven pictures, titles, clues and prompts. `daily:admin -- redo N` makes a new picture, with a different scene, for an edition not out yet. `daily:admin -- use N photo.jpg` uses your own image, after the same checks.
- **First fill:** `npm run daily:init` makes the first seven (editions 1–7 before launch). `--dry-run` prints the plans and makes no calls or writes.
- **Secrets** stay on the server: `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CRON_SECRET`, `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`, none with a `VITE_` prefix. A test checks that the built app contains none of them and no Cloudflare address.
- **Local mode** uses the procedural pictures, unless a test puts a stored picture in place.

**Stages (built Dec 19, committed locally):** migration 0016 and its database tests; the prompt system; the generator with mocked Cloudflare responses; the cron endpoint and scripts; the app reading stored pictures; the full test run and the setup guide (`docs/daily-art-setup.md`).

**Not verified against the real services:** whether Cloudflare accepts `seed` (if refused, the call is retried once without it); the real picture size; the detail threshold on real painted pictures (`daily:admin -- check`); Supabase storage calls and the cron run on Vercel.

## Player walkthrough

**First visit.** Home has one Today card (it replaces the mini-board and "Try today's puzzle"):

```
┌───────────────────────────────────────────┐
│ Interlock Daily #42                       │
│ Something round is resting by the window. │
│ 24 pieces · a new one every day           │
│ [ Play solo ]  [ Play together ]          │
└───────────────────────────────────────────┘
```

The library below loses its "Today" pill. The nav's Daily goes to `/daily` (and `/#daily` redirects there).

**Play solo** starts it straight away. The pieces are already scattered with faces up, and there's no picture to peek at. **Play together** opens a Lobby for this edition with Copy link, and the host can start alone.

**Mid-game return.** The card shows `8 of 24 · Continue`. Continue (or a refresh, or another device) opens the same room. My puzzles lists it as "Daily #42", without a thumbnail, until solved.

**Completion.** The picture fills in, then the result:

```
┌─────────────────────────────────────────────┐
│ [revealed picture]                          │
│ Daily #42 · Lemons on the sill              │
│ Solved together in 3:41 · 6 days in a row   │
│ M  T  W  T  F  S  S   ← earned days show    │
│ ▣  ▣  ▣  ▣  ▣  ▣  ·     their tiny picture  │
│ Next Daily in 7 h 12 min                    │
│ [ Share ]   [ Help a friend ]               │
└─────────────────────────────────────────────┘
```

Share text: `Interlock Daily #42 · 24/24 · Together · 6 days in a row https://<host>/daily`.

**Help a friend.** Opening a friend's invite after you've solved works as before. You can help, your result doesn't change, and their result is theirs.

**Tomorrow.** At midnight UTC, or on refocus or reconnect, the card becomes #43. A board you have open stays on #42. If it's finished after midnight, the result screen says "Finished after #42 closed, so this one's practice", and the card already says so before the cutoff ("Finish by 00:00 UTC, in 40 min, to count").

## Stages (all built Dec 19, each committed locally, nothing pushed)

1. Fixes: a failed claim is unresolved, not won; a pending or refused move can't finish; only changed pieces are saved (a 500-piece solve saves under 1,000 rows, was over 100,000).
2. Unknown puzzle ids show "Picture not available" instead of another picture.
3. Solo and Duo: a seat count fixed when the room is made (migration 0014).
4. Daily clock, art generator, clues, contact sheet (`/daily-sheet`, `npm run daily:sheet`).
5. Daily database: results, start, credit on finish, guard on room writes (migration 0015), local mirror.
6. Daily screens: `/daily`, Today card on Home, hidden picture, Hint, result, week, Share.
7. Browser runs: the four stories, phone, sideways and desktop sizes, with and without motion (`npm run daily:screens` saves screenshots).

## Rollout (needs your go-ahead at each step)

1. **Pick the launch date.** Set `DAILY_LAUNCH` in `src/lib/daily.ts` and the matching `date '…'` in `daily_edition()` in `supabase/migrations/0015_daily.sql` (a test checks they agree). Edition 1 is that UTC day. Do this before 0015 is run; after that the date can only change in a new migration, and changing it renumbers every edition.
2. **Run 0014, then 0015, then 0016** in the Supabase SQL editor, in that order, and set up the Daily art (Cloudflare token, Vercel settings, first seven pictures): `docs/daily-art-setup.md`. Both keep existing rooms working: old rooms become Duo, have no Daily edition, and finish as before (`src/net/upgrade.test.ts` runs this upgrade on an old game).
3. **Push and deploy** the app. The old app version still works against the new database, except that a direct write to a room's status is now refused (the old app never does one).
4. **Staging checklist** below, with two real accounts.

To undo: the app can be rolled back on Vercel. The database changes can stay (they're additive), or be removed by a new migration that drops `daily_results`, `daily_attempts`, the `rooms_guard` trigger and the Daily functions; Daily results would be lost.

## Staging checklist (not covered by local tests)

Local tests run against an in-memory Postgres with one connection and the local backend, so these need a real Supabase project:

- [ ] Two accounts press Play solo at the same moment in two browsers: each gets one room (row lock in `start_daily`). One account in two tabs at once: one room.
- [ ] Two players finish a together Daily at the same moment: one result each, nothing doubled (`finish_room` takes a row lock).
- [ ] The Today card and `/daily` show the edition from the server's clock on a device whose clock is wrong.
- [ ] A Daily played together over Realtime: the guest follows the host to the board, moves and hints work, both see Together.
- [ ] Results survive deleting the room (`room_id` becomes empty), and `/daily` still shows the week.
- [ ] Row-level security: another account can't read your `daily_results`, and nobody can read `daily_attempts`.
- [ ] The Share button opens the share sheet on a phone (iOS Safari, Android Chrome).

## Adding art and editions

- No daily upkeep: every edition is worked out from its number, forever.
- **Change a coming day:** add an entry to `OVERRIDES` in `src/puzzle/daily-spec.ts` for an edition not published yet (scene, subject, palette, composition or clue).
- **New scenes, subjects or palettes:** add a new era to `ERAS` that starts at a future edition, with new drawing functions beside the old ones in `daily-art.ts`. Never edit an era that has started; the fingerprint test (`src/puzzle/__fixtures__/daily-v1-first-60.json`) fails if editions 1–60 change.
- Check new art with `/daily-sheet?from=N&n=30` (dev only) or `npm run daily:sheet N 30`.

## Metrics (from `daily_results` alone)

```sql
select edition,
       count(*) as solvers,
       count(*) filter (where mode = 'together') as together,
       count(*) filter (where hints > 0) as used_hints,
       percentile_cont(0.5) within group (order by seconds) as median_seconds
from daily_results group by edition order by edition desc;
```

Returning players: players with a result on two editions in a row, from the same table.

## Limitations

- Credit checks that all 24 pieces are marked placed by members, not that each sits exactly in its slot: a member could write `placed` for pieces directly. It only affects that player's own result.
- Hints are counted per tab and sent with the finish: a reload during the puzzle resets the count shown.
- A first start fixes the mode: pressing Play together after Play solo the same day resumes the solo room.
- A finish just before midnight whose save reaches the server after midnight counts as practice.
- Local mode keeps results per tab (each tab is a player).

## Decisions (Dec 19)

- **Edition #1** is the day of the Vercel launch: a constant (`DAILY_LAUNCH`) set just before deploying. Until then it is a placeholder, and tests inject their own.
- **Solo / Duo** is a switch at the top of `/new` (Duo by default, remembered). Clicking a picture on Home uses the last choice. The Lobby shows the mode, which is fixed once the room exists.
- **Hint:** a Hint button lifts a loose piece that fits next to something already placed and outlines its spot for 2 seconds. Screen readers hear where it goes. Unlimited; the result shows how many hints were used.
- **Home:** the Today card replaces the first-visit mini-board and "Try today's puzzle". Returning players see Continue plus a smaller Today card.
- **Week strip:** Monday to Sunday, UTC.
