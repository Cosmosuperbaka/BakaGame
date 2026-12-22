import { Elysia } from "elysia";

export interface CEEPrivateMatchDrain {
  tryAcquire(): (() => void) | null;
}

const noop = () => {};
export const takeCEEPrivateMatchLease = (drain?: CEEPrivateMatchDrain) =>
  drain ? drain.tryAcquire() : noop;

/** Route-scoped to explicitly mounted private CEE HTTP paths, never ordinary or ranked CEE. */
export function ceePrivateMatchDrainHTTP(drain?: CEEPrivateMatchDrain) {
  const leases = new WeakMap<Request, () => void>();
  return new Elysia({ name: "cee-private-match-http-drain" })
    .onRequest(({ request }) => {
      if (!drain) return;
      const pathname = new URL(request.url).pathname;
      const organizer = /^\/api\/cee\/(?:organizer-matches|tournament-events)(?:\/|$)/u.test(
        pathname
      );
      const game = /^\/api\/cee\/private-matches(?:\/|$)/u.test(pathname);
      // Dedicated socket hooks own the upgrade lease in their respective branches.
      if (!organizer && (!game || /\/(?:capture-)?socket$/u.test(pathname))) return;
      const release = drain.tryAcquire();
      if (!release)
        return Response.json(
          { error: "not_found" },
          {
            status: 404,
            headers: { "cache-control": "private, no-store" },
          }
        );
      leases.set(request, release);
    })
    .onAfterResponse({ as: "global" }, ({ request }) => {
      const release = leases.get(request);
      leases.delete(request);
      release?.();
    });
}
