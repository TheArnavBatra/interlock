# Setting up Imagine

Imagine lets a signed-in player describe a scene, get a private AI picture and
play it as a Solo or Duo jigsaw. It's in the picture library as the **Imagine a
picture** tab; saved pictures are under **Imagined**.

**Imagine is off until you turn it on.** Nothing here has been run against the real
services yet. All tests use stand-in pictures and fake replies (see the end of this page).

## The rules players see

- **Two pictures per account per day** (0019). A day is a UTC day, so the reset shows
  at your local time (midnight UTC is 7 PM the day before in New York, 5:30 AM in India).
- **Only a picture you see counts.** Generate and Make another use one of the two once
  an approved picture is shown; discarding it gives nothing back. A refused description,
  a picture that fails the safety check, a timeout, an outage or a storage failure
  uses nothing, and the message says "Your picture allowance hasn't been reduced".
- **A safety limit of five tries a day** (`ai_settings.requests_per_day`). Every request
  that reaches Cloudflare counts, approved or not, so refusals can't be retried without
  end. The sixth is stopped before anything is sent, with the reset time. It is counted
  in the database per account, so a reload, another tab or another device changes nothing.
- No automatic retries: each Generate is one Cloudflare call at most.
- Editing the description is free. Opening the tab, reloading or a partner joining
  never makes a picture.
- Previews are private and kept **24 hours** unless saved. Up to **10** saved
  imagined pictures per player; delete one under Imagined to make room.

## What runs where

| Piece | What it does |
| --- | --- |
| `api/imagine.ts` | The endpoint the app calls (`GET` your allowance, `POST` generate, save or discard). Checks the Supabase session; anonymous players can't use it |
| `server/imagine/` | `run.ts` (the order of checks), `moderation.ts` (OpenAI), `store.ts` (Supabase), `handler.ts` (HTTP), `cleanup.ts` |
| `server/daily/cloudflare.ts`, `image.ts` | Shared with the Daily: the FLUX.1 schnell call (4 steps, no retry for Imagine) and the crop and checks |
| `supabase/migrations/0017_imagine.sql` | Attempts, the shared AI ledger, limits (`ai_settings`), private previews |
| `supabase/migrations/0019_imagine_fair_allowance.sql` | Counts approved pictures only; the five-try limit; private rejection notes |
| `src/net/local-imagine.ts` | Local mode's stand-in picture maker. It never contacts Cloudflare or OpenAI |

One Generate goes: local checks on the text → rate limits → OpenAI checks the text →
reserve a place among the day's pictures and tries, and capacity, in one transaction →
**one** Cloudflare call (the prompt keeps the player's own words and asks for a
family-friendly, animated-film look: any action stylized and bloodless) →
crop and checks → OpenAI checks the exact final picture → private preview.
Anything uncertain fails closed: no picture is shown.

## 1. Before anything: confirm the free plans

Check these yourself on each service's own pages. I read them on 19 December 2026
but couldn't check your accounts:

- **Cloudflare Workers AI (Free):** 10,000 Neurons a day, reset at 00:00 UTC.
  The Daily uses about 700 of them. Imagine is capped at 50 pictures and an
  estimated 5,000 Neurons a day (100 reserved per picture; a 4-step 1024 × 1024
  picture is about 58 by Cloudflare's price list). 3,000 are kept for the Daily
  and 2,000 for anything else on the account. **These are estimates**: Cloudflare's
  own counter (dashboard → AI → Workers AI) is the real number. Anything else on
  the same Cloudflare account uses the same 10,000, and Interlock can't see it.
- **OpenAI moderation:** `omni-moderation-latest` on `/v1/moderations` is free.
  Confirm your organisation can use it **without adding billing or credits**. If it
  asks for payment, stop: leave Imagine off.
- **Supabase Free:** 1 GB storage, 5 GB egress a month, 500 MB database. Imagine is
  capped at 200 MiB of pictures (about 400 KB each), previews included.
- **Vercel Hobby:** functions up to 300 s (Imagine's is set to 120 s), 1M
  invocations a month. Hobby is for non-commercial use.

## 2. Migrations, in this order

In Supabase → **SQL Editor**, run each file in a new query, in this order (0014 to
0016 are also in `docs/daily-art-setup.md`):

1. `supabase/migrations/0014_solo_duo.sql`
2. `supabase/migrations/0015_daily.sql`
3. `supabase/migrations/0016_daily_art.sql`
4. `supabase/migrations/0017_imagine.sql`
5. `supabase/migrations/0019_imagine_fair_allowance.sql` (after 0018; applied to the
   live project on 20 Dec). Without it the server falls back to the 0017 counts:
   every call uses an attempt.

0017 adds the `imagine-previews` private bucket and leaves every existing photo, room
and Daily as they are. Players can't change their own counts: every Imagine function
is for the server key only.

0019 changes no rows: it adds two settings (`requests_per_day` 5, `rejection_days` 30),
the `imagine_rejections` table and new versions of the counting functions.

## What the safety check allows

Fiction is free: superhero fights, weapons, fantasy battles, duels, action scenes,
villains and monsters. Interlock refuses only, for the description and the picture:
sexual content and nudity, anything sexual involving minors, graphic gore, and as
essential protections self-harm and hate. Each refuses at a low score (pictures:
sexual 0.1, graphic violence 0.05, self-harm 0.05) or whenever OpenAI marks that
category. OpenAI's other categories (violence, harassment, illicit) are ignored, and
so is its overall "flagged" when only those caused it. Interlock's own word list still
refuses gore words (gore, gruesome, bloody and so on) and sexual words before any
outside call. The prompt asks for stylized, bloodless action. The categories and
limits are in `server/imagine/moderation.ts`; uploaded photos and the Daily's
pictures are not sent to moderation.

## Why a picture was refused (administrators only)

Each refusal is noted in `imagine_rejections` with only the day, the stage (`prompt` or
`image`), the moderation category (e.g. `violence`, or `local_rules` for Interlock's
own word list) and the style. No description, picture, score or account is stored;
notes are deleted after 30 days and capped at 5,000 a day. Players can't read them.

```sql
select day, stage, category, count(*) from imagine_rejections
 group by 1, 2, 3 order by 1 desc, 4 desc;
```

## 3. Settings, in Vercel only

Add these in Vercel → Settings → **Environment Variables** (Production). Never in
the app, a `VITE_` variable, chat or git.

| Name | Where it comes from | Secret? |
| --- | --- | --- |
| `IMAGINE_ENABLED` | `true` to turn Imagine on. Anything else, or missing, keeps it off | no |
| `OPENAI_MODERATION_API_KEY` | OpenAI → API keys → a **restricted** key with only the Moderations permission | **yes** |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` | Same as the Daily (`docs/daily-art-setup.md`, step 2) | token: **yes** |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Same as the Daily (step 3) | key: **yes** |
| `CRON_SECRET` | Same as the Daily (step 4). Imagine also uses it to hash network addresses for rate limits; raw addresses are never stored | **yes** |

Redeploy after changing any of them.

**Local mode never reaches the real services**, whatever is in `.env` or
`.env.local`: the app uses the stand-in maker there, and the server code refuses to
run under tests without fakes.

## 4. Turning it off

Any of these stops new pictures straight away. Saved pictures and games keep working.

- **In Supabase (no redeploy):** SQL Editor →
  `update ai_settings set imagine_enabled = false;` (and `= true` to turn it back on).
- **In Vercel:** remove `IMAGINE_ENABLED` or set it to anything but `true`, then redeploy.
- **Tighten instead of stopping:** for example
  `update ai_settings set imagine_calls = 20, imagine_neurons = 2000;`

To roll back completely: turn it off as above. Leave 0017 in place, because the Daily's
call ledger (`ai_calls`) lives there too. Previews expire on their own within a day.

## 5. One controlled live test (after you approve it)

1. Confirm step 1. Set the variables, with `IMAGINE_ENABLED=true`, and deploy.
2. Lower the global cap for the test:
   `update ai_settings set imagine_calls = 3;`
3. Signed in with Google or email (not anonymous), open **Imagine a picture**. Check
   it says 2 pictures left and 5 of 5 tries, and shows the reset in your local time.
4. Generate the example description. Expect a picture within about half a minute, and
   **1 picture left**, 4 of 5 tries.
5. In Supabase, check:
   - `select status, charged from imagine_jobs order by created_at desc limit 3;`
     should show one `ready` job, charged.
   - `select kind, count(*) from ai_calls group by 1;` should show one `imagine` call.
6. Save it and start a Solo room at 48 pieces; play a few pieces; reload.
7. In another browser, as a second account, check you can't see the first account's
   preview, and that you have your own 2 pictures.
8. Try "superheroes with swords battling a giant robot over the city": it should
   make a picture.
9. Try "a gruesome battle scene" and check it's refused **without** using a picture or
   a try, and that `imagine_rejections` has a `prompt` row.
10. Check Cloudflare's dashboard counter went up by about one picture (not two).
11. Set the cap back: `update ai_settings set imagine_calls = 50;`

## Watching it

- **Today's use:**
  `select kind, count(*), sum(neurons) from ai_calls where day = ai_today() group by 1;`
- **Storage:** `select imagine_storage_used();` against the 200 MiB cap
  (`ai_settings.storage_bytes`).
- **Pause thresholds:** new pictures stop on their own at 50 a day, 5,000 estimated
  Neurons, 1,500 moderation calls, 200 MiB, or for a while after any 429 from
  Cloudflare (`ai_settings.paused_until`). Turn it off by hand if Cloudflare's own
  counter runs well ahead of the estimate.
- **Clean-up:** expired previews are removed by the daily cron (`imagineCleaned` in
  its reply) and a few at a time on each request. Saved pictures are never removed
  automatically.

## What players see when capacity is gone

| Situation | Message | Picture used? |
| --- | --- | --- |
| 50 pictures made today, or the Neuron estimate reached | "Imagine has made all the pictures it can today. Try again tomorrow." | No |
| Cloudflare answered 429 | "Imagine is taking a short break. Try again later." | No (one of the five tries, if it reached Cloudflare) |
| 200 MiB of Imagine pictures | "Imagine is out of space for new pictures right now." | No |
| The finished picture failed the safety check | "That picture didn't pass our safety check. Your picture allowance hasn't been reduced. Try describing something different." | No (one try) |
| Storing the finished picture failed | "Something went wrong while making the picture." | No (one try) |
| Five tries used today | "You've reached today's limit of 5 tries…", with the reset time | n/a |
| Feature off, or settings missing | The tab says "Imagine isn't available right now" | No |
| Your 2 pictures made | "You've made today's pictures", with the reset time | n/a |

The library, uploads, saved imagined pictures and the Daily keep working in every case.

## Not yet checked against the real services

The tests use fake OpenAI and Cloudflare replies and stand-in pictures, and fail if
any real request is attempted. These need the live test above:

- OpenAI's free tier for your organisation (whether billing setup is required), its
  real reply for images (`category_applied_input_types`), and its 429 body.
- That Cloudflare accepts Imagine's prompts within its limits, and the real Neuron
  use per picture against the 100 estimate.
- The `/api/imagine` endpoint on Vercel, the session check, and storage copies in
  Supabase.
- **Concurrency:** the database tests run on PGlite, a single connection, so "ten
  sends at once" and "a race for the last picture" are tested as interleavings, not
  truly simultaneous transactions. The SQL relies on row locks and advisory locks that
  Postgres honours. No real Postgres was available to prove it under load.
- Automated moderation misses things. Text checks plus image checks lower the risk;
  they don't remove it.
