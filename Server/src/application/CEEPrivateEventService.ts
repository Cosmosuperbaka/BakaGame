import { validCEEPrivateClueKeys } from "../domain/CEEPrivateCluePolicy";
import {
  eventIdentifier,
  eventNames,
  eventTeamId,
  eventText,
  type CEETournamentEventRecord as Event,
  type EventMember,
  type EventRoom,
} from "../domain/CEETournamentEvent";
import type {
  CEEPrivateMatchProvisionStore,
  CEEPrivateMatchProvisionRecord as Match,
} from "../infrastructure/CEEPrivateMatchProvisionStore";
import type { AccountService } from "./AccountService";
const shape = (v: unknown, req: string[], opt: string[] = []): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  req.every((k) => Object.hasOwn(v, k)) &&
  Object.keys(v).every((k) => req.includes(k) || opt.includes(k));
const uuid = () => crypto.randomUUID();
const arrayIds = (v: unknown, cap: number): v is string[] =>
  Array.isArray(v) && v.length <= cap && v.every(eventIdentifier) && new Set(v).size === v.length;
const byTeams = (e: Event) => e.teamNames.map((label, i) => ({ id: eventTeamId(i), label }));
const publicMember = (m: EventMember) => ({
  applicationId: m.applicationId,
  label: m.label,
  status: m.status,
  ...(m.teamId ? { teamId: m.teamId } : {}),
});
function role(e: Event, user: string) {
  return e.ownerUserId === user
    ? ("owner" as const)
    : e.members.find((m) => m.userId === user)?.status === "approved"
      ? ("player" as const)
      : e.members.some((m) => m.userId === user)
        ? ("applicant" as const)
        : null;
}
export interface CEETournamentEventView {
  eventId: string;
  title: string;
  role: "owner" | "player" | "applicant";
  teams: { id: string; label: string }[];
  rooms: Omit<EventRoom, "applicationIds">[];
  revision?: number;
  applications?: ReturnType<typeof publicMember>[];
  own?: ReturnType<typeof publicMember>;
}
function view(e: Event, user: string): CEETournamentEventView | null {
  const r = role(e, user);
  if (!r) return null;
  const own = e.members.find((m) => m.userId === user);
  const owner = r === "owner";
  return {
    eventId: e.eventId,
    title: e.title,
    role: r,
    teams: r !== "applicant" ? byTeams(e) : [],
    rooms: e.rooms
      .filter(
        (room) =>
          owner || (r === "player" && !!own && room.applicationIds.includes(own.applicationId))
      )
      .map(({ applicationIds: _, ...publicRoom }) => publicRoom),
    ...(owner
      ? { revision: e.revision, applications: e.members.map(publicMember) }
      : own
        ? { own: publicMember(own) }
        : {}),
  };
}
type Options = {
  accounts: Pick<AccountService, "currentUserId">;
  store: CEEPrivateMatchProvisionStore;
  mayCreate: (id: string) => boolean | Promise<boolean>;
  now?: () => number;
};
function readEventRoomInput(input: unknown, now: () => number) {
  if (
    !shape(
      input,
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
      ["clueKeys"]
    ) ||
    (input.clueKeys !== undefined && !validCEEPrivateClueKeys(input.clueKeys)) ||
    !eventText(input.title, 80) ||
    !eventText(input.timeZone, 64) ||
    !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/u.test(input.timeZone) ||
    !Number.isSafeInteger(input.startAt) ||
    !Number.isSafeInteger(input.endAt) ||
    typeof input.startAt !== "number" ||
    typeof input.endAt !== "number" ||
    input.startAt < 0 ||
    input.endAt <= input.startAt ||
    input.endAt - input.startAt > 365 * 86400_000 ||
    input.endAt > 8_640_000_000_000_000 ||
    input.endAt <= now() ||
    !arrayIds(input.applicationIds, 72) ||
    !arrayIds(input.teamIds, 12)
  )
    return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: input.timeZone });
  } catch {
    return null;
  }
  return {
    expectedRevision: input.expectedRevision,
    title: input.title,
    timeZone: input.timeZone,
    startAt: input.startAt,
    endAt: input.endAt,
    mode: input.mode,
    teamIds: input.teamIds,
    applicationIds: input.applicationIds,
    clueKeys: input.clueKeys,
  };
}
function selectEventRoomSeats(
  e: Event,
  mode: Match["mode"],
  teamIds: string[],
  applicationIds: string[]
) {
  const names = new Map(byTeams(e).map((t) => [t.id, t.label]));
  if (teamIds.some((id) => !names.has(id))) return null;
  const members = applicationIds.map((id) => e.members.find((m) => m.applicationId === id));
  const seats: Match["applications"][number][] = [];
  for (const m of members) {
    if (!m || m.status !== "approved") return null;
    const n = m.teamId ? teamIds.indexOf(m.teamId) : -1;
    if (mode !== "individualQualifier" && n < 0) return null;
    seats.push({
      userId: m.userId,
      applicationId: uuid(),
      label: m.label,
      status: "approved",
      seatId: uuid(),
      ...(mode !== "individualQualifier" ? { teamId: eventTeamId(n) } : {}),
    });
  }
  if (teamIds.some((_, i) => !seats.some((s) => s.teamId === eventTeamId(i)))) return null;
  return { seats, teamNames: teamIds.map((id) => names.get(id)!) };
}

export class CEEPrivateEventService {
  constructor(private readonly eventOptions: Options) {}
  private actor(h: Headers) {
    return this.eventOptions.accounts.currentUserId(h);
  }
  private get records() {
    const db = this.eventOptions.store.events;
    if (!db) throw new Error("Event directory unavailable");
    return db;
  }
  async listEvents(headers: Headers) {
    const actor = await this.actor(headers);
    if (!actor) return null;
    return {
      canCreate: await this.eventOptions.mayCreate(actor),
      events: this.records.list(actor).flatMap((e) => {
        const r = role(e, actor);
        return r ? [{ eventId: e.eventId, title: e.title, role: r }] : [];
      }),
    };
  }
  async readEvent(headers: Headers, eventId: string) {
    const actor = await this.actor(headers);
    if (!actor || !eventIdentifier(eventId)) return null;
    const e = this.records.read(eventId);
    return e ? view(e, actor) : null;
  }
  async createEvent(headers: Headers, input: unknown) {
    const actor = await this.actor(headers);
    if (
      !actor ||
      !(await this.eventOptions.mayCreate(actor)) ||
      !shape(input, ["title", "teamNames"]) ||
      !eventText(input.title, 80) ||
      !eventNames(input.teamNames)
    )
      return null;
    const e: Event = {
      eventId: uuid(),
      ownerUserId: actor,
      title: input.title,
      teamNames: [...input.teamNames],
      rooms: [],
      members: [],
      revision: 0,
    };
    return this.records.create(e) ? view(e, actor) : null;
  }
  async applyEvent(headers: Headers, eventId: string, input: unknown) {
    const actor = await this.actor(headers);
    if (
      !actor ||
      !eventIdentifier(eventId) ||
      !shape(input, ["label"]) ||
      !eventText(input.label, 48)
    )
      return null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const e = this.records.read(eventId);
      if (!e || e.ownerUserId === actor) return null;
      if (e.members.some((m) => m.userId === actor)) return view(e, actor);
      if (e.members.length >= 240) return null;
      const next: Event = {
        ...e,
        revision: e.revision + 1,
        members: [
          ...e.members,
          { applicationId: uuid(), label: input.label, status: "pending", userId: actor },
        ],
      };
      if (this.records.replace(next, e.revision)) return view(next, actor);
    }
    return null;
  }
  private async owner(h: Headers, id: string, revision: unknown) {
    const actor = await this.actor(h);
    if (!actor || !eventIdentifier(id) || !Number.isSafeInteger(revision)) return null;
    const e = this.records.read(id);
    return e?.ownerUserId === actor && e.revision === revision ? e : null;
  }
  async reviewEvent(headers: Headers, eventId: string, input: unknown) {
    if (
      !shape(input, ["applicationId", "expectedRevision"], ["teamId"]) ||
      !eventIdentifier(input.applicationId)
    )
      return null;
    const e = await this.owner(headers, eventId, input.expectedRevision);
    if (!e) return null;
    const team = input.teamId;
    if (team !== undefined && (typeof team !== "string" || !byTeams(e).some((t) => t.id === team)))
      return null;
    const prior = e.members.find((m) => m.applicationId === input.applicationId);
    if (!prior) return null;
    const { teamId: _, ...same } = prior;
    const member: EventMember = {
      ...same,
      status: "approved",
      ...(typeof team === "string" ? { teamId: team } : {}),
    };
    const next = {
      ...e,
      revision: e.revision + 1,
      members: e.members.map((m) => (m === prior ? member : m)),
    };
    return this.records.replace(next, e.revision) ? view(next, e.ownerUserId) : null;
  }
  async updateEventTeams(headers: Headers, eventId: string, input: unknown) {
    if (!shape(input, ["teamNames", "expectedRevision"]) || !eventNames(input.teamNames))
      return null;
    const e = await this.owner(headers, eventId, input.expectedRevision);
    if (!e || input.teamNames.length < e.teamNames.length) return null;
    const next = { ...e, revision: e.revision + 1, teamNames: [...input.teamNames] };
    return this.records.replace(next, e.revision) ? view(next, e.ownerUserId) : null;
  }
  async createEventRoom(headers: Headers, eventId: string, raw: unknown) {
    const input = readEventRoomInput(raw, this.eventOptions.now ?? Date.now);
    if (!input) return null;
    const e = await this.owner(headers, eventId, input.expectedRevision);
    if (!e || e.rooms.length >= 128) return null;
    const { mode, teamIds, applicationIds } = input;
    if (mode !== "duel" && mode !== "teamQualifier" && mode !== "individualQualifier") return null;
    if (
      applicationIds.length < (mode === "duel" ? 2 : 3) ||
      (mode === "duel" && teamIds.length !== 2) ||
      (mode === "teamQualifier" && teamIds.length < 3) ||
      (mode === "individualQualifier" && teamIds.length !== 0)
    )
      return null;
    const selected = selectEventRoomSeats(e, mode, teamIds, applicationIds);
    if (!selected) return null;
    const { seats, teamNames } = selected;
    const room: Match = {
      matchId: uuid(),
      roomId: uuid(),
      revision: 0,
      sealed: true,
      ownerUserId: e.ownerUserId,
      title: input.title,
      startAt: input.startAt,
      endAt: input.endAt,
      timeZone: input.timeZone,
      mode,
      teamCount: teamIds.length,
      ...(input.clueKeys !== undefined ? { clueKeys: [...input.clueKeys] } : {}),
      teamNames,
      seatLimit: seats.length,
      applications: seats,
    };
    const next = {
      ...e,
      revision: e.revision + 1,
      rooms: [...e.rooms, safeRoom(room, applicationIds)],
    };
    return this.records.bindNew(next, e.revision, room) ? view(next, e.ownerUserId) : null;
  }
  async eventForAuthorizedRoom(headers: Headers, matchId: string) {
    const actor = await this.actor(headers);
    if (!actor || !eventIdentifier(matchId)) return null;
    const id = this.records.linked(matchId);
    const e = id && this.records.read(id);
    if (!e || !view(e, actor)?.rooms.some((r) => r.matchId === matchId)) return null;
    return { eventId: e.eventId, title: e.title };
  }
  async importExistingEvent(headers: Headers, matchId: string) {
    const actor = await this.actor(headers);
    if (!actor || !eventIdentifier(matchId)) return null;
    const match = this.eventOptions.store.read(matchId);
    if (!match?.sealed || match.ownerUserId !== actor) return null;
    const original = this.records.linked(matchId);
    if (original) return this.readEvent(headers, original);
    const players = match.applications.filter(
      (m) => m.status === "approved" && (m.requestedRole ?? "player") === "player"
    );
    const e: Event = {
      eventId: uuid(),
      revision: 0,
      title: match.title,
      ownerUserId: actor,
      teamNames: match.teamNames
        ? [...match.teamNames]
        : Array.from({ length: match.teamCount }, (_, i) =>
            match.mode === "duel" ? (i === 0 ? "A 队" : "B 队") : "队伍 " + (i + 1)
          ),
      members: players.map((m) => ({
        userId: m.userId,
        applicationId: uuid(),
        label: m.label,
        status: "approved",
        ...(m.teamId ? { teamId: m.teamId } : {}),
      })),
      rooms: [],
    };
    e.rooms.push(
      safeRoom(
        match,
        e.members.map((m) => m.applicationId)
      )
    );
    if (this.records.importLegacy(e, match)) return view(e, actor);
    const existing = this.records.linked(matchId);
    return existing ? this.readEvent(headers, existing) : null;
  }
}
function safeRoom(m: Match, applicationIds: string[]): EventRoom {
  return {
    matchId: m.matchId,
    title: m.title,
    mode: m.mode,
    startAt: m.startAt,
    endAt: m.endAt,
    timeZone: m.timeZone,
    applicationIds: [...applicationIds],
  };
}
