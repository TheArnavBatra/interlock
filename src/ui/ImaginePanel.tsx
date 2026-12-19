import { useEffect, useId, useRef, useState } from 'react';
import { Button, Segmented } from './components';
import { Icon } from './Icon';
import { backend, type MyPhoto } from '../net';
import { PIECE_OPTIONS } from '../data/library';
import {
  charCount, checkDescription, codeText, EXAMPLE, MAX_CHARS, newKey, PROBLEM_TEXT, SAFE_EXAMPLE, STYLES,
  type DescriptionProblem, type ImagineAllowance, type ImagineCode, type ImaginePreview, type ImagineReply, type StyleId,
} from '../lib/imagine';
import './imagine.css';

const POLL_MS = 3000;
const POLL_TRIES = 40; // about two minutes
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** "1:00 AM" today, or "tomorrow at 1:00 AM", in the player's own time. */
export function resetPhrase(resetAt: string, now = new Date()): string {
  const at = new Date(resetAt);
  const time = at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return at.toDateString() === now.toDateString() ? `at ${time}` : `tomorrow at ${time}`;
}

/** "Save and start a room" → "Start a room", for a picture already saved. */
const afterSave = (label: string) => {
  const rest = label.replace(/^Save and /, '');
  return rest.charAt(0).toUpperCase() + rest.slice(1);
};

type Message = { text: string; tone: 'error' | 'info'; action?: 'imagined' | 'example' };

/**
 * Imagine, inside the picture library: describe a scene, get a private picture,
 * save it and play it. The allowance always comes from the server. Nothing is
 * made except when Generate or Try another is pressed.
 */
export function ImaginePanel({ onPlay, playLabel, onSaved, onShowImagined }: {
  onPlay: (puzzleId: string, count: number) => void;
  /** "Save and start a room" or "Save and play". */
  playLabel: string;
  onSaved: (photo: MyPhoto) => void;
  onShowImagined: () => void;
}) {
  const ids = useId();
  const [allowance, setAllowance] = useState<ImagineAllowance | null>(null);
  const [off, setOff] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState<StyleId>('gouache');
  const [problem, setProblem] = useState<DescriptionProblem | null>(null);
  const [busy, setBusy] = useState<'making' | 'saving' | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [preview, setPreview] = useState<ImaginePreview | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [count, setCount] = useState<number>(120);
  const [saved, setSaved] = useState<string | null>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const resultRef = useRef<HTMLHeadingElement>(null);
  const live = useRef(true);
  // Guards against a second press before React re-renders (state is a frame behind).
  const pressed = useRef(false);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);

  const show = (r: ImagineReply) => {
    if ('allowance' in r && r.allowance) setAllowance(r.allowance);
  };

  // The allowance (and any preview waiting from before a reload). Makes nothing.
  useEffect(() => {
    let stop = false;
    (async () => {
      try {
        let s = await backend.imagineStatus();
        if (stop) return;
        if (s.state === 'off') { setOff(true); return; }
        setAllowance(s.allowance);
        const waiting = s.allowance.previews[0];
        if (waiting) showPreview(waiting);
        // A picture still being made from before a reload: wait for it, gently.
        for (let i = 0; s.state === 'status' && s.allowance.working && i < POLL_TRIES && !stop; i++) {
          setBusy('making');
          await sleep(POLL_MS);
          s = await backend.imagineStatus();
          if (s.state === 'status') {
            setAllowance(s.allowance);
            if (s.allowance.previews[0]) showPreview(s.allowance.previews[0]);
          }
        }
        if (!stop) setBusy(null);
      } catch {
        if (!stop) setLoadFailed(true);
      }
    })();
    return () => { stop = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Load the preview picture (private: it comes through the backend).
  useEffect(() => {
    setPreviewUrl(null);
    if (!preview) return;
    let stop = false;
    backend.imaginePreviewUrl(preview.path).then((u) => { if (!stop) setPreviewUrl(u); }, () => {});
    return () => { stop = true; };
  }, [preview?.path]); // eslint-disable-line react-hooks/exhaustive-deps

  function showPreview(p: ImaginePreview) {
    setPreview(p);
    setSaved(null);
    setName((n) => n || suggestName());
  }

  const suggestName = () => `Imagined ${new Date().toLocaleDateString([], { day: 'numeric', month: 'short' })}`;
  const remaining = allowance?.remaining ?? 0;
  const triesLeft = allowance ? Math.max(0, allowance.requestsLimit - allowance.requestsUsed) : 0;
  const blocked = !allowance || remaining <= 0 || triesLeft <= 0 || allowance.paused || !allowance.enabled;
  /** Words for an outcome, with when the day's limits reset. */
  const say = (code: ImagineCode, al = allowance) =>
    codeText(code, al ? { reset: resetPhrase(al.resetAt), tries: al.requestsLimit } : {});

  /** One deliberate press: one key. Retries of the same press reuse it, so nothing is made twice. */
  async function generate() {
    if (pressed.current || busy || blocked) return;
    const checked = checkDescription(prompt);
    if (!checked.ok) {
      setProblem(checked.problem === 'not_allowed' ? 'not_allowed' : checked.problem);
      textRef.current?.focus();
      return;
    }
    setProblem(null);
    setMessage(null);
    pressed.current = true;
    setBusy('making');
    const key = newKey();
    const req = { key, prompt: checked.text, style };
    let r: ImagineReply | null = null;
    try {
      for (let i = 0; i < POLL_TRIES && live.current; i++) {
        try {
          r = await backend.imagine(req);
        } catch {
          // The connection dropped: ask again with the same key (never a second picture).
          r = null;
          if (i >= 2) break;
          await sleep(POLL_MS);
          continue;
        }
        show(r);
        if (r.state !== 'working') break;
        await sleep(POLL_MS);
      }
    } finally {
      pressed.current = false;
      if (live.current) setBusy(null);
    }
    if (!live.current) return;
    if (!r) { setMessage({ text: "Couldn't reach Interlock. Check your connection; if a picture was started it will appear here.", tone: 'error' }); return; }
    if (r.state === 'ready') {
      showPreview(r.preview);
      setName(suggestName());
      setMessage(null);
      requestAnimationFrame(() => resultRef.current?.focus());
      return;
    }
    if (r.state === 'working') { setMessage({ text: 'Your picture is taking a while. It will appear here when it is ready.', tone: 'info' }); return; }
    if (r.state === 'invalid') { setProblem((r.problem in PROBLEM_TEXT ? r.problem : 'empty') as DescriptionProblem); textRef.current?.focus(); return; }
    if (r.state === 'refused' || r.state === 'error') {
      setMessage({
        text: say(r.code, r.allowance ?? allowance), tone: 'error',
        action: r.code === 'saved_full' ? 'imagined' : r.code === 'prompt_refused' || r.code === 'output_refused' ? 'example' : undefined,
      });
    }
  }

  async function keep(play: boolean) {
    if (!preview || busy || pressed.current) return;
    pressed.current = true;
    if (!name.trim()) { setMessage({ text: codeText('bad_name'), tone: 'error' }); return; }
    setBusy('saving');
    setMessage(null);
    try {
      const r = await backend.imagineSave(preview.job, name.trim());
      show(r);
      if (r.state === 'saved') {
        setSaved(r.puzzleId);
        onSaved({ puzzleId: r.puzzleId, name: name.trim(), source: 'imagined' });
        if (play) onPlay(r.puzzleId, count);
        else setMessage({ text: `Saved as ${name.trim()}. It's under Imagined, ready to play any time.`, tone: 'info', action: 'imagined' });
      } else if (r.state === 'error' || r.state === 'refused') {
        setMessage({ text: codeText(r.code as ImagineCode), tone: 'error', action: r.code === 'saved_full' ? 'imagined' : undefined });
      }
    } catch {
      setMessage({ text: "Couldn't save it. Check your connection and try again.", tone: 'error' });
    } finally {
      pressed.current = false;
      if (live.current) setBusy(null);
    }
  }

  async function throwAway() {
    if (!preview || busy) return;
    try {
      const r = await backend.imagineDiscard(preview.job);
      show(r);
      setPreview(null);
      setMessage({ text: 'Picture discarded.', tone: 'info' });
    } catch {
      setMessage({ text: "Couldn't discard it. Check your connection and try again.", tone: 'error' });
    }
  }

  if (off || loadFailed) {
    return (
      <section className="imagine imagine--off" aria-labelledby={`${ids}-off`}>
        <h3 id={`${ids}-off`} className="imagine-title">Imagine a picture</h3>
        <p className="muted">{loadFailed ? "Couldn't load Imagine. Check your connection and try again." : "Imagine isn't available right now. Pick a picture from the library or add your photo."}</p>
      </section>
    );
  }

  const chars = charCount(prompt.trim());
  const over = chars > MAX_CHARS;
  const status = busy === 'making' ? 'Making your picture. This takes about half a minute.' : busy === 'saving' ? 'Saving…' : message?.text ?? '';

  return (
    <section className="imagine" aria-labelledby={`${ids}-title`}>
      <form className="imagine-form" onSubmit={(e) => { e.preventDefault(); generate(); }} noValidate>
        <h3 id={`${ids}-title`} className="imagine-title">Imagine a picture</h3>
        <p className="muted imagine-lede">Describe a scene and Interlock paints it for you to play, alone or together.</p>

        <label htmlFor={`${ids}-text`} className="imagine-label">Your scene</label>
        <textarea
          id={`${ids}-text`}
          ref={textRef}
          className="imagine-text"
          rows={4}
          value={prompt}
          placeholder={EXAMPLE}
          maxLength={MAX_CHARS * 2}
          aria-invalid={problem || over ? true : undefined}
          aria-describedby={`${ids}-count ${problem ? `${ids}-problem` : ''} ${ids}-notice`}
          onChange={(e) => { setPrompt(e.target.value); if (problem) setProblem(null); }}
        />
        <div className="imagine-under">
          {problem
            ? <p id={`${ids}-problem`} className="imagine-problem">{PROBLEM_TEXT[problem]}</p>
            : <button type="button" className="imagine-example" onClick={() => setPrompt(EXAMPLE)}>Use the example</button>}
          <p id={`${ids}-count`} className={`imagine-count${over ? ' is-over' : ''}`}>{chars} / {MAX_CHARS}</p>
        </div>

        <fieldset className="imagine-styles">
          <legend className="imagine-label">Style</legend>
          {STYLES.map((s) => (
            <label key={s.id} className="imagine-style">
              <input type="radio" name={`${ids}-style`} value={s.id} checked={style === s.id} onChange={() => setStyle(s.id)} />
              <span className="imagine-style-name">{s.label}</span>
              <span className="imagine-style-hint">{s.hint}</span>
            </label>
          ))}
        </fieldset>

        <div className="imagine-allowance" aria-live="polite">
          {allowance ? (
            <>
              <p className="imagine-left">
                <strong>{remaining} {remaining === 1 ? 'picture' : 'pictures'} left today</strong>
                {remaining < allowance.attempts && <> · more {resetPhrase(allowance.resetAt)}</>}
              </p>
              <p className="muted imagine-cost">
                A picture counts only once you see it. If one can't be shown, it doesn't count and you can try again
                ({triesLeft} of {allowance.requestsLimit} tries left today).
              </p>
              {allowance.paused && <p className="imagine-problem">{say('paused')}</p>}
              {remaining <= 0
                ? <p className="muted">{say('no_attempts')}</p>
                : triesLeft <= 0 && <p className="imagine-problem">{say('request_limit')}</p>}
            </>
          ) : <p className="muted">Checking your pictures for today…</p>}
        </div>

        <p id={`${ids}-notice`} className="imagine-notice">
          <Icon name="sparkle" />
          <span>
            {allowance?.test
              ? 'Local mode: pictures are stand-ins drawn on this device. Nothing is sent anywhere.'
              : 'To keep Interlock family-friendly, your description is checked by OpenAI and painted by Cloudflare, and the picture is checked by OpenAI. Leave out names and personal details. Your description isn\u2019t saved or shown to anyone.'}
          </span>
        </p>

        <Button type="submit" disabled={!!busy || blocked || !prompt.trim()} aria-disabled={!!busy || blocked || undefined}>
          {busy === 'making' ? 'Making your picture…' : preview ? `Make another (${remaining} left)` : 'Generate picture'}
        </Button>
      </form>

      <div className="imagine-result">
        <p className="visually-hidden" role="status" aria-live="polite">{status}</p>
        {message && (
          <div className={`imagine-message is-${message.tone}`}>
            <p>{message.text}</p>
            {message.action === 'imagined' && <Button variant="secondary" onClick={onShowImagined}>Open Imagined</Button>}
            {message.action === 'example' && <Button variant="secondary" onClick={() => { setPrompt(SAFE_EXAMPLE); textRef.current?.focus(); }}>Try an example</Button>}
          </div>
        )}
        {busy === 'making' && (
          <div className="imagine-frame is-making" aria-hidden="true">
            <span className="imagine-brush" />
            <p>Painting…</p>
          </div>
        )}
        {!busy && !preview && !message && (
          <div className="imagine-frame" aria-hidden="true">
            <Icon name="image" />
            <p>Your picture will appear here</p>
          </div>
        )}
        {preview && busy !== 'making' && (
          <div className="imagine-preview">
            <h3 ref={resultRef} tabIndex={-1} className="imagine-title">{saved ? 'Saved' : 'Your picture'}</h3>
            <div className="imagine-art">
              {previewUrl ? <img src={previewUrl} alt={`${preview.title}, made from your description`} /> : <span className="art-loading" />}
              {allowance?.test && <span className="today-pill">Test picture</span>}
            </div>
            {saved && (
              <div className="imagine-actions">
                <Button onClick={() => onPlay(saved, count)}>{afterSave(playLabel)}</Button>
                <Button variant="secondary" onClick={onShowImagined}>Open Imagined</Button>
              </div>
            )}
            {!saved && (
              <>
                <p className="muted imagine-expiry">Only you can see it. It's kept for 24 hours unless you save it.</p>
                <label htmlFor={`${ids}-name`} className="imagine-label">Name</label>
                <input id={`${ids}-name`} className="name-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} />
                <Segmented label="Pieces" options={PIECE_OPTIONS.map((o) => ({ value: o.count, label: String(o.count) }))} value={count} onChange={setCount} disabled={!!busy} />
                <div className="imagine-actions">
                  <Button onClick={() => keep(true)} disabled={!!busy}>{busy === 'saving' ? 'Saving…' : playLabel}</Button>
                  <Button variant="secondary" onClick={() => keep(false)} disabled={!!busy}>Save for later</Button>
                  <button type="button" className="imagine-link" onClick={throwAway} disabled={!!busy}>Discard</button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
