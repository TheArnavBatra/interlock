import { useEffect, useId, useRef, useState } from 'react';
import { IconButton, Label, Segmented, Switch } from './components';
import { useSettings, type Settings } from '../settings';
import { getName, setName } from '../net/identity';
import { signOut, useAccount } from '../net/account';
import { isLocalMode } from '../net/mode';
import { Link, useLocation } from 'react-router-dom';
import './settings.css';

/** Settings (spec §3.5): modal on desktop, bottom sheet on phone (same <dialog>, styled by width). */
export function SettingsDialog({ open, onClose, partnerName }: { open: boolean; onClose: () => void; partnerName?: string | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [s, update] = useSettings();

  useEffect(() => {
    const d = ref.current!;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className="settings"
      aria-labelledby="settings-title"
      onClose={onClose}
      onClick={(e) => { if (e.target === ref.current) onClose(); }}
    >
      <div className="settings-inner">
        <div className="settings-head">
          <h2 id="settings-title" className="settings-title">Settings</h2>
          <IconButton icon="close" label="Close settings" onClick={onClose} />
        </div>

        <Group title="You">
          <NameRow />
          {!isLocalMode && <AccountRow />}
        </Group>

        <Group title="Feel">
          <Row k="sound" title="Sound" sub="Soft clicks when pieces snap" s={s} update={update} />
          <Row k="haptics" title="Haptics" sub="A small tap on phones that support it" s={s} update={update} />
          <Row k="reduceMotion" title="Reduce motion" sub="Pieces move without bounce" s={s} update={update} />
        </Group>

        <Group title="Snap strength">
          <div className="settings-snap">
            <Segmented
              label="Snap strength"
              options={[
                { value: 'gentle', label: 'Gentle' },
                { value: 'normal', label: 'Normal' },
                { value: 'strong', label: 'Strong' },
              ]}
              value={s.snap}
              onChange={(snap) => update({ snap })}
            />
            <p className="settings-sub">How close a piece must be before it pulls into place.</p>
          </div>
        </Group>

        <Group title="Together">
          <Row k="partnerCursor" title={partnerName ? `Show ${partnerName}'s cursor` : "Show your partner's cursor"} s={s} update={update} />
          <Row k="pings" title="Pings and reactions" s={s} update={update} />
        </Group>

        <Group title="Help">
          <Row k="boldEdges" title="Bold piece edges" s={s} update={update} />
        </Group>
      </div>
    </dialog>
  );
}

/** The name your partner sees; saved when you leave the field. */
function NameRow() {
  const id = useId();
  const [value, setValue] = useState(getName);
  const save = () => { if (value.trim()) setName(value); else setValue(getName()); };
  return (
    <div className="settings-row">
      <label className="settings-row-title" htmlFor={id}>Name</label>
      <input
        id={id}
        className="settings-name"
        value={value}
        maxLength={24}
        autoComplete="nickname"
        placeholder="Your name"
        onChange={(e) => setValue(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
      />
    </div>
  );
}

function AccountRow() {
  const { ready, account } = useAccount();
  const { pathname } = useLocation();
  if (!ready) return null;
  return (
    <div className="settings-row">
      <div>
        <p className="settings-row-title">{account ? 'Signed in' : 'Playing as a guest'}</p>
        <p className="settings-sub">{account ? account.email ?? account.name : 'Sign in to keep your puzzles on every device'}</p>
      </div>
      {account ? (
        <button type="button" className="settings-link" onClick={() => signOut()}>Sign out</button>
      ) : (
        <Link to={`/sign-in?next=${encodeURIComponent(pathname)}`} className="settings-link">Sign in</Link>
      )}
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  const id = useId();
  return (
    <section className="settings-group" aria-labelledby={id}>
      <Label as="h3" id={id}>{title}</Label>
      {children}
    </section>
  );
}

type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

function Row({ k, title, sub, s, update }: {
  k: BoolKey;
  title: string;
  sub?: string;
  s: Settings;
  update: (p: Partial<Settings>) => void;
}) {
  const id = useId();
  return (
    <div className="settings-row">
      <div>
        <p className="settings-row-title" id={`${id}-t`}>{title}</p>
        {sub && <p className="settings-sub" id={`${id}-s`}>{sub}</p>}
      </div>
      <Switch
        checked={s[k]}
        onChange={(v) => update({ [k]: v } as Partial<Settings>)}
        labelledBy={`${id}-t`}
        describedBy={sub ? `${id}-s` : undefined}
      />
    </div>
  );
}
