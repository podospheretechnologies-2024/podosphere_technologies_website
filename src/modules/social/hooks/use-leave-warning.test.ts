import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LEAVE_QUESTION, mayLeave, maySwitchClient, warnOnLeave } from './use-leave-warning';

type Listener = (event: unknown) => void;
const listeners = new Map<string, Listener>();
const target = {
  addEventListener: (name: string, listener: Listener) => listeners.set(name, listener),
  removeEventListener: (name: string) => listeners.delete(name),
};
const confirm = vi.fn();

const click = (link: { target?: string } | null, keys = {}) => {
  const event = {
    target: { closest: () => link && { getAttribute: () => link.target ?? null } },
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    ...keys,
  };
  listeners.get('click')?.(event);
  return event;
};

describe('leaving with unsaved text', () => {
  beforeEach(() => {
    vi.stubGlobal('window', { ...target, confirm });
    vi.stubGlobal('document', target);
    confirm.mockReset().mockReturnValue(false);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks nothing when nothing would be lost', () => {
    expect(mayLeave()).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
  });

  it('asks once for several forms, and listens until the last one is done', () => {
    const first = warnOnLeave({ question: LEAVE_QUESTION, outlivesClient: false });
    const second = warnOnLeave({ question: 'Stop the upload?', outlivesClient: false });
    confirm.mockReturnValue(false);
    const stopped = click({});
    expect(confirm.mock.calls).toEqual([[LEAVE_QUESTION]]);
    expect(stopped.preventDefault).toHaveBeenCalledOnce();
    expect(stopped.stopPropagation).toHaveBeenCalledOnce();

    first();
    first();
    expect(listeners.size).toBe(2);
    confirm.mockReturnValue(true);
    expect(click({}).preventDefault).not.toHaveBeenCalled();
    expect(confirm).toHaveBeenLastCalledWith('Stop the upload?');

    second();
    expect(listeners.size).toBe(0);
    expect(mayLeave()).toBe(true);
  });

  it('does not ask on a switch of the client for a form that stays open', () => {
    const page = warnOnLeave({ question: LEAVE_QUESTION, outlivesClient: true });
    expect(maySwitchClient()).toBe(true);
    const note = warnOnLeave({ question: 'Lose the note?', outlivesClient: false });
    expect(maySwitchClient()).toBe(false);
    expect(confirm.mock.calls).toEqual([['Lose the note?']]);
    page();
    note();
  });

  it('leaves buttons and links that open elsewhere alone', () => {
    const done = warnOnLeave({ question: LEAVE_QUESTION, outlivesClient: false });
    click(null);
    click({ target: '_blank' });
    click({}, { ctrlKey: true });
    expect(confirm).not.toHaveBeenCalled();
    done();
  });
});
