import type { EventStore } from "../domain/CEETournamentEvent";
import { makeCEEEventStore } from "./CEEPrivateEventStore";
import { validCEEPrivateClueKeys } from "../domain/CEEPrivateCluePolicy";
import type { CEETournamentClueKey } from "../shared/CEETournamentClues";
import { validCEEPrivateTeamNames } from "../domain/CEEPrivateTeamNames";
import { CEEPrivateMatchRuntimeStore } from "./CEEPrivateMatchRuntimeStore";

export type CEEPrivateMatchRequestedRole = "player" | "referee" | "capture";

export interface CEEPrivateMatchApplication {
  readonly applicationId: string;
  readonly userId: string;
  readonly label: string;
  readonly status: "pending" | "approved" | "rejected" | "revoked";
  readonly requestedRole?: CEEPrivateMatchRequestedRole;
  readonly seatId?: string;
  readonly teamId?: string;
}

export interface CEEPrivateMatchProvisionRecord {
  readonly matchId: string;
  readonly roomId: string;
  readonly ownerUserId: string;
  readonly title: string;
  readonly startAt: number;
  readonly endAt: number;
  readonly timeZone: string;
  readonly mode: "duel" | "teamQualifier" | "individualQualifier";
  readonly teamCount: number;
  readonly teamNames?: readonly string[];
  readonly clueKeys?: readonly CEETournamentClueKey[];
  readonly seatLimit: number;
  readonly revision: number;
  readonly sealed: boolean;
  readonly applications: readonly CEEPrivateMatchApplication[];
}

export interface CEEPrivateMatchProvisionStore {
  readonly events?: EventStore;
  create(record: CEEPrivateMatchProvisionRecord): boolean;
  read(matchId: string): CEEPrivateMatchProvisionRecord | null;
  compareReplace(
    matchId: string,
    expectedRevision: number,
    next: CEEPrivateMatchProvisionRecord,
    reassignApplicationId?: string
  ): boolean;
}

const recordKeys = [
  "matchId",
  "roomId",
  "ownerUserId",
  "title",
  "startAt",
  "endAt",
  "timeZone",
  "mode",
  "teamCount",
  "seatLimit",
  "revision",
  "sealed",
  "applications",
];
const applicationKeys = [
  "applicationId",
  "userId",
  "label",
  "status",
  "seatId",
  "teamId",
  "requestedRole",
];
const immutableKeys = [
  "matchId",
  "roomId",
  "ownerUserId",
  "title",
  "startAt",
  "endAt",
  "timeZone",
  "mode",
  "seatLimit",
] as const;

function isText(value: unknown, size: number): value is string {
  return (
    typeof value === "string" && value.length > 0 && value.length <= size && value === value.trim()
  );
}

function integer(value: unknown, min: number, max = Number.MAX_SAFE_INTEGER): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
}

function validTimezone(value: unknown): boolean {
  if (!isText(value, 100) || !/^[A-Za-z][A-Za-z0-9_+/-]*$/u.test(value)) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

function recordObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validMode(value: Record<string, unknown>): boolean {
  switch (value.mode) {
    case "duel":
      return value.teamCount === 2;
    case "individualQualifier":
      return value.teamCount === 0;
    case "teamQualifier":
      return integer(value.teamCount, 3, 12);
    default:
      return false;
  }
}

function validApplication(value: unknown, teamCount: number): value is CEEPrivateMatchApplication {
  if (
    !recordObject(value) ||
    Object.keys(value).some((key) => !applicationKeys.includes(key)) ||
    !isText(value.applicationId, 128) ||
    !isText(value.userId, 128) ||
    !isText(value.label, 100)
  )
    return false;
  const role = Object.hasOwn(value, "requestedRole") ? value.requestedRole : "player";
  if (role !== "player" && role !== "referee" && role !== "capture") return false;
  if (role !== "player") {
    return (
      (value.status === "pending" ||
        value.status === "rejected" ||
        value.status === "approved" ||
        value.status === "revoked") &&
      !Object.hasOwn(value, "seatId") &&
      !Object.hasOwn(value, "teamId")
    );
  }
  if (value.status === "pending" || value.status === "rejected")
    return !Object.hasOwn(value, "seatId") && !Object.hasOwn(value, "teamId");
  if (value.status !== "approved" || !isText(value.seatId, 128)) return false;
  if (teamCount === 0) return !Object.hasOwn(value, "teamId");
  return (
    Array.from({ length: teamCount }, (_, index) => `team-${index + 1}`).includes(
      String(value.teamId)
    ) && typeof value.teamId === "string"
  );
}

function validApplications(entries: unknown[], owner: string, limit: number, teams: number) {
  const users = new Set([owner]);
  const applications = new Set<string>();
  const seats = new Set<string>();
  let approvedCapture = false;
  for (const entry of entries) {
    if (
      !validApplication(entry, teams) ||
      users.has(entry.userId) ||
      applications.has(entry.applicationId)
    )
      return false;
    users.add(entry.userId);
    applications.add(entry.applicationId);
    if (entry.requestedRole === "capture" && entry.status === "approved") {
      if (approvedCapture) return false;
      approvedCapture = true;
    }
    if (entry.seatId !== undefined) {
      if (seats.has(entry.seatId)) return false;
      seats.add(entry.seatId);
    }
  }
  return seats.size <= limit;
}

function validRecord(value: unknown): value is CEEPrivateMatchProvisionRecord {
  if (
    !recordObject(value) ||
    recordKeys.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some(
      (key) => key !== "teamNames" && key !== "clueKeys" && !recordKeys.includes(key)
    )
  )
    return false;
  return (
    isText(value.matchId, 128) &&
    isText(value.roomId, 128) &&
    isText(value.ownerUserId, 128) &&
    isText(value.title, 100) &&
    integer(value.revision, 0, Number.MAX_SAFE_INTEGER - 1) &&
    typeof value.sealed === "boolean" &&
    integer(value.startAt, 0, 8_640_000_000_000_000) &&
    integer(value.endAt, value.startAt + 1, 8_640_000_000_000_000) &&
    validTimezone(value.timeZone) &&
    validMode(value) &&
    (!Object.hasOwn(value, "clueKeys") || validCEEPrivateClueKeys(value.clueKeys)) &&
    typeof value.teamCount === "number" &&
    integer(value.seatLimit, 1, 128) &&
    value.teamCount <= value.seatLimit &&
    (!Object.hasOwn(value, "teamNames") ||
      validCEEPrivateTeamNames(value.teamNames, value.teamCount)) &&
    Array.isArray(value.applications) &&
    value.applications.length <= 256 &&
    validApplications(value.applications, value.ownerUserId, value.seatLimit, value.teamCount)
  );
}

function unchangedApplication(
  current: CEEPrivateMatchApplication,
  next: CEEPrivateMatchApplication,
  reassignApplicationId?: string
): boolean {
  if (
    current.userId !== next.userId ||
    current.label !== next.label ||
    (current.requestedRole ?? "player") !== (next.requestedRole ?? "player")
  )
    return false;
  if (next.status === "revoked" && current.status !== "revoked") {
    return (
      current.status === "approved" &&
      current.requestedRole !== undefined &&
      current.requestedRole !== "player"
    );
  }
  return (
    current.status === "pending" ||
    (current.status === next.status &&
      current.seatId === next.seatId &&
      (current.teamId === next.teamId ||
        (current.applicationId === reassignApplicationId &&
          current.status === "approved" &&
          !!current.seatId)))
  );
}

function validTransition(
  current: CEEPrivateMatchProvisionRecord,
  next: CEEPrivateMatchProvisionRecord,
  reassignApplicationId?: string
): boolean {
  if (
    current.sealed ||
    (current.clueKeys !== undefined && next.clueKeys === undefined) ||
    (next.sealed && JSON.stringify(current.clueKeys) !== JSON.stringify(next.clueKeys)) ||
    next.teamCount < current.teamCount ||
    (next.teamCount !== current.teamCount && (!next.teamNames || next.sealed)) ||
    (current.teamNames !== undefined && next.teamNames === undefined) ||
    (next.sealed && JSON.stringify(current.teamNames) !== JSON.stringify(next.teamNames)) ||
    next.revision !== current.revision + 1 ||
    immutableKeys.some((key) => next[key] !== current[key])
  )
    return false;
  const byId = new Map(next.applications.map((entry) => [entry.applicationId, entry]));
  const oldIds = new Set(current.applications.map((entry) => entry.applicationId));
  return (
    current.applications.every((entry) => {
      const successor = byId.get(entry.applicationId);
      return (
        successor !== undefined &&
        unchangedApplication(entry, successor, next.sealed ? undefined : reassignApplicationId)
      );
    }) &&
    next.applications.every(
      (entry) => oldIds.has(entry.applicationId) || entry.status === "pending"
    )
  );
}

function encode(record: CEEPrivateMatchProvisionRecord): string {
  const version =
    record.clueKeys !== undefined
      ? 4
      : record.teamNames !== undefined
        ? 3
        : record.applications.some((entry) => entry.requestedRole !== undefined)
          ? 2
          : 1;
  return JSON.stringify({ version, matchId: record.matchId, provision: record });
}

/** Dedicated private provision database, separate from gameplay/checkpoints. */
export function createCEEPrivateMatchProvisionStore(
  path: string
): CEEPrivateMatchProvisionStore & { close(): void } {
  const store = new CEEPrivateMatchRuntimeStore({ path, create: true, provision: true });
  const read = (matchId: string): CEEPrivateMatchProvisionRecord | null => {
    const row = store.read(matchId);
    if (!row) return null;
    const data: unknown = JSON.parse(row.snapshotJson);
    if (
      !recordObject(data) ||
      Object.keys(data).length !== 3 ||
      (data.version !== 1 && data.version !== 2 && data.version !== 3 && data.version !== 4) ||
      row.generation !== 1 ||
      !validRecord(data.provision) ||
      data.provision.matchId !== matchId ||
      (data.version === 4) !== (data.provision.clueKeys !== undefined) ||
      (data.version !== 4 && (data.version === 3) !== (data.provision.teamNames !== undefined)) ||
      data.provision.revision !== row.revision - 1 ||
      (data.version === 1 &&
        data.provision.applications.some((entry) => entry.requestedRole !== undefined))
    )
      throw new Error("Invalid private competition provision");
    return data.provision;
  };
  return {
    events: makeCEEEventStore(store, read, (room) => {
      if (!validRecord(room)) throw new Error("Invalid event room roster");
      return encode(room);
    }),
    create(record) {
      if (
        !validRecord(record) ||
        record.revision !== 0 ||
        record.sealed ||
        record.applications.length
      )
        return false;
      return store.initialize(record.matchId, encode(record)).ok;
    },
    read,
    compareReplace(matchId, expectedRevision, next, reassignApplicationId) {
      if (!validRecord(next) || !integer(expectedRevision, 0) || next.matchId !== matchId)
        return false;
      const current = read(matchId);
      if (
        current?.revision !== expectedRevision ||
        !validTransition(current, next, reassignApplicationId)
      )
        return false;
      return store.save(matchId, {
        generation: 1,
        expectedRevision: expectedRevision + 1,
        snapshotJson: encode(next),
      }).ok;
    },
    close() {
      store.close();
    },
  };
}
