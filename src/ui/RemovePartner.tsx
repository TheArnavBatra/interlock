import { useState } from 'react';
import { ConfirmDialog, removeCopy } from './ConfirmDialog';
import './remove-partner.css';

/** Host only: a quiet "Remove" button that asks first. Used in the Lobby, on the board and in My puzzles. */
export function RemovePartner({ partnerName, onRemove, label = 'Remove' }: {
  partnerName: string;
  onRemove: () => Promise<void>;
  label?: string;
}) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const copy = removeCopy(partnerName);

  const confirm = async () => {
    setBusy(true);
    setFailed(false);
    try {
      await onRemove();
      setAsking(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className="remove-partner"
        onClick={() => setAsking(true)}
        aria-label={`Remove ${partnerName} from this puzzle`}
      >
        {label}
      </button>
      {failed && <span className="remove-failed" role="alert">Couldn't remove {partnerName}. Try again.</span>}
      <ConfirmDialog
        open={asking}
        title={copy.title}
        body={copy.body}
        confirm={copy.confirm}
        busy={busy}
        onConfirm={confirm}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}
