# Deploying Interlock to Vercel

**Deployed 20 Dec 2026** at https://interlock-coral.vercel.app (Vercel project
`interlock`; every push to `main` deploys). Steps 1–3 and the live checks are done;
the Google OAuth app was published the same day (step 4), with `/terms` as its
privacy and terms page. The checklist below is kept
for reference.

**Vercel Deployment Protection (set 20 Dec):** Vercel Authentication covers
**preview deployments only** (Settings → Deployment Protection, "Only Preview
Deployments"). Production addresses (`interlock-coral.vercel.app`, the team alias and
production deployment links) are public; Interlock's own sign-in still guards every
screen, and the database refuses signed-out reads. Preview links need a Vercel login
on the team, and have no server secrets, so their API can't call providers.
Everything here was checked on localhost on 19 Dec 2026 against the real Supabase
project, Cloudflare Workers AI and OpenAI moderation, both with `npm run dev` and with
the production build (`npm run build && npm run preview`, port 4173).

## Before you start

- **Vercel Hobby (free) is for non-commercial use only.** If Interlock ever earns
  money (ads, payments), it needs a paid plan.
- The address will be `https://<project>.vercel.app`. There is no custom domain
  (decided Dec 18), so the app sends no email and has no password reset.
- The database is up to date: migrations **0001 to 0020 are applied** to the live
  Supabase project (0019 and 0020 on 20 Dec). The Daily Challenge started on **19 Dec 2026**.

## 1. Create the Vercel project

1. On vercel.com, **Add New → Project**, import `TheArnavBatra/puzzle-together`.
2. Framework preset: **Vite**. Build command `npm run build`, output `dist` (the
   defaults). Leave the root directory as is.
3. Don't deploy yet: add the settings below first.

## 2. Environment variables (Project → Settings → Environment Variables)

Copy the values from your local `.env` and `.env.local`. Never paste them anywhere else.

| Name | Where it's used | Secret? |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | the app in the browser | no, public |
| `VITE_SUPABASE_ANON_KEY` | the app in the browser (publishable key) | no, public |
| `SUPABASE_URL` | server functions | no |
| `SUPABASE_SERVICE_ROLE_KEY` | server functions only | **yes** |
| `CLOUDFLARE_ACCOUNT_ID` | Daily art, Imagine | yes |
| `CLOUDFLARE_API_TOKEN` | Daily art, Imagine (Workers AI only) | **yes** |
| `OPENAI_MODERATION_API_KEY` | Imagine's checks (moderation is free) | **yes** |
| `CRON_SECRET` | Vercel sends it to the cron job | **yes** |
| `IMAGINE_ENABLED` | `true` to offer Imagine; anything else turns it off | no |

Set them for **Production** (and Preview if you want preview links to work fully).
Only the two `VITE_` names reach the browser; the build was checked to contain no
other value (see Security below).

## 3. Supabase (Authentication → URL Configuration)

- **Site URL:** `https://<project>.vercel.app`
- **Redirect URLs:** add `https://<project>.vercel.app/**`. Keep
  `http://localhost:5173/**` for local work.

## 4. Google sign-in

- In Google Cloud (project "Interlock", OAuth client "Interlock web") nothing changes
  for the redirect: it goes to Supabase, not to Vercel.
- **Publish the app** (Audience page → Publish) so anyone can sign in, not only the
  listed test users. Google's screen will keep showing the Supabase address.

## 5. Deploy and check

1. Deploy. The cron job (`vercel.json`, 12:00 UTC daily) is created on production
   deploys only.
2. Run the live checks against the deployed site:
   ```bash
   LIVE_URL=https://<project>.vercel.app npm run live
   ```
   This signs in the two test accounts from `.live-test-accounts.json` (on your
   computer only) and plays Duo, Solo, a photo, and the Daily. Add `LIVE_IMAGINE=1`
   to make one real Imagine picture (uses one of that account's two daily attempts).
3. By hand, things only a deployed site can show:
   - **Google sign-in** start to finish (not tested on localhost).
   - **Cron:** Vercel → Project → Settings → Cron Jobs → Run. Then
     `npm run daily:admin` should list seven ready days.
   - Open a room link on a phone (`/r/CODE`) to check the rewrite.

## Security (checked 19 Dec 2026)

- `.env`, `.env.local`, `.live-test-accounts.json` and `daily-preview/` are
  git-ignored; only `.env.example` (placeholders) is tracked.
- The production bundle contains no server value and no source maps
  (`build.sourcemap: false`).
- `/api/cron/daily-art` answers 401 without the right `CRON_SECRET`.
- `/api/imagine` refuses other origins (403), signed-out callers (401) and bodies over
  64 KB (413). Its limits (2 attempts per account per day, 50 pictures and about 5,000
  Neurons a day for everyone, 3,000 kept for the Daily) live in the database.
- All tables have row-level security; the photo, Daily art and Imagine buckets are
  private.
- On localhost only, `npm run dev` / `npm run preview` also run the `api/` handlers
  (`server/dev/api-plugin.ts`). They answer only `localhost` hosts and never serve
  dotfiles or the server, api, scripts, supabase, docs, live or test folders.

## If something goes wrong

- **App:** Vercel → Deployments → pick the previous one → **Promote to Production**.
- **Imagine:** set `IMAGINE_ENABLED` to `false` and redeploy, or in Supabase run
  `update ai_settings set imagine_enabled = false;` (takes effect at once).
- **Daily art:** if the job fails, each day falls back to its drawn picture by
  itself. Replace a bad picture with `npm run daily:admin -- redo N` or
  `-- use N photo.jpg`.
- **Database:** migrations are additive; there's no need to roll them back to roll
  back the app.

## Free-tier use so far

Checked against the official pricing pages on 19 Dec 2026:

- **Cloudflare Workers AI:** 10,000 Neurons a day free. One Daily or Imagine picture
  is about 58 Neurons; the ledger reserves 100 per call. Day one used 15 calls
  (7 Daily pictures, recorded twice before the seed fix, and 1 Imagine).
- **OpenAI moderation:** free, but the key must belong to an OpenAI account; whether
  that account has billing set up was not checked (nothing here needs it).
- **Supabase Free:** 1 GB file storage, shared by photos, Daily art and Imagine.
