import { useState, type ReactNode } from 'react';
import {
  Avatar, AvatarStack, Button, Card, Chip, IconButton, Label, Logo, Segmented, Switch, ToastRegion, useToast,
} from '../ui/components';
import { Icon } from '../ui/Icon';
import './showcase.css';

/** Spec checklist step 1: every token and base component on one page. */

const COLORS = [
  ['--bg', 'Page background'],
  ['--surface', 'Cards, panels'],
  ['--surface-2', 'Chips, icon buttons, tracks'],
  ['--felt', 'Puzzle table'],
  ['--ink', 'Main text'],
  ['--ink-2', 'Secondary text'],
  ['--accent', 'Primary buttons'],
  ['--me', 'You (rust)'],
  ['--them', 'Partner (teal)'],
] as const;

const TYPE = [
  ['Display', 'var(--fs-display)', 'var(--font-head)', 600, 'Solve a jigsaw together'],
  ['H1', 'var(--fs-h1)', 'var(--font-head)', 600, 'Harbour at dusk'],
  ['H2', 'var(--fs-h2)', 'var(--font-head)', 600, 'Pick a puzzle'],
  ['H3', 'var(--fs-h3)', 'var(--font-head)', 500, 'Playing now'],
  ['Body', 'var(--fs-body)', 'var(--font-body)', 400, 'Make a room, send the link, and you both see every piece move.'],
  ['Small', 'var(--fs-small)', 'var(--font-body)', 400, 'Grey was placed before this session. Colors show who placed what since.'],
] as const;

const COUNTS = [
  { value: 48, label: '48' },
  { value: 120, label: '120' },
  { value: 300, label: '300' },
  { value: 500, label: '500' },
] as const;

const FILTERS = ['All', 'Quick, 48 pieces', 'Your photos'];

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="sc-section" aria-labelledby={`sc-${title}`}>
      <Label as="h2" id={`sc-${title}`}>{title}</Label>
      {children}
    </section>
  );
}

export function Showcase() {
  const [filter, setFilter] = useState('All');
  const [count, setCount] = useState<number>(120);
  const [rotate, setRotate] = useState(false);
  const [edges, setEdges] = useState(true);
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  const copy = () => {
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="il-root sc-page">
      <header className="sc-header">
        <Logo />
        <p className="sc-intro">Design tokens and base components, from the Paper Table spec.</p>
      </header>

      <Section title="Color">
        <ul className="sc-swatches">
          {COLORS.map(([token, use]) => (
            <li key={token}>
              <span className="sc-swatch" style={{ background: `var(${token})` }} />
              <code>{token}</code>
              <span className="sc-muted">{use}</span>
            </li>
          ))}
        </ul>
      </Section>

      <Section title="Type">
        <div className="sc-type">
          {TYPE.map(([name, size, family, weight, sample]) => (
            <div key={name} className="sc-type-row">
              <span className="sc-muted sc-type-name">{name}</span>
              <span style={{ fontSize: size, fontFamily: family, fontWeight: weight, lineHeight: 'var(--lh-tight)' }}>
                {sample}
              </span>
            </div>
          ))}
          <div className="sc-type-row">
            <span className="sc-muted sc-type-name">Label</span>
            <Label>Two players · real time · no download</Label>
          </div>
        </div>
      </Section>

      <Section title="Buttons">
        <div className="sc-row">
          <Button size="hero">Create a room</Button>
          <Button>Jump back in</Button>
          <Button variant="secondary">Join</Button>
          <Button variant="secondary" onClick={copy}>
            <Icon name={copied ? 'check' : 'link'} />
            {copied ? 'Copied' : 'Copy link'}
          </Button>
          <Button disabled>Start puzzle</Button>
        </div>
        <div className="sc-row">
          <IconButton icon="back" label="Back" />
          <IconButton icon="settings" label="Settings" />
          <IconButton icon="heart" label="Send a heart" tone="me" />
          <IconButton icon="sparkle" label="Send a sparkle" tone="me" />
          <IconButton icon="smile" label="Send a smile" tone="me" />
        </div>
      </Section>

      <Section title="Chips">
        <div className="sc-row" role="group" aria-label="Filter puzzles">
          {FILTERS.map((f) => (
            <Chip key={f} selected={filter === f} onClick={() => setFilter(f)}>{f}</Chip>
          ))}
        </div>
      </Section>

      <Section title="Segmented control and switches">
        <Card className="sc-settings">
          <Label>Pieces</Label>
          <Segmented label="Number of pieces" options={COUNTS} value={count} onChange={setCount} />
          <div className="sc-switch-row">
            <div>
              <p className="sc-row-title" id="sw-rotate">Rotate pieces</p>
            </div>
            <Switch checked={rotate} onChange={setRotate} labelledBy="sw-rotate" />
          </div>
          <div className="sc-switch-row">
            <div>
              <p className="sc-row-title" id="sw-edges">Sort edges first</p>
            </div>
            <Switch checked={edges} onChange={setEdges} labelledBy="sw-edges" />
          </div>
          <div className="sc-switch-row">
            <div>
              <p className="sc-row-title" id="sw-sound">Sound</p>
              <p className="sc-row-sub" id="sw-sound-sub">Soft clicks when pieces snap</p>
            </div>
            <Switch checked onChange={() => {}} labelledBy="sw-sound" describedBy="sw-sound-sub" />
          </div>
        </Card>
      </Section>

      <Section title="Cards">
        <div className="sc-cards">
          <Card className="sc-card-pad">
            <Label>Room code</Label>
            <p className="sc-code">
              <span aria-hidden="true">KQ7 4HM</span>
              <span className="visually-hidden">K Q 7 4 H M</span>
            </p>
            <p className="sc-muted">Send interlock.app/r/KQ74HM</p>
          </Card>
          <Card className="sc-puzzle-card" onClick={() => toast.show('Opens the puzzle in step 2')}>
            <div className="sc-art" aria-hidden="true" />
            <div className="sc-card-pad">
              <p className="sc-card-title">Harbour at dusk</p>
              <p className="sc-muted">Watercolor · 48 to 500 pieces</p>
            </div>
          </Card>
        </div>
      </Section>

      <Section title="Avatars">
        <div className="sc-row">
          <Avatar name="You" player="me" />
          <Avatar name="Sam" player="them" />
          <Avatar name="Sam" player="them" size={44} />
          <AvatarStack players={[{ name: 'You', player: 'me' }, { name: 'Sam', player: 'them' }]} />
        </div>
      </Section>

      <Section title="Table and toast">
        <div className="sc-table felt">
          <ToastRegion message={toast.message} />
          <div className="sc-board" />
          <Button variant="secondary" className="sc-table-btn" onClick={() => toast.show('Sam is holding that piece')}>
            Show a toast
          </Button>
        </div>
        <p className="sc-muted sc-note">
          Tab through this page to see the focus ring: 3px in your color, offset 2px.
        </p>
      </Section>
    </div>
  );
}
