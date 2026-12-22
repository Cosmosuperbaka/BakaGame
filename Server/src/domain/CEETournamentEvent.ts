import { projectEliminationStage, type EliminationStage } from "./CEETournamentBracket";
import type { CEEPrivateMatchProvisionRecord } from "../infrastructure/CEEPrivateMatchProvisionStore";

type Mode = CEEPrivateMatchProvisionRecord["mode"];
export interface EventMember {
  applicationId: string;
  userId: string;
  label: string;
  status: "pending" | "approved";
  teamId?: string;
}
export interface EventRoom {
  matchId: string;
  title: string;
  mode: Mode;
  startAt: number;
  endAt: number;
  timeZone: string;
  applicationIds: string[];
}
export interface CEETournamentEventRecord {
  eventId: string;
  title: string;
  ownerUserId: string;
  revision: number;
  teamNames: string[];
  members: EventMember[];
  rooms: EventRoom[];
  stage?: EliminationStage;
}
export const eventIdentifier = (v: unknown): v is string =>
  typeof v === "string" && /^[\w-]{1,100}$/u.test(v);
export const eventText = (v: unknown, max: number): v is string =>
  typeof v === "string" &&
  v.trim() === v &&
  !!v &&
  [...v].length <= max &&
  !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(v);
export const eventTeamId = (index: number) => "team-" + (index + 1);
export const eventNames = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length <= 72 &&
  v.every((n) => eventText(n, 32)) &&
  new Set(v.map((n) => n.normalize("NFKC").toLowerCase())).size === v.length;
export function validEvent(record: unknown): record is CEETournamentEventRecord {
  if (!record || typeof record !== "object") return false;
  const e = record as CEETournamentEventRecord;
  if (
    !eventIdentifier(e.eventId) ||
    !eventText(e.ownerUserId, 128) ||
    !eventText(e.title, 80) ||
    !Number.isSafeInteger(e.revision) ||
    e.revision < 0 ||
    !eventNames(e.teamNames) ||
    !Array.isArray(e.members) ||
    e.members.length > 240 ||
    !Array.isArray(e.rooms) ||
    e.rooms.length > 128
  )
    return false;
  const actors = new Set([e.ownerUserId]),
    ids = new Set<string>(),
    rooms = new Set<string>(),
    teams = new Set(e.teamNames.map((_, i) => eventTeamId(i)));
  for (const m of e.members) {
    if (
      !m ||
      !eventIdentifier(m.applicationId) ||
      !eventText(m.userId, 128) ||
      !eventText(m.label, 100) ||
      actors.has(m.userId) ||
      ids.has(m.applicationId) ||
      (m.status !== "approved" && m.status !== "pending") ||
      (m.teamId !== undefined && (m.status !== "approved" || !teams.has(m.teamId)))
    )
      return false;
    actors.add(m.userId);
    ids.add(m.applicationId);
  }
  for (const r of e.rooms) {
    if (
      !r ||
      !eventIdentifier(r.matchId) ||
      rooms.has(r.matchId) ||
      !eventText(r.title, 80) ||
      !(["duel", "teamQualifier", "individualQualifier"] as unknown[]).includes(r.mode) ||
      !Number.isSafeInteger(r.startAt) ||
      !Number.isSafeInteger(r.endAt) ||
      r.endAt <= r.startAt ||
      !eventText(r.timeZone, 100) ||
      !Array.isArray(r.applicationIds) ||
      r.applicationIds.length > 72 ||
      !r.applicationIds.every((a) => ids.has(a)) ||
      new Set(r.applicationIds).size !== r.applicationIds.length
    )
      return false;
    rooms.add(r.matchId);
  }
  if (e.stage !== undefined) {
    const projected = projectEliminationStage(e.stage);
    if (!projected || !projected.seeds.every((team) => teams.has(team))) return false;
    if (
      !e.stage.bindings.every((binding) =>
        e.rooms.some((room) => room.matchId === binding.matchId && room.mode === "duel")
      )
    )
      return false;
  }
  return true;
}
export interface EventStore {
  list(userId: string): CEETournamentEventRecord[];
  read(eventId: string): CEETournamentEventRecord | null;
  linked(matchId: string): string | null;
  create(event: CEETournamentEventRecord): boolean;
  replace(event: CEETournamentEventRecord, expected: number): boolean;
  bindNew(
    event: CEETournamentEventRecord,
    expected: number,
    room: CEEPrivateMatchProvisionRecord
  ): boolean;
  importLegacy(event: CEETournamentEventRecord, room: CEEPrivateMatchProvisionRecord): boolean;
}
