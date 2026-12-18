import { useEffect, useId, useState } from 'react';
import { Avatar, Button, Card, Label } from '../ui/components';
import { TopNav } from '../ui/TopNav';
import { getName, setName, useName } from '../net/identity';
import { signOut, useAccount } from '../net/account';
import './profile.css';

/** Your profile: the name your partner sees, the account you're signed in with, and Sign out. */
export function Profile() {
  const name = useName();
  const { account } = useAccount();
  const nameId = useId();
  const [value, setValue] = useState(getName);
  const [saved, setSaved] = useState(false);
  useEffect(() => { setValue(name); }, [name]);

  const save = () => {
    const v = value.trim();
    if (!v) { setValue(getName()); return; }
    if (v === getName()) return;
    setName(v);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1800);
  };

  return (
    <div className="il-root page">
      <TopNav />
      <main className="profile">
        <Card className="profile-card">
          <div className="profile-head">
            <Avatar name={name || 'You'} player="me" size={64} />
            <h1 className="profile-title">{name || 'Your profile'}</h1>
          </div>

          <div className="profile-field">
            <label htmlFor={nameId}><Label as="span">Name</Label></label>
            <input
              id={nameId}
              className="profile-input"
              value={value}
              maxLength={24}
              autoComplete="nickname"
              placeholder="Your name"
              onChange={(e) => setValue(e.target.value)}
              onBlur={save}
              onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
              aria-describedby={`${nameId}-hint`}
            />
            <p className="profile-hint" id={`${nameId}-hint`} aria-live="polite">
              {saved ? 'Saved' : 'Your partner sees this next to your pieces and cursor.'}
            </p>
          </div>

          <div className="profile-field">
            <Label as="p">Signed in with</Label>
            <p className="profile-value">{account?.email ?? 'Google'}</p>
          </div>

          <Button variant="secondary" className="profile-out" onClick={() => signOut()}>Sign out</Button>
        </Card>
      </main>
    </div>
  );
}
