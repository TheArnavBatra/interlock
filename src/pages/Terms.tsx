import { Card } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import './terms.css';

const REPO = 'https://github.com/TheArnavBatra/puzzle-together';

/** Terms and privacy, readable without signing in. Linked only from the site footer. */
export function Terms() {
  return (
    <div className="il-root page">
      <TopNav />
      <main className="terms">
        <Card className="terms-card">
          <h1>Terms and privacy</h1>
          <p className="terms-updated">Last updated 20 December 2026</p>
          <p>
            Interlock is a free, non-commercial jigsaw you play on your own or with one other person.
            This page says what you agree to by using it and what happens to your information.
          </p>

          <h2>Using Interlock</h2>
          <ul>
            <li>Interlock is free. There are no ads and nothing to buy.</li>
            <li>Only upload photos you have the right to use. Don't upload anything illegal, sexual, hateful or meant to hurt someone.</li>
            <li>Imagine pictures must stay family-friendly. Descriptions and pictures that break this are refused.</li>
            <li>We may remove content or close an account that breaks these rules.</li>
            <li>Interlock is provided as it is, without guarantees. It may change, pause or stop, and saved puzzles could be lost.</li>
          </ul>

          <h2>What we keep</h2>
          <ul>
            <li><strong>Your account:</strong> your email address, or your name and email from Google if you sign in with Google, and the player name you choose.</li>
            <li><strong>Your puzzles:</strong> the rooms you join, where every piece is, who placed it, and when puzzles were finished. Daily Challenge results, for streaks.</li>
            <li><strong>Your photos:</strong> the photos you upload or save from Imagine, with their names. They're private: only you, and the players in a room that uses one, can see them.</li>
            <li><strong>On your device:</strong> your sign-in and your settings (sound, motion, guide) are kept in your browser.</li>
          </ul>
          <p>
            We don't use advertising or tracking cookies, we don't sell your information, and we don't share it
            except with the services below that run Interlock. Vercel counts anonymous visits (pages viewed, country,
            device type and the site you came from) without cookies, and never sees room codes.
          </p>

          <h2>Imagine a picture</h2>
          <p>
            Your description is checked by OpenAI's moderation service, painted by Cloudflare Workers AI, and the
            finished picture is checked by OpenAI again. Descriptions aren't saved. An unsaved preview is deleted
            after 24 hours. When something is refused we note only which kind of check it failed, kept for 30 days.
            To limit misuse we keep a scrambled, unreadable form of your network address for up to two days.
          </p>

          <h2>Services we use</h2>
          <ul>
            <li>Supabase: accounts, the database and photo storage.</li>
            <li>Vercel: hosting the site, and counting anonymous visits.</li>
            <li>Google: only if you choose to sign in with Google.</li>
            <li>Cloudflare Workers AI and OpenAI: Imagine and the Daily Challenge pictures.</li>
          </ul>

          <h2>Deleting your information</h2>
          <p>
            You can delete your photos, and delete or leave your puzzles, from Interlock itself. Signing out keeps
            your account. To have your whole account removed, ask through the project's{' '}
            <a href={REPO} target="_blank" rel="noreferrer">GitHub page</a>, without posting your email there,
            and we'll arrange it.
          </p>

          <h2>Children</h2>
          <p>Interlock is not meant for children under 13, and they shouldn't make an account.</p>

          <h2>Changes</h2>
          <p>If these terms change, this page will show the new date. Using Interlock after that means you accept them.</p>
        </Card>
      </main>
    </div>
  );
}
