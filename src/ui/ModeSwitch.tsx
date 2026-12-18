import { Segmented } from './components';
import { useSettings } from '../settings';

/** Solo or Duo for the next new puzzle; the choice is remembered on this device. */
export function ModeSwitch() {
  const [settings, update] = useSettings();
  return (
    <div className="mode-switch">
      <Segmented
        label="How you'll play"
        options={[{ value: 'duo', label: 'With someone' }, { value: 'solo', label: 'On your own' }]}
        value={settings.playMode}
        onChange={(playMode) => update({ playMode })}
      />
      <p className="muted mode-hint">
        {settings.playMode === 'solo'
          ? 'A private puzzle just for you. Nobody else can join it.'
          : 'You get a link to send. Start alone and invite someone later if you like.'}
      </p>
    </div>
  );
}

/** What a library card's button says for the current mode. */
export const startLabel = (mode: 'duo' | 'solo') => (title: string) => (mode === 'solo' ? `Play ${title} on your own` : `Start a room with ${title}`);
