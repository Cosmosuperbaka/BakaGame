import { Elysia } from "elysia";
import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";

import {
  replyToAdjudication,
  type CEEPrivateMatchAdjudicationRuntime,
} from "./CEEPrivateMatchAdjudication";

const noStore = { "cache-control": "private, no-store" };
const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers: noStore });

async function readRevision(request: Request): Promise<number | null> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > 256) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
    const body: unknown = JSON.parse(text + decoder.decode());
    if (
      !body ||
      typeof body !== "object" ||
      Object.keys(body).length !== 1 ||
      !Object.hasOwn(body, "expectedRevision") ||
      !("expectedRevision" in body)
    )
      return null;
    const { expectedRevision } = body;
    return typeof expectedRevision === "number" &&
      Number.isSafeInteger(expectedRevision) &&
      expectedRevision > 0
      ? expectedRevision
      : null;
  } finally {
    reader.releaseLock();
  }
}

/** Opt-in browser organizer action. The sidecar rechecks authorization and current global seal. */
export function ceePrivateMatchBroadcastReleaseRoutes(
  access: Pick<CEEPrivateMatchAccess, "withAccess">,
  release: (
    headers: Headers,
    matchId: string,
    expectedRevision: number
  ) => boolean | Promise<boolean>,
  trustedOrigin: string,
  findDurableRuntime?: (
    matchId: string
  ) => Pick<CEEPrivateMatchAdjudicationRuntime, "publishAnswer"> | undefined
) {
  const origin = new URL(trustedOrigin);
  if (origin.origin !== trustedOrigin || !["http:", "https:"].includes(origin.protocol))
    throw new TypeError("Expected a configured browser origin");
  return new Elysia({ name: "cee-private-match-broadcast-release" }).post(
    "/api/cee/private-matches/:matchId/broadcast-release",
    async ({ request, params }) => {
      try {
        if (request.headers.get("origin") !== trustedOrigin) return notFound();
        const result = await access.withAccess(
          request.headers,
          params.matchId,
          "manage",
          async () => {
            const durable = findDurableRuntime?.(params.matchId);
            if (durable) {
              return replyToAdjudication(request, "answer-publish", (body) =>
                durable.publishAnswer(request.headers, body)
              );
            }
            const revision = await readRevision(request);
            return revision !== null && (await release(request.headers, params.matchId, revision))
              ? new Response(null, { status: 204, headers: noStore })
              : notFound();
          }
        );
        return result.ok ? result.value : notFound();
      } catch {
        return notFound();
      }
    },
    { parse: "none" }
  );
}
