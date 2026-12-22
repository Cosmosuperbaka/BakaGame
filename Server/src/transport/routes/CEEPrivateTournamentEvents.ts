import { Elysia } from "elysia";
import type { BracketResult, SeriesLength } from "../../domain/CEETournamentBracket";
import type { CEEPrivateMatchProvisionService } from "../../application/CEEPrivateMatchProvisionService";

const base = "/api/cee/tournament-events";
const headers = {
  "cache-control": "private, no-store",
  vary: "Cookie, Origin",
  "x-content-type-options": "nosniff",
};
const notFound = () => Response.json({ error: "not_found" }, { status: 404, headers });
const idOK = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,128}$/u.test(v);

async function jsonObject(
  req: Request,
  required: readonly string[],
  optional: readonly string[] = []
): Promise<Record<string, unknown> | null> {
  if (req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") return null;
  const reader = req.body?.getReader();
  if (!reader) return null;
  const decode = new TextDecoder("utf-8", { fatal: true });
  let len = 0,
    raw = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      len += chunk.value.byteLength;
      if (len > 8192) {
        await reader.cancel().catch(() => {});
        return null;
      }
      raw += decode.decode(chunk.value, { stream: true });
    }
    const obj = JSON.parse(raw + decode.decode());
    return obj &&
      typeof obj === "object" &&
      !Array.isArray(obj) &&
      Object.keys(obj).every((k) => required.includes(k) || optional.includes(k)) &&
      required.every((k) => Object.hasOwn(obj, k))
      ? obj
      : null;
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

/** The service authenticates again and produces already scoped views. Select every returned field
 * explicitly here, so adding internal account/roster metadata can never publish it by accident. */
type View = NonNullable<Awaited<ReturnType<CEEPrivateMatchProvisionService["readEvent"]>>>;
function publicView(v: View | null) {
  if (!v) return null;
  const app = (a: { applicationId: string; label: string; teamId?: string; status?: string }) => ({
    applicationId: a.applicationId,
    label: a.label,
    status: a.status,
    ...(a.teamId ? { teamId: a.teamId } : {}),
  });
  return {
    eventId: v.eventId,
    title: v.title,
    role: v.role,
    teams: v.role === "applicant" ? [] : v.teams.map((t) => ({ id: t.id, label: t.label })),
    rooms:
      v.role === "applicant"
        ? []
        : v.rooms.map((r) => ({
            matchId: r.matchId,
            title: r.title,
            mode: r.mode,
            startAt: r.startAt,
            endAt: r.endAt,
            timeZone: r.timeZone,
          })),
    ...(v.role !== "applicant" && v.stage ? { stage: v.stage } : {}),
    ...(v.role === "owner"
      ? { revision: v.revision, applications: v.applications?.map(app) ?? [] }
      : v.own
        ? { own: app(v.own) }
        : {}),
  };
}

export function ceePrivateTournamentEvents(
  svc: CEEPrivateMatchProvisionService,
  origin: string,
  readResult?: (matchId: string) => (BracketResult & { bestOf: SeriesLength }) | null
) {
  if (new URL(origin).origin !== origin || !/^https?:\/\//u.test(origin))
    throw TypeError("Invalid trusted origin");
  async function handle(req: Request, fn: () => Promise<unknown>) {
    const received = req.headers.get("origin");
    if (
      new URL(req.url).search ||
      (req.method === "POST" ? received !== origin : received !== null && received !== origin)
    )
      return notFound();
    try {
      if (!(await svc.access.readSiteUser(req.headers))) return notFound();
      const value = await fn();
      return value ? Response.json(value, { headers }) : notFound();
    } catch {
      return notFound();
    }
  }
  const change = (
    req: Request,
    id: string | undefined,
    keys: string[],
    fn: (value: Record<string, unknown>) => Promise<View | null>,
    optional: string[] = []
  ) =>
    handle(req, async () => {
      if (id !== undefined && !idOK(id)) return null;
      const data = await jsonObject(req, keys, optional);
      return data ? publicView(await fn(data)) : null;
    });
  return new Elysia({ name: "cee-private-tournament-events" })
    .get(base, ({ request }) =>
      handle(request, async () => {
        const v = await svc.listEvents(request.headers);
        return v
          ? {
              canCreate: v.canCreate,
              events: v.events.map((e) => ({ eventId: e.eventId, title: e.title, role: e.role })),
            }
          : null;
      })
    )
    .post(
      base,
      ({ request }) =>
        change(request, undefined, ["title", "teamNames"], (v) =>
          svc.createEvent(request.headers, v)
        ),
      { parse: "none" }
    )
    .get(`${base}/:eventId`, ({ request, params }) =>
      handle(request, async () =>
        idOK(params.eventId)
          ? publicView(await svc.readEvent(request.headers, params.eventId, readResult))
          : null
      )
    )
    .post(
      `${base}/:eventId/applications`,
      ({ request, params }) =>
        change(request, params.eventId, ["label"], (v) =>
          svc.applyEvent(request.headers, params.eventId, v)
        ),
      { parse: "none" }
    )
    .post(
      `${base}/:eventId/review`,
      ({ request, params }) =>
        change(
          request,
          params.eventId,
          ["applicationId", "expectedRevision"],
          (v) => svc.reviewEvent(request.headers, params.eventId, v),
          ["teamId"]
        ),
      { parse: "none" }
    )
    .post(
      `${base}/:eventId/teams`,
      ({ request, params }) =>
        change(request, params.eventId, ["expectedRevision", "teamNames"], (v) =>
          svc.updateEventTeams(request.headers, params.eventId, v)
        ),
      { parse: "none" }
    )
    .post(
      `${base}/:eventId/stage/elimination`,
      ({ request, params }) =>
        change(
          request,
          params.eventId,
          ["expectedRevision", "seeds", "bestOf", "finalBestOf", "resetFinal"],
          (v) => svc.configureEliminationStage(request.headers, params.eventId, v)
        ),
      { parse: "none" }
    )
    .post(
      `${base}/:eventId/rooms`,
      ({ request, params }) =>
        change(
          request,
          params.eventId,
          [
            "expectedRevision",
            "title",
            "timeZone",
            "startAt",
            "endAt",
            "mode",
            "teamIds",
            "applicationIds",
          ],
          (v) => svc.createEventRoom(request.headers, params.eventId, v),
          ["clueKeys", "bracketNodeId"]
        ),
      { parse: "none" }
    )
    .post(
      `${base}/import`,
      ({ request }) =>
        change(request, undefined, ["matchId"], (v) =>
          idOK(v.matchId)
            ? svc.importExistingEvent(request.headers, v.matchId)
            : Promise.resolve(null)
        ),
      { parse: "none" }
    );
}
