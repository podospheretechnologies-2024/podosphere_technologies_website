/** The last work per client that is running or waiting. */
const last = new Map<string, Promise<unknown>>();

/**
 * One after another per client. The weekly plan and "Draft the month" both look which days are
 * free, ask the AI and then add posts; side by side they would fill the same week twice. In memory,
 * because there is one worker process.
 */
export function inTurn<Result>(customerId: string, work: () => Promise<Result>): Promise<Result> {
  const turn = (last.get(customerId) ?? Promise.resolve()).then(work, work);
  last.set(customerId, turn);
  const forget = () => {
    if (last.get(customerId) === turn) last.delete(customerId);
  };
  turn.then(forget, forget);
  return turn;
}
