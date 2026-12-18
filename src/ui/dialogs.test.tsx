// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NameSheet } from './NameSheet';
import { ConfirmDialog, removeCopy } from './ConfirmDialog';
import { PhotoNameSheet } from './PhotoNameSheet';
import { getName, setName } from '../net/identity';

describe('name sheet', () => {
  it('needs a name, and says so in the partner\'s words', async () => {
    const onDone = vi.fn();
    render(<NameSheet open partnerName="Sam" onDone={onDone} />);
    expect(screen.getByRole('heading')).toHaveTextContent('What should Sam call you?');
    await userEvent.type(screen.getByLabelText('Your name'), '   ');
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByRole('alert')).toHaveTextContent("Type a name so Sam knows it's you.");
    expect(onDone).not.toHaveBeenCalled();
  });

  it('saves the trimmed name, at most 24 characters', async () => {
    const onDone = vi.fn();
    render(<NameSheet open onDone={onDone} />);
    const input = screen.getByLabelText('Your name');
    expect(input).toHaveAttribute('maxLength', '24');
    await userEvent.type(input, '  Tess  ');
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(onDone).toHaveBeenCalledWith('Tess');
    expect(getName()).toBe('Tess');
  });

  it('cuts a name pasted past 24 characters', () => {
    setName('x'.repeat(40));
    expect(getName()).toHaveLength(24);
  });

  it('starts from the saved name', () => {
    setName('Nia');
    render(<NameSheet open onDone={() => {}} />);
    expect(screen.getByLabelText('Your name')).toHaveValue('Nia');
  });

  it('can be dismissed only when the screen allows it', async () => {
    const onCancel = vi.fn();
    const { rerender } = render(<NameSheet open onDone={() => {}} />);
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
    rerender(<NameSheet open onDone={() => {}} onCancel={onCancel} />);
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('clears the error once the player types', async () => {
    render(<NameSheet open onDone={() => {}} />);
    await userEvent.click(screen.getByRole('button', { name: 'Save name' }));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Your name'), 'T');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('confirm dialog', () => {
  const props = { open: true, title: 'Delete this puzzle?', body: 'It will be gone.', confirm: 'Delete puzzle' };

  it('asks, then confirms or cancels', async () => {
    const onConfirm = vi.fn(), onCancel = vi.fn();
    render(<ConfirmDialog {...props} onConfirm={onConfirm} onCancel={onCancel} />);
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('Delete this puzzle?');
    expect(dialog).toHaveAccessibleDescription('It will be gone.');
    await userEvent.click(screen.getByRole('button', { name: 'Delete puzzle' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('puts the focus on Cancel, the safe choice', () => {
    render(<ConfirmDialog {...props} onConfirm={() => {}} onCancel={() => {}} />);
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus();
  });

  it("can't be cancelled or pressed twice while it's working", () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog {...props} busy busyText="Deleting…" onConfirm={() => {}} onCancel={onCancel} />);
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('closes with Escape', () => {
    const onCancel = vi.fn();
    render(<ConfirmDialog {...props} onConfirm={() => {}} onCancel={onCancel} />);
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(onCancel).toHaveBeenCalled();
  });

  it('words removing a partner plainly', () => {
    expect(removeCopy('Sam')).toEqual({
      title: 'Remove Sam from this puzzle?',
      body: "Sam won't see this puzzle any more. Anyone with the room code, Sam too, can join again.",
      confirm: 'Remove Sam',
    });
  });
});

describe('photo name sheet', () => {
  const file = new File([new Uint8Array([1, 2, 3])], 'beach.jpg', { type: 'image/jpeg' });
  const sheet = (over: Partial<Parameters<typeof PhotoNameSheet>[0]> = {}) => {
    const p = { file, busy: false, error: null, isTaken: () => false, onSubmit: vi.fn(), onCancel: vi.fn(), ...over };
    render(<PhotoNameSheet {...p} />);
    return p;
  };
  const input = () => screen.getByLabelText('Puzzle name');

  it('needs a name', async () => {
    const p = sheet();
    await userEvent.click(screen.getByRole('button', { name: 'Start puzzle' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Give your photo a name.');
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it("won't reuse one of your photo names", async () => {
    const p = sheet({ isTaken: (n) => n.toLowerCase() === 'beach day' });
    await userEvent.type(input(), ' Beach Day ');
    await userEvent.click(screen.getByRole('button', { name: 'Start puzzle' }));
    expect(screen.getByRole('alert')).toHaveTextContent('You already have a photo called “Beach Day”. Try another name.');
    expect(p.onSubmit).not.toHaveBeenCalled();
  });

  it('starts the puzzle with the trimmed name and the whole photo by default', async () => {
    const p = sheet();
    await userEvent.type(input(), '  Goa  ');
    await userEvent.click(screen.getByRole('button', { name: 'Start puzzle' }));
    expect(p.onSubmit).toHaveBeenCalledWith('Goa', { x: 0, y: 0, w: 1, h: 1 });
  });

  it('allows names up to 40 characters', () => {
    sheet();
    expect(input()).toHaveAttribute('maxLength', '40');
  });

  it('shows the server saying the name is taken, or the upload failing', () => {
    sheet({ error: 'taken' });
    expect(screen.getByRole('alert')).toHaveTextContent('You already have a photo called');
    render(<PhotoNameSheet file={file} busy={false} error="failed" isTaken={() => false} onSubmit={() => {}} onCancel={() => {}} />);
    expect(screen.getAllByRole('alert')[1]).toHaveTextContent("Couldn't upload that photo. Check your connection, or try a smaller one.");
  });

  it('locks while uploading', () => {
    const p = sheet({ busy: true });
    expect(screen.getByRole('button', { name: 'Uploading…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(input()).toBeDisabled();
    fireEvent(screen.getByRole('dialog'), new Event('cancel', { cancelable: true }));
    expect(p.onCancel).not.toHaveBeenCalled();
  });
});
