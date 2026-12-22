import { useEffect, useState } from "react";
import { decodeBracketStage, type BracketStage } from "./CEETournamentBracket";
import { validTournamentId } from "@/config/CEETournamentEntry";
export const eventApi = "/api/cee/tournament-events";
export function eventFormText(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}
export const eventPath = (id: string) => "/cee/tournament/events/" + encodeURIComponent(id);
export const roomPath = (id: string, role: "player" | "owner", eventId: string) =>
  "/private-tools/cee/matches/" +
  encodeURIComponent(id) +
  (role === "owner" ? "/organizer" : "/player") +
  "?event=" +
  encodeURIComponent(eventId);
export const eventRoles = { owner: "主办方", player: "参赛选手", applicant: "待分队" } as const;
export const roomModes = {
  duel: "双队对抗",
  teamQualifier: "多队晋级赛",
  individualQualifier: "个人晋级赛",
} as const;
export type EventRole = keyof typeof eventRoles;
export type RoomMode = keyof typeof roomModes;
export type Team = { id: string; label: string };
export type Member = {
  applicationId: string;
  label: string;
  status?: "pending" | "approved";
  teamId?: string;
};
export type EventSummary = { eventId: string; title: string; role: EventRole };
export type EventView = EventSummary & {
  revision?: number;
  teams: Team[];
  rooms: { matchId: string; title: string; mode: RoomMode; schedule?: string }[];
  applications?: Member[];
  own?: Member;
  stage?: BracketStage;
};
const obj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const label = (v: unknown): v is string => typeof v === "string" && !!v.trim() && v.length <= 160;
function summary(r: unknown): EventSummary | null {
  if (
    !obj(r) ||
    !validTournamentId(r.eventId) ||
    !label(r.title) ||
    typeof r.role !== "string" ||
    !Object.hasOwn(eventRoles, r.role)
  )
    return null;
  return { eventId: r.eventId, title: r.title, role: r.role as EventRole };
}
function member(r: unknown): Member | null {
  if (
    !obj(r) ||
    !validTournamentId(r.applicationId) ||
    !label(r.label) ||
    (r.teamId != null && !validTournamentId(r.teamId))
  )
    return null;
  return {
    applicationId: r.applicationId,
    label: r.label,
    ...(r.status === "approved" || r.status === "pending" ? { status: r.status } : {}),
    ...(validTournamentId(r.teamId) ? { teamId: r.teamId } : {}),
  };
}
export function eventList(r: unknown) {
  if (!obj(r) || !Array.isArray(r.events)) return null;
  const all = r.events.map(summary);
  return all.some((x) => x === null)
    ? null
    : { events: all.filter((x) => x !== null), canCreate: r.canCreate === true };
}
function decodeRooms(values: unknown[]): EventView["rooms"] | null {
  const rooms: EventView["rooms"] = [];
  for (const t of values) {
    if (
      !obj(t) ||
      !validTournamentId(t.matchId) ||
      !label(t.title) ||
      typeof t.mode !== "string" ||
      !Object.hasOwn(roomModes, t.mode)
    )
      return null;
    let schedule: string | undefined;
    if (
      typeof t.startAt === "number" &&
      typeof t.endAt === "number" &&
      Number.isSafeInteger(t.startAt) &&
      Number.isSafeInteger(t.endAt) &&
      typeof t.timeZone === "string"
    ) {
      try {
        const format = new Intl.DateTimeFormat("zh-CN", {
          timeZone: t.timeZone,
          month: "numeric",
          day: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        });
        schedule =
          format.format(t.startAt) + " – " + format.format(t.endAt) + "（" + t.timeZone + "）";
      } catch {
        /* Invalid optional schedule never changes an authorized room's identity. */
      }
    }
    rooms.push({ matchId: t.matchId, title: t.title, mode: t.mode as RoomMode, schedule });
  }
  return rooms;
}
export function eventView(r: unknown): EventView | null {
  const base = summary(r);
  if (!base || !obj(r)) return null;
  if (base.role === "applicant")
    return { ...base, own: member(r.own) ?? undefined, teams: [], rooms: [] };
  if (!Array.isArray(r.teams) || !Array.isArray(r.rooms)) return null;
  const teams: Team[] = [];
  for (const t of r.teams) {
    if (!obj(t) || !validTournamentId(t.id) || !label(t.label)) return null;
    teams.push({ id: t.id, label: t.label });
  }
  const rooms = decodeRooms(r.rooms);
  if (!rooms) return null;
  const stage =
    r.stage === undefined
      ? undefined
      : decodeBracketStage(
          r.stage,
          teams.map((t) => t.id),
          rooms.map((room) => room.matchId)
        );
  if (r.stage !== undefined && !stage) return null;
  if (base.role === "owner") {
    if (
      !Number.isSafeInteger(r.revision) ||
      Number(r.revision) < 0 ||
      !Array.isArray(r.applications)
    )
      return null;
    const all = r.applications.map(member);
    if (all.some((x) => x === null)) return null;
    return {
      ...base,
      teams,
      rooms,
      ...(stage ? { stage } : {}),
      revision: Number(r.revision),
      applications: all.filter((x) => x !== null),
    };
  }
  return { ...base, teams, rooms, ...(stage ? { stage } : {}), own: member(r.own) ?? undefined };
}
export async function postEvent(path: string, body: unknown) {
  const rsp = await fetch(path, {
    method: "POST",
    credentials: "same-origin",
    cache: "no-store",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!rsp.ok) throw Error(String(rsp.status));
  return rsp.json() as Promise<unknown>;
}
export function useEventRead<T>(path: string, decode: (row: unknown) => T | null, pollMs?: number) {
  const [attempt, refresh] = useState(0);
  const stamp = path + ":" + attempt;
  const [state, set] = useState<{ stamp: string; data: T | null } | null>(null);
  useEffect(() => {
    const a = new AbortController();
    let reading = false;
    async function read(initial: boolean) {
      if (reading) return;
      reading = true;
      try {
        const r = await fetch(path, {
          credentials: "same-origin",
          cache: "no-store",
          signal: a.signal,
        });
        if (!r.ok) {
          if (
            !a.signal.aborted &&
            (initial || r.status === 401 || r.status === 403 || r.status === 404)
          )
            set({ stamp, data: null });
          return;
        }
        const data = decode(await r.json());
        if (!a.signal.aborted) set({ stamp, data });
      } catch {
        if (initial && !a.signal.aborted) set({ stamp, data: null });
      } finally {
        reading = false;
      }
    }
    void read(true);
    const timer = pollMs ? setInterval(() => void read(false), pollMs) : undefined;
    return () => {
      a.abort();
      if (timer !== undefined) clearInterval(timer);
    };
  }, [path, stamp, decode, pollMs]);
  const result = state?.stamp === stamp ? state : null;
  return {
    data: result?.data ?? null,
    failed: result !== null && result.data === null,
    loading: !result,
    reload: () => refresh((n) => n + 1),
  };
}
