import { Elysia } from "elysia";
import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";

export interface CEEPrivateMatchSeriesPreflight {
  readonly catalogVersion: string;
  readonly status: "complete" | "incomplete" | "unknown";
  readonly counts: Readonly<{
    total: number;
    known: number;
    conflict: number;
    cameoOnly: number;
    unresolved: number;
    unreviewed: number;
  }>;
}

interface RuntimeCoverage {
  readSeriesPreflight(
    headers: Headers
  ): CEEPrivateMatchSeriesPreflight | null | Promise<CEEPrivateMatchSeriesPreflight | null>;
}

const noStore = { "cache-control": "private, no-store" };
const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers: noStore });
const unavailable = () =>
  Response.json({ error: "coverage_unavailable" }, { status: 503, headers: noStore });

function coverageReply(value: CEEPrivateMatchSeriesPreflight | null) {
  if (!value) return notFound();
  const { catalogVersion, status, counts } = value;
  if (
    typeof catalogVersion !== "string" ||
    !/^[\w.:-]{1,128}$/u.test(catalogVersion) ||
    (status !== "complete" && status !== "incomplete" && status !== "unknown") ||
    !counts
  )
    return unavailable();
  const { total, known, conflict, cameoOnly, unresolved, unreviewed } = counts;
  if (
    ![total, known, conflict, cameoOnly, unresolved, unreviewed].every(
      (n) => Number.isSafeInteger(n) && n >= 0
    ) ||
    known + conflict + cameoOnly + unresolved + unreviewed !== total
  )
    return unavailable();
  const safeStatus =
    status === "unknown"
      ? "unknown"
      : status === "complete"
        ? total === 0
          ? "unknown"
          : conflict || cameoOnly || unresolved || unreviewed
            ? "incomplete"
            : "complete"
        : "incomplete";
  return Response.json(
    {
      catalogVersion,
      status: safeStatus,
      counts: { total, known, conflict, cameoOnly, unresolved, unreviewed },
    },
    { headers: noStore }
  );
}

/** Fixed-scope catalogue health, not a character lookup or public data endpoint. */
export function ceePrivateMatchSeriesPreflightRoutes(
  access: Pick<CEEPrivateMatchAccess, "withAccess">,
  findRuntime: (matchId: string) => RuntimeCoverage | null | undefined,
  trustedOrigin: string
) {
  const origin = new URL(trustedOrigin);
  if (origin.origin !== trustedOrigin || !["http:", "https:"].includes(origin.protocol))
    throw new TypeError("Expected a configured browser origin");
  return new Elysia({ name: "cee-private-match-series-preflight" }).get(
    "/api/cee/private-matches/:matchId/series-preflight",
    async ({ request, params }) => {
      const source = request.headers.get("origin");
      // Scope is provisioned on the match, never supplied as a URL parameter or request data.
      if ((source !== null && source !== trustedOrigin) || new URL(request.url).search)
        return notFound();
      try {
        const result = await access.withAccess(
          request.headers,
          params.matchId,
          "manage",
          async () => {
            try {
              return coverageReply(
                (await findRuntime(params.matchId)?.readSeriesPreflight(request.headers)) ?? null
              );
            } catch {
              return unavailable();
            }
          }
        );
        return result.ok ? result.value : notFound();
      } catch {
        return notFound();
      }
    }
  );
}
