import type { KeyboardEvent, SyntheticEvent } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { closeHandlers } from './modal';

type DialogEvent = SyntheticEvent<HTMLDialogElement>;

function setup(mayClose?: () => boolean, open = true) {
  const onClose = vi.fn();
  const dialog = { showModal: vi.fn() };
  const inside = { closest: () => dialog };
  const handlers = closeHandlers({ open, onClose, mayClose });
  const on = (target: object) => ({ target, currentTarget: dialog }) as unknown as DialogEvent;
  const escape = (target: object = inside) => ({
    key: 'Escape',
    target,
    currentTarget: dialog,
    defaultPrevented: false,
    preventDefault: vi.fn(),
  });
  return { onClose, dialog, inside, handlers, on, escape };
}

describe('closeHandlers', () => {
  it('stays open on ✕, Escape and a click outside when the answer is no', () => {
    const { onClose, dialog, handlers, on, escape } = setup(() => false);
    const key = escape();
    handlers.close();
    handlers.onClick(on(dialog));
    handlers.onKeyDown(key as unknown as KeyboardEvent<HTMLDialogElement>);
    expect(key.preventDefault).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('opens again when the browser closed it and the answer is no', () => {
    const { onClose, dialog, handlers, on } = setup(() => false);
    handlers.onClose(on(dialog));
    expect(dialog.showModal).toHaveBeenCalledOnce();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('asks once, and not again when the dialog then closes', () => {
    const yes = vi.fn(() => true);
    const { onClose, dialog, handlers, on } = setup(yes);
    handlers.onClick(on(dialog));
    expect(onClose).toHaveBeenCalledOnce();
    const closed = setup(yes, false);
    closed.handlers.onClose(closed.on(closed.dialog));
    expect(yes).toHaveBeenCalledOnce();
  });

  it('leaves Escape in a dialog on top of it alone', () => {
    const ask = vi.fn(() => false);
    const { handlers, escape } = setup(ask);
    handlers.onKeyDown(escape({ closest: () => ({}) }) as never);
    expect(ask).not.toHaveBeenCalled();
  });

  it('closes every other dialog without a question', () => {
    const { onClose, dialog, inside, handlers, on, escape } = setup();
    const key = escape();
    handlers.onKeyDown(key as never);
    expect(key.preventDefault).not.toHaveBeenCalled();
    handlers.onClick(on(inside));
    expect(onClose).not.toHaveBeenCalled();
    handlers.onClick(on(dialog));
    handlers.onClose(on(dialog));
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
