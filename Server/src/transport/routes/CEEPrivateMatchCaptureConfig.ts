import { Elysia } from "elysia";

import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";

export interface CEEPrivateMatchCaptureCandidate {
  readonly key: string;
  readonly label: string;
  readonly userId: string;
}

interface CaptureStatus {
  readonly assigned: boolean;
  readonly armed: boolean;
  readonly online: boolean;
  readonly established?: boolean;
  readonly editable: boolean;
  readonly revision?: number;
  readonly selectedKey?: string;
}
interface CaptureConfigRuntime {
  canConnectCapture?(userId: string): boolean;
  readCaptureConfig(headers: Headers): Promise<CaptureStatus | null>;
  configureCapture(
    headers: Headers,
    userId: string | null,
    armed: boolean,
    expectedRevision?: number,
    selectionKey?: string
  ): Promise<CaptureStatus | null>;
}

const path = "/api/cee/private-matches/:matchId/capture-config";
const cache = { "cache-control": "private, no-store" };
const no = () => Response.json({ error: "not_found" }, { status: 404, headers: cache });
const unknown = () => Response.json({ error: "outcome_unknown" }, { status: 503, headers: cache });
const conflict = () => Response.json({ error: "stale_revision" }, { status: 409, headers: cache });
const validRevision = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const keyValid = (key: unknown): key is string =>
  typeof key === "string" && /^[\w-]{1,64}$/u.test(key);
const safeLabel = (label: unknown): label is string =>
  typeof label === "string" && label.trim() === label && label.length >= 1 && label.length <= 120;

function checkCaptureRevision(before: CaptureStatus, expected: number | undefined) {
  if (!validRevision(before.revision)) return undefined;
  if (expected === undefined) return no();
  if (expected !== before.revision) return conflict();
  return undefined;
}
async function change(
  request: Request
): Promise<{ key: string | null; armed: boolean; expectedRevision?: number } | null> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 256) {
        void reader.cancel().catch(() => {});
        return null;
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    const data: unknown = JSON.parse(text + decoder.decode());
    if (
      !data ||
      typeof data !== "object" ||
      !Object.hasOwn(data, "key") ||
      !Object.hasOwn(data, "armed") ||
      !("key" in data) ||
      !("armed" in data) ||
      Object.keys(data).some(
        (key) => key !== "key" && key !== "armed" && key !== "expectedRevision"
      ) ||
      typeof data.armed !== "boolean"
    )
      return null;
    const expectedRevision = "expectedRevision" in data ? data.expectedRevision : undefined;
    if (expectedRevision !== undefined && !validRevision(expectedRevision)) return null;
    const key = data.key;
    if ((key === null && data.armed) || (key !== null && !keyValid(key))) return null;
    return { key, armed: data.armed, expectedRevision };
  } finally {
    reader.releaseLock();
  }
}

/** The injected per-match candidate catalog is trusted provisioning, never indexed by raw client identity. */
export function ceePrivateMatchCaptureConfigRoutes(
  access: Pick<CEEPrivateMatchAccess, "withAccess">,
  findRuntime: (matchId: string) => CaptureConfigRuntime | null | undefined,
  candidatesForMatch: (matchId: string) => readonly CEEPrivateMatchCaptureCandidate[],
  trustedOrigin: string
) {
  const origin = new URL(trustedOrigin);
  if (origin.origin !== trustedOrigin || !["http:", "https:"].includes(origin.protocol))
    throw new TypeError("Expected a configured browser origin");
  const selected = new Map<string, string>();
  const pending = new Set<string>();
  const candidates = (matchId: string) => {
    const entries = candidatesForMatch(matchId);
    const seen = new Set<string>();
    return entries.filter((entry) => {
      if (!keyValid(entry.key) || !safeLabel(entry.label) || !entry.userId || seen.has(entry.key))
        return false;
      seen.add(entry.key);
      return true;
    });
  };
  const view = (matchId: string, status: CaptureStatus, runtime: CaptureConfigRuntime) => {
    const options = candidates(matchId);
    const selectedKey = status.assigned
      ? (status.selectedKey ?? (status.revision === undefined ? selected.get(matchId) : undefined))
      : undefined;
    const { assigned, armed, online, editable, established, revision } = status;
    return {
      assigned,
      armed,
      online,
      editable,
      ...(validRevision(revision) ? { revision } : {}),
      ...(typeof established === "boolean" ? { established } : {}),
      ...(selectedKey &&
      options.some(
        ({ key, userId }) =>
          key === selectedKey &&
          (status.revision === undefined ||
            !runtime.canConnectCapture ||
            runtime.canConnectCapture(userId))
      )
        ? { selectedKey }
        : {}),
      candidates: options.map(({ key, label }) => ({ key, label })),
    };
  };
  return new Elysia({ name: "cee-private-match-capture-config" })
    .get(path, async ({ request, params }) => {
      try {
        const source = request.headers.get("origin");
        if (source !== null && source !== trustedOrigin) return no();
        const result = await access.withAccess(
          request.headers,
          params.matchId,
          "manage",
          async () => {
            const runtime = findRuntime(params.matchId);
            const status = await runtime?.readCaptureConfig(request.headers);
            return status && runtime ? view(params.matchId, status, runtime) : null;
          }
        );
        return result.ok && result.value ? Response.json(result.value, { headers: cache }) : no();
      } catch {
        return no();
      }
    })
    .post(
      path,
      async ({ request, params }) => {
        const id = params.matchId;
        try {
          if (request.headers.get("origin") !== trustedOrigin) return no();
          const result = await access.withAccess(request.headers, id, "manage", async () => {
            const update = await change(request);
            if (!update) return no();
            if (pending.has(id)) return conflict();
            const candidate =
              update.key === null ? null : candidates(id).find(({ key }) => key === update.key);
            if (update.key !== null && !candidate) return no();
            const runtime = findRuntime(id);
            if (!runtime) return no();
            pending.add(id);
            try {
              const before = await runtime.readCaptureConfig(request.headers);
              if (!before) return no();
              const deniedRevision = checkCaptureRevision(before, update.expectedRevision);
              if (deniedRevision) return deniedRevision;
              const status = await runtime.configureCapture(
                request.headers,
                candidate?.userId ?? null,
                update.armed,
                update.expectedRevision,
                candidate?.key
              );
              if (!status) {
                const current = await runtime.readCaptureConfig(request.headers);
                return current &&
                  validRevision(current.revision) &&
                  current.revision !== update.expectedRevision
                  ? conflict()
                  : no();
              }
              if (status.revision === undefined) {
                if (update.key === null) selected.delete(id);
                else selected.set(id, update.key);
              }
              return Response.json(view(id, status, runtime), { headers: cache });
            } catch {
              return unknown();
            } finally {
              pending.delete(id);
            }
          });
          return result.ok ? result.value : no();
        } catch {
          return no();
        }
      },
      { parse: "none" }
    );
}
