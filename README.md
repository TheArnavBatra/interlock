# Interlock

A two-player, real-time co-op jigsaw for the web. One player makes a room and sends
the link; both move pieces on the same table and see each other's moves live. You
can also play on your own, try the Daily, upload your own photo, or imagine a picture.

React + TypeScript + Vite, with Supabase for sign-in, rooms and real-time play.

```bash
npm install
npm run dev     # http://localhost:5173
npm test        # unit, database and screen tests
npm run e2e     # two players in a real browser
```

Without Supabase settings in `.env`, the app runs in **local mode**: rooms live in
the browser, and two tabs act as two players.

## Imagine: two attempts a day

Imagine turns a short description into a private picture to play.

- Each account gets **two attempts per day**. The day resets at midnight UTC,
  shown in your local time.
- **Generate and Try another each use an attempt once sent**, even if the picture
  can't be shown.
- A description refused before any picture is made uses nothing. So does Imagine
  being out of pictures for the day.
- Descriptions are checked by OpenAI's moderation, painted by Cloudflare Workers AI,
  and the finished picture is checked again before you see it. Leave out names and
  personal details. Descriptions aren't saved.
- Previews are private and last 24 hours unless saved. You can keep up to 10.

Imagine is **off by default** and stays off until its server settings are added.
See [docs/imagine-setup.md](docs/imagine-setup.md).

## More

- `CLAUDE.md`: how the app works and the project's working rules.
- `docs/daily-art-setup.md`: the Daily's AI pictures.
