/**
 * Runs `run` while no other window of the app is inside the same `name`,
 * waiting its turn. A shell without Web Locks has only this window to order.
 */
export function inTurn<T>(name: string, run: () => Promise<T>): Promise<T> {
  const locks = webLocks();
  return locks === undefined
    ? inWindowTurn(name, run)
    : locks.request(name, run);
}

/** {@link inTurn} without the wait: `null` while the name is taken. */
export function unlessTaken<T>(
  name: string,
  run: () => Promise<T>,
): Promise<T | null> {
  const locks = webLocks();
  if (locks === undefined) {
    return windowTurns.has(name)
      ? Promise.resolve(null)
      : inWindowTurn(name, run);
  }
  return locks.request(name, { ifAvailable: true }, (lock) =>
    lock === null ? Promise.resolve(null) : run(),
  );
}

/** The last turn taken under each name, while one is running. */
const windowTurns = new Map<string, Promise<unknown>>();

function inWindowTurn<T>(name: string, run: () => Promise<T>): Promise<T> {
  const turn = (windowTurns.get(name) ?? Promise.resolve()).then(run, run);
  windowTurns.set(name, turn);
  const release = () => {
    if (windowTurns.get(name) === turn) windowTurns.delete(name);
  };
  void turn.then(release, release);
  return turn;
}

function webLocks(): LockManager | undefined {
  const navigatorWithLocks: { readonly locks?: LockManager } = navigator;
  return navigatorWithLocks.locks;
}
