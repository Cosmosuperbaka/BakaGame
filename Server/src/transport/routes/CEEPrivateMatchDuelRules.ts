import { Elysia } from "elysia";

import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";
import type { CEEDuelRules } from "../../domain/CEEMatchDuel";

type DuelRulesInput = Omit<CEEDuelRules, "resetBPOnOvertime"> & {
  readonly resetBPOnOvertime?: boolean;
};

interface RulesView {
  readonly rules: CEEDuelRules;
  readonly editable: boolean;
  readonly revision: number;
}

interface RuntimeRules {
  readDuelRules(headers: Headers): Promise<RulesView | null>;
  updateDuelRules(
    headers: Headers,
    rules: DuelRulesInput,
    expectedRevision: number
  ): Promise<RulesView | null>;
}

const path = "/api/cee/private-matches/:matchId/duel-rules";
const headers = { "cache-control": "private, no-store" };
const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers });

function fields(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    Object.keys(value).length !== keys.length ||
    !keys.every((key) => Object.hasOwn(value, key))
  )
    return null;
  return value as Record<string, unknown>;
}

function integer(value: unknown, min: number): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min;
}

function decodeRules(raw: unknown): DuelRulesInput | null {
  const required = ["seriesPoints", "exactPoints", "matchPoint", "overtime"] as const;
  const data = fields(raw, required) ?? fields(raw, [...required, "resetBPOnOvertime"]);
  if (
    !data ||
    !integer(data.seriesPoints, 0) ||
    !integer(data.exactPoints, 1) ||
    !integer(data.matchPoint, 1) ||
    (Object.hasOwn(data, "resetBPOnOvertime") && typeof data.resetBPOnOvertime !== "boolean")
  )
    return null;
  const { seriesPoints, exactPoints, matchPoint, overtime, resetBPOnOvertime } = data;
  const config = {
    seriesPoints,
    exactPoints,
    matchPoint,
    ...(typeof resetBPOnOvertime === "boolean" ? { resetBPOnOvertime } : {}),
  };
  const cs = fields(overtime, ["mode"]);
  if (cs?.mode === "cs") return { ...config, overtime: { mode: "cs" } };
  const race = fields(overtime, ["mode", "target"]);
  if (race?.mode !== "race" || !integer(race.target, 1)) return null;
  return { ...config, overtime: { mode: "race", target: race.target } };
}
async function decodeRequest(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 512) {
        void reader.cancel().catch(() => {});
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
    const payload = fields(JSON.parse(body + decoder.decode()), ["expectedRevision", "rules"]);
    if (!payload || !integer(payload.expectedRevision, 0)) return null;
    const rules = decodeRules(payload.rules);
    return rules ? { rules, expectedRevision: payload.expectedRevision } : null;
  } finally {
    reader.releaseLock();
  }
}

function reply(view: RulesView | null) {
  if (!view || !integer(view.revision, 0) || typeof view.editable !== "boolean") return notFound();
  const rules = decodeRules(view.rules);
  return rules
    ? Response.json(
        {
          rules: { ...rules, resetBPOnOvertime: rules.resetBPOnOvertime ?? true },
          editable: view.editable,
          revision: view.revision,
        },
        { headers }
      )
    : notFound();
}

/** Explicit private owner-only route, not mounted from the public application. */
export function ceePrivateMatchDuelRulesRoutes(
  access: Pick<CEEPrivateMatchAccess, "withAccess">,
  findRuntime: (matchId: string) => RuntimeRules | undefined | null,
  trustedOrigin: string
) {
  const origin = new URL(trustedOrigin);
  if (origin.origin !== trustedOrigin || !["http:", "https:"].includes(origin.protocol))
    throw new TypeError("Expected a configured browser origin");
  return new Elysia({ name: "cee-private-match-duel-rules" })
    .get(path, async ({ request, params }) => {
      try {
        const from = request.headers.get("origin");
        if (from !== null && from !== trustedOrigin) return notFound();
        const result = await access.withAccess(
          request.headers,
          params.matchId,
          "manage",
          () => findRuntime(params.matchId)?.readDuelRules(request.headers) ?? null
        );
        return reply(result.ok ? result.value : null);
      } catch {
        return notFound();
      }
    })
    .post(
      path,
      async ({ request, params }) => {
        try {
          if (request.headers.get("origin") !== trustedOrigin) return notFound();
          const result = await access.withAccess(
            request.headers,
            params.matchId,
            "manage",
            async () => {
              const change = await decodeRequest(request);
              if (!change) return notFound();
              const runtime = findRuntime(params.matchId);
              if (!runtime) return notFound();
              try {
                const saved = await runtime.updateDuelRules(
                  request.headers,
                  change.rules,
                  change.expectedRevision
                );
                if (saved) {
                  const response = reply(saved);
                  return response.ok
                    ? response
                    : Response.json({ error: "outcome_unknown" }, { status: 503, headers });
                }
                const current = await runtime.readDuelRules(request.headers);
                if (!current) return notFound();
                if (!current.editable)
                  return Response.json({ error: "rules_locked" }, { status: 409, headers });
                if (current.revision !== change.expectedRevision)
                  return Response.json({ error: "stale_revision" }, { status: 409, headers });
                return notFound();
              } catch {
                return Response.json({ error: "outcome_unknown" }, { status: 503, headers });
              }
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
