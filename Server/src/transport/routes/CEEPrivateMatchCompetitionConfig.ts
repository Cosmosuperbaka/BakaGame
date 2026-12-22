import { Elysia } from "elysia";

import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";

type CompetitionMode = "duel" | "teamQualifier" | "individualQualifier";
interface Config {
  readonly mode: CompetitionMode | null;
  readonly qualifierQuestions: number;
  readonly matchPoint: number;
}
interface ConfigView {
  readonly config: Config;
  readonly availableModes: readonly CompetitionMode[];
  readonly editable: boolean;
  readonly revision: number;
}
interface ConfigRuntime {
  usesDurableAdjudication?(): boolean;
  readCompetitionConfig(headers: Headers): Promise<ConfigView | null>;
  updateCompetitionConfig(
    headers: Headers,
    value: unknown,
    expectedRevision: number
  ): Promise<ConfigView | null>;
}

const path = "/api/cee/private-matches/:matchId/competition-config";
const cacheHeaders = { "cache-control": "private, no-store" };
const notFound = () =>
  Response.json({ error: "not_found" }, { status: 404, headers: cacheHeaders });

function exactRecord(value: unknown, keys: readonly string[]): Record<string, unknown> | null {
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

const mode = (v: unknown): v is CompetitionMode =>
  v === "duel" || v === "teamQualifier" || v === "individualQualifier";
const integer = (v: unknown, min: number, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;

function decodeConfig(value: unknown, allowUnconfigured: boolean): Config | null {
  const object = exactRecord(value, ["mode", "qualifierQuestions", "matchPoint"]);
  if (
    !object ||
    !integer(object.qualifierQuestions, 1, 1000) ||
    !integer(object.matchPoint, 1, 100000)
  )
    return null;
  const selection = object.mode;
  if (!mode(selection) && !(allowUnconfigured && selection === null)) return null;
  return {
    mode: selection,
    qualifierQuestions: object.qualifierQuestions,
    matchPoint: object.matchPoint,
  };
}

async function readChange(request: Request) {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let envelope = "";
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 512) {
        void reader.cancel().catch(() => {});
        return null;
      }
      envelope += utf8.decode(value, { stream: true });
    }
    const value = exactRecord(JSON.parse(envelope + utf8.decode()), ["expectedRevision", "config"]);
    if (!value || !integer(value.expectedRevision, 0)) return null;
    const config = decodeConfig(value.config, false);
    return config ? { config, expectedRevision: value.expectedRevision } : null;
  } finally {
    reader.releaseLock();
  }
}

function reply(view: ConfigView | null, durable = false) {
  if (
    !view ||
    !integer(view.revision, 0) ||
    typeof view.editable !== "boolean" ||
    !Array.isArray(view.availableModes) ||
    !view.availableModes.every(mode)
  )
    return notFound();
  const config = decodeConfig(view.config, true);
  if (!config) return notFound();
  return Response.json(
    {
      config,
      availableModes: [...new Set(view.availableModes)],
      editable: view.editable,
      revision: view.revision,
      ...(durable &&
      !view.editable &&
      (config.mode === "individualQualifier" || config.mode === "teamQualifier")
        ? { fixedForRecovery: true }
        : {}),
    },
    { headers: cacheHeaders }
  );
}

/** Owner-only fixed-room configuration. Explicitly mounted only in the private transport. */
export function ceePrivateMatchCompetitionConfigRoutes(
  access: Pick<CEEPrivateMatchAccess, "withAccess">,
  findRuntime: (matchId: string) => ConfigRuntime | undefined | null,
  trustedOrigin: string
) {
  const origin = new URL(trustedOrigin);
  if (origin.origin !== trustedOrigin || !["http:", "https:"].includes(origin.protocol))
    throw new TypeError("Expected a configured browser origin");
  return new Elysia({ name: "cee-private-match-competition-config" })
    .get(path, async ({ request, params }) => {
      try {
        const source = request.headers.get("origin");
        if (source !== null && source !== trustedOrigin) return notFound();
        const result = await access.withAccess(
          request.headers,
          params.matchId,
          "manage",
          async () => {
            const runtime = findRuntime(params.matchId);
            if (!runtime) return notFound();
            return reply(
              await runtime.readCompetitionConfig(request.headers),
              runtime.usesDurableAdjudication?.() === true
            );
          }
        );
        return result.ok ? result.value : notFound();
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
            async (grant) => {
              if (grant.role !== "owner") return notFound();
              const change = await readChange(request);
              if (!change) return notFound();
              const runtime = findRuntime(params.matchId);
              if (!runtime) return notFound();
              try {
                const saved = await runtime.updateCompetitionConfig(
                  request.headers,
                  change.config,
                  change.expectedRevision
                );
                if (saved) return reply(saved, runtime.usesDurableAdjudication?.() === true);
                const current = await runtime.readCompetitionConfig(request.headers);
                if (!current) return notFound();
                const reason = !current.editable
                  ? "rules_locked"
                  : current.revision !== change.expectedRevision
                    ? "stale_revision"
                    : !change.config.mode || !current.availableModes.includes(change.config.mode)
                      ? "mode_unavailable"
                      : null;
                return reason
                  ? Response.json({ error: reason }, { status: 409, headers: cacheHeaders })
                  : notFound();
              } catch {
                return Response.json(
                  { error: "outcome_unknown" },
                  { status: 503, headers: cacheHeaders }
                );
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
