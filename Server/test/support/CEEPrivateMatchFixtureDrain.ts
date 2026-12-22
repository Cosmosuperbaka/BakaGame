/**
 * A process-local admission barrier for isolated loopback fixtures. A lease covers
 * accepted work through its response handoff; it does not promise client receipt.
 * There is deliberately no reopen, timer, or public drain command.
 */
export function createCEEPrivateMatchFixtureDrain() {
  let accepting = true;
  let active = 0;
  let finish: (() => void) | undefined;
  let drained: Promise<void> | undefined;
  return {
    isAccepting: () => accepting,
    tryAcquire(): (() => void) | null {
      if (!accepting) return null;
      active++;
      let released = false;
      return () => {
        if (released) return;
        released = true;
        active--;
        if (active === 0) finish?.();
      };
    },
    drain(): Promise<void> {
      if (drained) return drained;
      accepting = false;
      drained =
        active === 0
          ? Promise.resolve()
          : new Promise<void>((resolve) => {
              finish = resolve;
            });
      return drained;
    },
  };
}
