import { validCEEPrivateClueKeys } from "../../domain/CEEPrivateCluePolicy";
import type { CEETournamentClueKey } from "../../shared/CEETournamentClues";
import { validCEEPrivateTeamNames } from "../../domain/CEEPrivateTeamNames";
import { Elysia } from "elysia";
import type { CEEPrivateMatchProvisionService } from "../../application/CEEPrivateMatchProvisionService";
import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";

const prefix = "/api/cee/organizer-matches";
const headers = { "cache-control": "private, no-store" };
const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers });

type Mode = "duel" | "teamQualifier" | "individualQualifier";
interface CreateInput {
  title: string;
  timeZone: string;
  startAt: number;
  endAt: number;
  seatLimit: number;
  mode: Mode;
  teamCount?: number;
  teamNames?: string[];
  clueKeys?: CEETournamentClueKey[];
}
interface ReviewInput {
  applicationId: string;
  decision: "approve" | "reject" | "revoke" | "assign";
  teamId?: string;
  expectedRevision: number;
}

const integer = (v: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max;
const isMode = (v: unknown): v is Mode =>
  v === "duel" || v === "teamQualifier" || v === "individualQualifier";
const opaque = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,128}$/u.test(v);
const text = (v: unknown, max: number): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= max && v.trim() === v && !/\p{Cc}/u.test(v);
const team = (v: unknown): v is string =>
  typeof v === "string" && /^team-[1-9][0-9]{0,2}$/u.test(v);

function exact(value: unknown, required: readonly string[], optional: readonly string[] = []) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !required.every((key) => Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => !required.includes(key) && !optional.includes(key))
  )
    return null;
  return value as Record<string, unknown>;
}

async function body(request: Request): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json")
    return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let raw = "";
  let bytes = 0;
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 4096) {
        void reader.cancel().catch(() => {});
        return null;
      }
      raw += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(raw + decoder.decode()) as unknown;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function timeZoneOf(value: unknown): value is string {
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_+/-]{0,99}$/u.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function readCreate(raw: unknown): CreateInput | null {
  const value = exact(
    raw,
    ["title", "startAt", "endAt", "timeZone", "seatLimit", "mode"],
    ["teamCount", "teamNames", "clueKeys"]
  );
  if (
    !value ||
    !text(value.title, 80) ||
    !integer(value.startAt) ||
    !integer(value.endAt) ||
    value.endAt <= value.startAt ||
    !timeZoneOf(value.timeZone) ||
    !integer(value.seatLimit, 2, 72) ||
    !isMode(value.mode)
  )
    return null;
  if (value.clueKeys !== undefined && !validCEEPrivateClueKeys(value.clueKeys)) return null;
  const { title, startAt, endAt, timeZone, seatLimit, mode, teamCount } = value;
  if (
    (mode === "duel" && teamCount !== undefined && teamCount !== 2) ||
    (mode === "individualQualifier" &&
      (seatLimit < 3 || (teamCount !== undefined && teamCount !== 0))) ||
    (mode === "teamQualifier" &&
      (teamCount === undefined
        ? seatLimit < 3
        : !integer(teamCount, 3, 12) || teamCount > seatLimit))
  )
    return null;
  if (
    value.teamNames !== undefined &&
    !validCEEPrivateTeamNames(
      value.teamNames,
      typeof teamCount === "number"
        ? teamCount
        : mode === "duel"
          ? 2
          : mode === "teamQualifier"
            ? 3
            : 0
    )
  )
    return null;
  return {
    ...(value.clueKeys !== undefined ? { clueKeys: value.clueKeys } : {}),
    ...(value.teamNames !== undefined ? { teamNames: value.teamNames } : {}),
    title,
    startAt,
    endAt,
    timeZone,
    seatLimit,
    mode,
    ...(typeof teamCount === "number" ? { teamCount } : {}),
  };
}
function readReview(raw: unknown): ReviewInput | null {
  const value = exact(raw, ["applicationId", "decision", "expectedRevision"], ["teamId"]);
  if (
    !value ||
    !opaque(value.applicationId) ||
    !integer(value.expectedRevision) ||
    (value.decision !== "approve" &&
      value.decision !== "reject" &&
      value.decision !== "revoke" &&
      value.decision !== "assign")
  )
    return null;
  const { applicationId, expectedRevision, decision, teamId } = value;
  if (teamId !== undefined && (!team(teamId) || (decision !== "approve" && decision !== "assign")))
    return null;
  return { applicationId, expectedRevision, decision, ...(teamId === undefined ? {} : { teamId }) };
}

type ProvisionApi = Pick<
  CEEPrivateMatchProvisionService,
  "create" | "apply" | "readOwn" | "readOwner" | "review" | "seal" | "updateTeams" | "updateClues"
>;
type Owner = NonNullable<Awaited<ReturnType<ProvisionApi["readOwner"]>>>;
type Applicant = NonNullable<Awaited<ReturnType<ProvisionApi["readOwn"]>>>;
type Application = NonNullable<Applicant["application"]>;

function applicationView({
  applicationId,
  label,
  status,
  seatId,
  teamId,
  requestedRole,
  teamName,
}: Application) {
  return {
    applicationId,
    label,
    status,
    ...(requestedRole === "referee" || requestedRole === "capture" ? { requestedRole } : {}),
    ...(status === "approved" && seatId ? { seatId } : {}),
    ...(status === "approved" && teamId ? { teamId, ...(teamName ? { teamName } : {}) } : {}),
  };
}

function matchView({
  matchId,
  title,
  startAt,
  endAt,
  timeZone,
  mode,
  seatLimit,
  sealed,
}: Owner | Applicant) {
  return { matchId, title, startAt, endAt, timeZone, mode, seatLimit, sealed };
}

function ownerReply(value: Owner | null, expectedMatch?: string) {
  if (!value || (expectedMatch !== undefined && value.matchId !== expectedMatch)) return notFound();
  return Response.json(
    {
      ...matchView(value),
      revision: value.revision,
      teamIds: [...value.teamIds],
      teams: value.teams,
      ...(value.clueKeys !== undefined ? { clueKeys: value.clueKeys } : {}),
      applications: value.applications.map(applicationView),
    },
    { headers }
  );
}

function applicantReply(value: Applicant | null, expectedMatch: string, canReadCapture?: boolean) {
  if (!value || value.matchId !== expectedMatch) return notFound();
  return Response.json(
    {
      ...matchView(value),
      accepting: value.accepting,
      application: value.application ? applicationView(value.application) : null,
      ...(canReadCapture === undefined ? {} : { canReadCapture }),
    },
    { headers }
  );
}

/** Isolated setup lane. Provisioning itself rechecks allowlist/ownership using existing site login. */
export function ceeOrganizerMatchRoutes(
  access: Pick<CEEPrivateMatchAccess, "readSiteUser">,
  provisioning: ProvisionApi,
  trustedOrigin: string,
  canReadCapture?: (headers: Headers, matchId: string) => boolean | Promise<boolean>
) {
  const origin = new URL(trustedOrigin);
  if (origin.origin !== trustedOrigin || !["http:", "https:"].includes(origin.protocol))
    throw new TypeError("Expected a configured browser origin");

  const authenticate = async (request: Request, run: () => Promise<Response>) => {
    const source = request.headers.get("origin");
    if (
      new URL(request.url).search ||
      (request.method === "POST"
        ? source !== trustedOrigin
        : source !== null && source !== trustedOrigin)
    )
      return notFound();
    try {
      return (await access.readSiteUser(request.headers)) ? await run() : notFound();
    } catch {
      return notFound();
    }
  };

  return new Elysia({ name: "cee-organizer-match-provisioning" })
    .post(
      prefix,
      ({ request }) =>
        authenticate(request, async () => {
          const input = readCreate(await body(request));
          return input ? ownerReply(await provisioning.create(request.headers, input)) : notFound();
        }),
      { parse: "none" }
    )
    .get("/api/cee/organizer-matches/:matchId/applications", ({ request, params }) =>
      authenticate(request, async () =>
        opaque(params.matchId)
          ? ownerReply(
              await provisioning.readOwner(request.headers, params.matchId),
              params.matchId
            )
          : notFound()
      )
    )
    .get("/api/cee/organizer-matches/:matchId/application", ({ request, params }) =>
      authenticate(request, async () => {
        if (!opaque(params.matchId)) return notFound();
        const own = await provisioning.readOwn(request.headers, params.matchId);
        if (!own || own.matchId !== params.matchId) return notFound();
        let mayRead: boolean | undefined;
        if (
          canReadCapture &&
          own.sealed &&
          own.application?.requestedRole === "capture" &&
          own.application.status === "approved"
        ) {
          try {
            mayRead = (await canReadCapture(request.headers, params.matchId)) === true;
          } catch {
            mayRead = false;
          }
        }
        return applicantReply(own, params.matchId, mayRead);
      })
    )
    .post(
      "/api/cee/organizer-matches/:matchId/applications",
      ({ request, params }) =>
        authenticate(request, async () => {
          if (!opaque(params.matchId)) return notFound();
          const input = exact(await body(request), ["label"], ["requestedRole"]);
          if (!input || !text(input.label, 48)) return notFound();
          const role = input.requestedRole;
          if (role !== undefined && role !== "player" && role !== "referee" && role !== "capture")
            return notFound();
          return applicantReply(
            await provisioning.apply(request.headers, params.matchId, {
              label: input.label,
              ...(role === undefined ? {} : { requestedRole: role }),
            }),
            params.matchId
          );
        }),
      { parse: "none" }
    )
    .post(
      "/api/cee/organizer-matches/:matchId/applications/review",
      ({ request, params }) =>
        authenticate(request, async () => {
          if (!opaque(params.matchId)) return notFound();
          const input = readReview(await body(request));
          return input
            ? ownerReply(
                await provisioning.review(request.headers, params.matchId, input),
                params.matchId
              )
            : notFound();
        }),
      { parse: "none" }
    )
    .post(
      "/api/cee/organizer-matches/:matchId/clues",
      ({ request, params }) =>
        authenticate(request, async () => {
          if (!opaque(params.matchId)) return notFound();
          const input = exact(await body(request), ["expectedRevision", "clueKeys"]);
          if (
            !input ||
            !integer(input.expectedRevision) ||
            !validCEEPrivateClueKeys(input.clueKeys)
          )
            return notFound();
          return ownerReply(
            await provisioning.updateClues(request.headers, params.matchId, input),
            params.matchId
          );
        }),
      { parse: "none" }
    )
    .post(
      "/api/cee/organizer-matches/:matchId/teams",
      ({ request, params }) =>
        authenticate(request, async () => {
          if (!opaque(params.matchId)) return notFound();
          const input = exact(await body(request), ["expectedRevision", "teamNames"]);
          if (
            !input ||
            !integer(input.expectedRevision) ||
            !Array.isArray(input.teamNames) ||
            !validCEEPrivateTeamNames(input.teamNames, input.teamNames.length)
          )
            return notFound();
          return ownerReply(
            await provisioning.updateTeams(request.headers, params.matchId, input),
            params.matchId
          );
        }),
      { parse: "none" }
    )
    .post(
      "/api/cee/organizer-matches/:matchId/seal",
      ({ request, params }) =>
        authenticate(request, async () => {
          if (!opaque(params.matchId)) return notFound();
          const input = exact(await body(request), ["expectedRevision"]);
          return input && integer(input.expectedRevision)
            ? ownerReply(
                await provisioning.seal(request.headers, params.matchId, input.expectedRevision),
                params.matchId
              )
            : notFound();
        }),
      { parse: "none" }
    );
}
