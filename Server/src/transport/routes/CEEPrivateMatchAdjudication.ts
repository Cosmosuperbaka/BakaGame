import { Elysia } from "elysia";
import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";

export interface CEEPrivateMatchAdjudicationRequest {
  readonly operationId: string;
  readonly roundId: string;
  readonly expectedRevision: number;
}

export interface CEEPrivateMatchAdjudicationCursor {
  readonly roundId: string | null;
  readonly revision: number;
  readonly bpResetEpoch: number;
  readonly canReset: boolean;
  readonly canReveal: boolean;
}

export interface CEEPrivateMatchAdjudicationReceipt {
  readonly kind: "bp-reset" | "answer-publish";
  readonly operationId: string;
  readonly roundId: string;
  readonly revision: number;
  readonly bpResetEpoch: number;
}

export type CEEPrivateMatchAdjudicationReceiptLookup = Omit<
  CEEPrivateMatchAdjudicationReceipt,
  "roundId"
>;

export interface CEEPrivateMatchAdjudicationRuntime {
  readAdjudication(headers: Headers): Promise<CEEPrivateMatchAdjudicationCursor | null>;
  lookupAdjudicationReceipt?(
    headers: Headers,
    operationId: string
  ): Promise<CEEPrivateMatchAdjudicationReceiptLookup | null>;
  resetBP(
    headers: Headers,
    request: CEEPrivateMatchAdjudicationRequest
  ): Promise<CEEPrivateMatchAdjudicationReceipt | null>;
  publishAnswer(
    headers: Headers,
    request: CEEPrivateMatchAdjudicationRequest
  ): Promise<CEEPrivateMatchAdjudicationReceipt | null>;
}

export const adjudicationHeaders = { "cache-control": "private, no-store" };
export const unavailableAdjudication = () =>
  Response.json(
    { error: "not_found" },
    {
      status: 404,
      headers: adjudicationHeaders,
    }
  );
const unknownOutcome = () =>
  Response.json(
    { error: "outcome_unknown" },
    {
      status: 503,
      headers: adjudicationHeaders,
    }
  );
const count = (value: unknown): value is number =>
  Number.isSafeInteger(value) && Number(value) >= 0;
const opaque = (value: unknown): value is string =>
  typeof value === "string" && value.length >= 1 && value.length <= 128 && value === value.trim();
const operationKey = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/u.test(value);

export async function readAdjudicationRequest(
  request: Request
): Promise<CEEPrivateMatchAdjudicationRequest | null> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decode = new TextDecoder("utf-8", { fatal: true });
  let input = "";
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 512) {
        void reader.cancel().catch(() => {});
        return null;
      }
      input += decode.decode(value, { stream: true });
    }
    const raw: unknown = JSON.parse(input + decode.decode());
    if (
      !raw ||
      typeof raw !== "object" ||
      Array.isArray(raw) ||
      Object.keys(raw).length !== 3 ||
      !["operationId", "roundId", "expectedRevision"].every((key) => Object.hasOwn(raw, key))
    )
      return null;
    const { operationId, roundId, expectedRevision } = raw as Record<string, unknown>;
    if (!operationKey(operationId) || !opaque(roundId) || !count(expectedRevision)) return null;
    return { operationId, roundId, expectedRevision };
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

/** Run only inside an authenticated owner route. No tentative result becomes a receipt. */
export async function replyToAdjudication(
  request: Request,
  expectedKind: CEEPrivateMatchAdjudicationReceipt["kind"],
  commit: (
    body: CEEPrivateMatchAdjudicationRequest
  ) => Promise<CEEPrivateMatchAdjudicationReceipt | null>
) {
  const input = await readAdjudicationRequest(request);
  if (!input) return unavailableAdjudication();
  try {
    const receipt = await commit(input);
    if (!receipt) return unavailableAdjudication();
    const { kind, operationId, roundId, revision, bpResetEpoch } = receipt;
    if (
      kind !== expectedKind ||
      operationId !== input.operationId ||
      roundId !== input.roundId ||
      !count(revision) ||
      revision <= input.expectedRevision ||
      !count(bpResetEpoch)
    )
      return unknownOutcome();
    return Response.json(
      { kind, operationId, roundId, revision, bpResetEpoch },
      { headers: adjudicationHeaders }
    );
  } catch {
    return unknownOutcome();
  }
}

export function ceePrivateMatchAdjudicationRoutes(
  access: Pick<CEEPrivateMatchAccess, "withAccess">,
  findRuntime: (matchId: string) => CEEPrivateMatchAdjudicationRuntime | undefined,
  trustedOrigin: string
) {
  const origin = new URL(trustedOrigin);
  if (origin.origin !== trustedOrigin || !["http:", "https:"].includes(origin.protocol))
    throw new TypeError("Expected a configured browser origin");
  return new Elysia({ name: "cee-private-match-adjudication" })
    .get("/api/cee/private-matches/:matchId/adjudication", async ({ request, params }) => {
      try {
        const source = request.headers.get("origin");
        if (source !== null && source !== trustedOrigin) return unavailableAdjudication();
        const result = await access.withAccess(
          request.headers,
          params.matchId,
          "manage",
          () => findRuntime(params.matchId)?.readAdjudication(request.headers) ?? null
        );
        if (!result.ok || !result.value) return unavailableAdjudication();
        const { roundId, revision, bpResetEpoch, canReset, canReveal } = result.value;
        if (
          (roundId !== null && !opaque(roundId)) ||
          !count(revision) ||
          !count(bpResetEpoch) ||
          typeof canReset !== "boolean" ||
          typeof canReveal !== "boolean"
        )
          return unavailableAdjudication();
        return Response.json(
          { roundId, revision, bpResetEpoch, canReset, canReveal },
          {
            headers: adjudicationHeaders,
          }
        );
      } catch {
        return unavailableAdjudication();
      }
    })
    .get(
      "/api/cee/private-matches/:matchId/adjudication/receipts/:operationId",
      async ({ request, params }) => {
        const source = request.headers.get("origin");
        if ((source !== null && source !== trustedOrigin) || !operationKey(params.operationId))
          return unavailableAdjudication();
        try {
          const result = await access.withAccess(
            request.headers,
            params.matchId,
            "manage",
            async (grant) => {
              if (grant.role !== "owner") return unavailableAdjudication();
              const runtime = findRuntime(params.matchId);
              if (!runtime?.lookupAdjudicationReceipt) return unavailableAdjudication();
              try {
                const receipt = await runtime.lookupAdjudicationReceipt(
                  request.headers,
                  params.operationId
                );
                if (!receipt) return unavailableAdjudication();
                const { kind, operationId, revision, bpResetEpoch } = receipt;
                if (
                  (kind !== "bp-reset" && kind !== "answer-publish") ||
                  operationId !== params.operationId ||
                  !count(revision) ||
                  revision < 1 ||
                  !count(bpResetEpoch)
                )
                  return unknownOutcome();
                return Response.json(
                  { kind, operationId, revision, bpResetEpoch },
                  { headers: adjudicationHeaders }
                );
              } catch {
                return unknownOutcome();
              }
            }
          );
          return result.ok ? result.value : unavailableAdjudication();
        } catch {
          return unavailableAdjudication();
        }
      }
    )
    .post(
      "/api/cee/private-matches/:matchId/bp-reset",
      async ({ request, params }) => {
        try {
          if (request.headers.get("origin") !== trustedOrigin) return unavailableAdjudication();
          const result = await access.withAccess(request.headers, params.matchId, "manage", () => {
            const runtime = findRuntime(params.matchId);
            return runtime
              ? replyToAdjudication(request, "bp-reset", (body) =>
                  runtime.resetBP(request.headers, body)
                )
              : unavailableAdjudication();
          });
          return result.ok ? result.value : unavailableAdjudication();
        } catch {
          return unavailableAdjudication();
        }
      },
      { parse: "none" }
    );
}
