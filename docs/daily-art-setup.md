# Setting up the Daily's AI pictures

After this setup, a new Daily picture is made every day on its own, a week ahead, for free. You do it once. It takes about 30 minutes.

How it fits together: once a day, Vercel calls a small server function in the app. That function asks Cloudflare's AI for a picture, checks it, and saves it in your Supabase project. Players only ever load saved pictures. If anything fails for a whole week, that day's Daily uses the drawn picture instead, so the Daily always works.

You need accounts at **Cloudflare**, **Supabase** (you have one) and **Vercel** (free plans). Do the steps in order.

---

## 1. Pick the launch date

The first Daily Challenge is on the launch date; each later day counts up from it
(players never see the number, but the database and art job use it).
**Done: the date is 19 December 2026**, set in both places below, and 0015 is
applied to the live project.

1. `src/lib/daily.ts`: `DAILY_LAUNCH`.
2. `supabase/migrations/0015_daily.sql`: `date '2026-12-19'` in `daily_edition`.
3. `npm test` fails if the two dates don't match.

Changing the date now takes a new migration and renumbers every day, so leave it.

## 2. Cloudflare: an account ID and a token

1. Sign up or sign in at [dash.cloudflare.com](https://dash.cloudflare.com). The free plan is enough; you don't need a payment card.
2. In the left menu, open **AI** → **Workers AI**.
3. Select **Use REST API**.
4. Next to **Account ID**, copy the value. This is `CLOUDFLARE_ACCOUNT_ID`.
5. Select **Create a Workers AI API Token**. Check the prefilled details, then select **Create API Token**, then **Copy API Token**. This is `CLOUDFLARE_API_TOKEN`. Keep it somewhere safe: Cloudflare shows it only once.

**Free limit:** Cloudflare's free allocation is 10,000 "neurons" a day, reset at 00:00 UTC. One picture costs about 58. The app makes at most 12 tries a day (about 700 neurons, 7% of the free amount), and normally just 1. On the free plan, going over the limit makes requests fail; it never charges you.

## 3. Supabase: migrations and the server key

1. Open your project at [supabase.com/dashboard](https://supabase.com/dashboard) → **SQL Editor**.
2. Run these three files, **in this order**. For each one, open a new query, paste the whole file and select **Run**:
   - `supabase/migrations/0014_solo_duo.sql`
   - `supabase/migrations/0015_daily.sql` (with your launch date from step 1)
   - `supabase/migrations/0016_daily_art.sql`

   Each should finish with "Success. No rows returned". Existing games keep working.
3. Get the server key. Go to **Project Settings** → **API Keys** and copy the **secret** key: `service_role` in the legacy tab, or a key starting `sb_secret_`. This is `SUPABASE_SERVICE_ROLE_KEY`.
   - **This key can read and change everything.** It only ever goes in Vercel's settings and in your own `.env.local`. Never put it in the app, in a `VITE_` variable, or in git.
4. Your project URL (Project Settings → API, for example `https://xxxx.supabase.co`) is `SUPABASE_URL`. It's the same value as `VITE_SUPABASE_URL`.

Migration 0016 creates a private storage bucket, `daily-art`, kept apart from players' photos. You don't need to set anything up for it.

## 4. A cron secret

The secret proves a request comes from Vercel's scheduler and not from a stranger. Make a random one in the terminal:

```bash
openssl rand -hex 32
```

Copy the output. This is `CRON_SECRET`.

## 5. Make the first seven pictures from your computer

Making the first week yourself lets you check them before anyone plays. Do it **at least a day before launch**: a Daily can only get an AI picture before its day starts.

1. Create a file called `.env.local` in the project folder. It is never committed. Add:

   ```
   CLOUDFLARE_ACCOUNT_ID=...
   CLOUDFLARE_API_TOKEN=...
   SUPABASE_URL=https://xxxx.supabase.co
   SUPABASE_SERVICE_ROLE_KEY=...
   ```

2. See what will be made. The dry run makes no calls and saves nothing:

   ```bash
   npm run daily:init -- --dry-run
   ```

3. Make them. This takes a minute or two:

   ```bash
   npm run daily:init
   ```

   It should end with "Made 7". If it stopped early (for example "rate_limited"), run it again later; finished pictures are skipped.

4. Look at them:

   ```bash
   npm run daily:admin
   ```

   Then open `daily-preview/index.html` in your browser. It shows each coming day's picture, title, clue and prompt. The folder isn't committed, because it shows pictures players haven't seen yet.

## 6. Vercel: deploy with the settings

1. At [vercel.com](https://vercel.com), sign up with GitHub and select **Add New** → **Project**. Import `puzzle-together`. Vercel detects Vite; keep the defaults.
2. Before deploying, open **Environment Variables** and add these seven, for **Production**:

   | Name | Value | Secret? |
   | --- | --- | --- |
   | `VITE_SUPABASE_URL` | your Supabase URL | no, it's in the app |
   | `VITE_SUPABASE_ANON_KEY` | your Supabase publishable/anon key | no, it's in the app |
   | `SUPABASE_URL` | the same URL | no |
   | `SUPABASE_SERVICE_ROLE_KEY` | from step 3 | **yes** |
   | `CLOUDFLARE_ACCOUNT_ID` | from step 2 | no |
   | `CLOUDFLARE_API_TOKEN` | from step 2 | **yes** |
   | `CRON_SECRET` | from step 4 | **yes** |

   Only the two `VITE_` ones reach players' browsers. The secret ones stay on the server.
3. Select **Deploy**.
4. Check the schedule: open the project → **Settings** → **Cron Jobs**. You should see `/api/cron/daily-art` at `0 12 * * *` (once a day, sometime between 12:00 and 12:59 UTC on the free plan).
5. After deploying, add the Vercel address to Supabase (Authentication → URL Configuration: Site URL and redirect URLs). Also publish the Google sign-in app (Google Cloud → Audience), as in [deploy.md](deploy.md).

## 7. Check it works

1. **Run the job once by hand.** On the Cron Jobs page select **Run**, or use the terminal with your address and secret:

   ```bash
   curl -H "Authorization: Bearer YOUR_CRON_SECRET" https://YOUR-APP.vercel.app/api/cron/daily-art
   ```

   You should get something like `{"planned":0,"made":[],"rejected":[],"calls":0,"stopped":null}`. Seven pictures are already ready, so there was nothing to do.
2. **Check that strangers are refused.** The same URL without the header must return `{"error":"unauthorized"}`.
3. **The next day**, look at the function's logs in Vercel (Logs, filter `/api/cron/daily-art`). `"made":[N]` means a new picture was added for a week ahead. Or run `npm run daily:admin`.
4. **On launch day**, open the app's Daily: you see the clue, and after solving, the AI picture and its title.

## Day to day

- **Nothing to do.** Each day the job adds the picture for a week ahead.
- **Preview** the coming week any time with `npm run daily:admin`.
- **Replace** a picture you don't like, as long as its day hasn't started:
  - `npm run daily:admin -- redo 12` gives #12 a different place and makes a new picture straight away.
  - `npm run daily:admin -- use 12 photo.jpg --title "Our garden" --clue "Something is blooming."` uses your own image. It is cropped to 3:2 and goes through the same checks.
  - `npm run daily:admin -- check photo.jpg` tells you whether a picture would pass, without saving anything.
- **A Daily that is out never changes**, even through these commands: the database refuses.

## If something goes wrong

| What you see | What it means | What to do |
| --- | --- | --- |
| `{"error":"unauthorized"}` from Vercel's own run | `CRON_SECRET` changed after the last deploy | Redeploy: each deploy keeps the secret it was built with |
| `{"error":"not_configured","missing":[...]}` | A setting is missing in Vercel | Add the named variables, then redeploy |
| `"stopped":"auth"` | Cloudflare refused the token | Make a new token (step 2), update it in Vercel, redeploy |
| `"stopped":"rate_limited"` | Cloudflare's free allocation ran out for the day | Nothing: the next day's run tries again |
| `"rejected":[{"reason":"flat_areas"}]` again and again | Pictures keep failing the "every piece has detail" check | Run `daily:admin -- check` on a downloaded picture. If good pictures fail, lower `minPieceDetail` in `server/daily/image.ts` |
| A day shows the drawn picture | No AI picture passed in the week before that day | Nothing; it's the same for everyone. Check the logs for why |

## What it costs

Nothing, within the free plans:

- **Cloudflare:** at most about 700 of 10,000 free neurons a day.
- **Vercel Hobby:** one cron job a day and up to 5 minutes per run; the job stops starting new pictures after about 3 minutes. Vercel's Hobby plan is for non-commercial use.
- **Supabase free plan:** about 150 KB per picture, roughly 55 MB a year of the 1 GB of storage.

## Not yet checked against the real services

The tests use stand-in pictures and fake replies; they never call Cloudflare. These things need a first real run:

- ~~That Cloudflare accepts `seed`~~ Checked 19 Dec 2026: it was refused for every picture, so the Daily no longer sends one (one call per picture).
- The exact size of Cloudflare's pictures (expected 1024 × 1024, cropped to 1024 × 683).
- Whether the detail check suits real painted pictures. The limits were set from test images; see the table above.
- The Supabase storage calls and the cron run on Vercel itself.
