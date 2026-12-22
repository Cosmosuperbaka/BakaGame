import { readBoundedJson } from "./ReadBoundedJson";
import { Elysia } from "elysia";
import type { CEEPrivateMatchProvisionService } from "../../application/CEEPrivateMatchProvisionService";
import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";

const prefix = "/api/cee/organizer-matches";
const headers = { "cache-control": "private, no-store" };
const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers });

const opaque = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,128}$/u.test(v);
function expectedRevision(input: unknown): number | null {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    Object.keys(input).length !== 1 ||
    !("expectedRevision" in input) ||
    typeof input.expectedRevision !== "number" ||
    !Number.isSafeInteger(input.expectedRevision) ||
    input.expectedRevision < 0
  )
    return null;
  return input.expectedRevision;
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

function applicantReply(value: Applicant | null, expectedMatch: string) {
  if (!value || value.matchId !== expectedMatch) return notFound();
  return Response.json(
    {
      ...matchView(value),
      accepting: value.accepting,
      application: value.application ? applicationView(value.application) : null,
    },
    { headers }
  );
}

/** Isolated setup lane. Provisioning itself rechecks allowlist/ownership using existing site login. */
export function ceeOrganizerMatchRoutes(
  access: Pick<CEEPrivateMatchAccess, "readSiteUser">,
  provisioning: ProvisionApi,
  trustedOrigin: string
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
          return ownerReply(
            await provisioning.create(request.headers, await readBoundedJson(request, 4096))
          );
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
        return applicantReply(own, params.matchId);
      })
    )
    .post(
      "/api/cee/organizer-matches/:matchId/applications",
      ({ request, params }) =>
        authenticate(request, async () => {
          if (!opaque(params.matchId)) return notFound();
          return applicantReply(
            await provisioning.apply(
              request.headers,
              params.matchId,
              await readBoundedJson(request, 4096)
            ),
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
          return ownerReply(
            await provisioning.review(
              request.headers,
              params.matchId,
              await readBoundedJson(request, 4096)
            ),
            params.matchId
          );
        }),
      { parse: "none" }
    )
    .post(
      "/api/cee/organizer-matches/:matchId/clues",
      ({ request, params }) =>
        authenticate(request, async () => {
          if (!opaque(params.matchId)) return notFound();
          return ownerReply(
            await provisioning.updateClues(
              request.headers,
              params.matchId,
              await readBoundedJson(request, 4096)
            ),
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
          return ownerReply(
            await provisioning.updateTeams(
              request.headers,
              params.matchId,
              await readBoundedJson(request, 4096)
            ),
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
          const revision = expectedRevision(await readBoundedJson(request, 4096));
          return revision !== null
            ? ownerReply(
                await provisioning.seal(request.headers, params.matchId, revision),
                params.matchId
              )
            : notFound();
        }),
      { parse: "none" }
    );
}
