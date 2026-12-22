import { Elysia } from "elysia";

import type { CEEPrivateMatchRoom } from "../../application/CEEPrivateMatchRoom";

const noStore = { "cache-control": "private, no-store" };
const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers: noStore });

/** Explicitly mount only with a private match service; not part of the public CEE directory. */
export function ceePrivateMatchRoutes(room: Pick<CEEPrivateMatchRoom, "enter">) {
  return new Elysia({ name: "cee-private-match" }).get(
    "/api/cee/private-matches/:matchId",
    async ({ request, params }) => {
      try {
        const entry = await room.enter(request.headers, params.matchId);
        return entry ? Response.json(entry, { headers: noStore }) : notFound();
      } catch {
        return notFound();
      }
    }
  );
}
