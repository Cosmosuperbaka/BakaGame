import { createHash } from "node:crypto";
import type { CEEDuelRules } from "../domain/CEEMatchDuel";
import { createCEEMatchRoster, type CEEMatchRosterManifest } from "../domain/CEEMatchRoster";
import type {
  CEEPrivateMatchProvisionRecord,
  CEEPrivateMatchProvisionStore,
} from "../infrastructure/CEEPrivateMatchProvisionStore";
import type { AccountService } from "./AccountService";
import { CEEPrivateMatchAccess } from "./CEEPrivateMatchAccess";
import { CEEPrivateMatchRoom } from "./CEEPrivateMatchRoom";
import { CEEPrivateMatchRuntime } from "./CEEPrivateMatchRuntime";

type Mode = "duel" | "teamQualifier" | "individualQualifier";
type Application = CEEPrivateMatchProvisionRecord["applications"][number];
type NativeOptions = ConstructorParameters<typeof CEEPrivateMatchRuntime>[0];
export type ProvisionedRuntimeOptions = Omit<
  NativeOptions,
  | "matchId"
  | "roomId"
  | "access"
  | "seats"
  | "startAt"
  | "endAt"
  | "duel"
  | "qualifier"
  | "checkpoint"
  | "fixedCaptureUserId"
> & {
  checkpoint?: Omit<NonNullable<NativeOptions["checkpoint"]>, "rosterVersion">;
  duelRules?: Partial<CEEDuelRules>;
  qualifierRules?: NonNullable<NativeOptions["qualifier"]>;
};
interface Creation {
  title: string;
  startAt: number;
  endAt: number;
  timeZone: string;
  mode: Mode;
  seatLimit: number;
  teamCount: number;
}

const MS_DAY = 86_400_000;
const MAX_APPLICATIONS = 240;
const identifier = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
const text = (value: unknown, max: number): value is string =>
  typeof value === "string" &&
  value.trim() === value &&
  value.length > 0 &&
  value.length <= max &&
  Array.from(value).every(
    (character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127
  );
const integer = (value: unknown, min: number, max: number): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max;
const shape = (
  value: unknown,
  required: readonly string[],
  optional: readonly string[] = []
): value is Record<string, unknown> =>
  !!value &&
  typeof value === "object" &&
  !Array.isArray(value) &&
  required.every((key) => Object.hasOwn(value, key)) &&
  Object.keys(value).every((key) => required.includes(key) || optional.includes(key));

function readCreation(input: unknown, now: number): Creation | null {
  if (!shape(input, ["title", "startAt", "endAt", "timeZone", "mode", "seatLimit"], ["teamCount"]))
    return null;
  const { title, startAt, endAt, timeZone, mode, seatLimit } = input;
  if (
    !text(title, 80) ||
    !integer(startAt, 0, Number.MAX_SAFE_INTEGER - 300_000) ||
    !integer(endAt, 0, Number.MAX_SAFE_INTEGER - 300_000) ||
    endAt <= startAt ||
    endAt <= now ||
    endAt - startAt > 365 * MS_DAY ||
    !text(timeZone, 64) ||
    !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+.-]+)+)$/u.test(timeZone) ||
    (mode !== "duel" && mode !== "teamQualifier" && mode !== "individualQualifier") ||
    !integer(seatLimit, 2, 72)
  )
    return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    return null;
  }
  const teamCount = input.teamCount ?? (mode === "duel" ? 2 : mode === "teamQualifier" ? 3 : 0);
  if (
    !integer(teamCount, 0, 12) ||
    teamCount > seatLimit ||
    (mode === "duel" && teamCount !== 2) ||
    (mode === "teamQualifier" && teamCount < 3) ||
    (mode === "individualQualifier" && (teamCount !== 0 || seatLimit < 3))
  )
    return null;
  return { title, startAt, endAt, timeZone, mode, seatLimit, teamCount };
}

const teamsFor = (match: Pick<CEEPrivateMatchProvisionRecord, "teamCount">) =>
  Array.from({ length: match.teamCount }, (_, i) => `team-${i + 1}`);

const publicMatch = (match: CEEPrivateMatchProvisionRecord) => ({
  matchId: match.matchId,
  title: match.title,
  startAt: match.startAt,
  endAt: match.endAt,
  timeZone: match.timeZone,
  mode: match.mode,
  seatLimit: match.seatLimit,
  sealed: match.sealed,
});
const roleFor = (application: Application) => application.requestedRole ?? "player";
const approvedPlayers = (match: CEEPrivateMatchProvisionRecord) =>
  match.applications.filter((item) => item.status === "approved" && roleFor(item) === "player");
const approvedCapture = (match: CEEPrivateMatchProvisionRecord) =>
  match.applications.find((item) => item.status === "approved" && roleFor(item) === "capture");
const safeApplication = ({
  applicationId,
  label,
  status,
  seatId,
  teamId,
  requestedRole,
}: Application) => ({
  applicationId,
  label,
  status,
  ...(requestedRole ? { requestedRole } : {}),
  ...(status === "approved" && seatId ? { seatId, ...(teamId ? { teamId } : {}) } : {}),
});
const ownerView = (match: CEEPrivateMatchProvisionRecord) => ({
  ...publicMatch(match),
  revision: match.revision,
  teamIds: teamsFor(match),
  applications: match.applications.map(safeApplication),
});
const applicantView = (match: CEEPrivateMatchProvisionRecord, userId: string, now: number) => {
  const item = match.applications.find((row) => row.userId === userId);
  return {
    ...publicMatch(match),
    accepting: !match.sealed && match.endAt > now && match.applications.length < MAX_APPLICATIONS,
    application: item ? safeApplication(item) : null,
  };
};

function sealedManifest(match: CEEPrivateMatchProvisionRecord): CEEMatchRosterManifest {
  if (!match.sealed) throw new Error("Unsealed competition has no native roster");
  const seats = approvedPlayers(match);
  if (
    seats.length !== match.seatLimit ||
    teamsFor(match).some((id) => !seats.some(({ teamId }) => teamId === id)) ||
    seats.some(
      ({ seatId, teamId }) =>
        !seatId ||
        (match.teamCount === 0 ? teamId !== undefined : !teamsFor(match).includes(teamId ?? ""))
    )
  )
    throw new Error("Sealed competition roster is invalid");
  return {
    matchId: match.matchId,
    ownerUserId: match.ownerUserId,
    refereeUserIds: match.applications
      .filter((item) => item.status === "approved" && roleFor(item) === "referee")
      .map(({ userId }) => userId),
    entrants: seats.map(({ userId, seatId, teamId }) => ({
      userId,
      seatId: seatId!,
      ...(teamId ? { teamId } : {}),
    })),
  };
}

/** Private organizer-led enrollment. Public rooms and ordinary login remain independent. */
export class CEEPrivateMatchProvisionService {
  readonly access: CEEPrivateMatchAccess;
  readonly entry: CEEPrivateMatchRoom;
  private readonly now: () => number;

  constructor(
    private readonly options: {
      accounts: Pick<AccountService, "currentUserId">;
      store: CEEPrivateMatchProvisionStore;
      mayCreate: (userId: string) => boolean | Promise<boolean>;
      now?: () => number;
    }
  ) {
    this.now = options.now ?? Date.now;
    this.access = new CEEPrivateMatchAccess(options.accounts, (matchId) => {
      const record = this.readRecord(matchId);
      return record?.sealed ? createCEEMatchRoster(sealedManifest(record)) : null;
    });
    this.entry = new CEEPrivateMatchRoom(this.access, (matchId) => {
      const record = this.readRecord(matchId);
      if (!record?.sealed) return null;
      const now = this.now();
      return {
        matchId,
        roomId: record.roomId,
        phase: now < record.startAt ? "before" : now < record.endAt ? "open" : "archive",
      };
    });
  }

  private readRecord(matchId: string) {
    if (!identifier(matchId)) return null;
    return this.options.store.read(matchId) ?? null;
  }

  async create(headers: Headers, input: unknown) {
    const userId = await this.options.accounts.currentUserId(headers);
    if (!userId || !(await this.options.mayCreate(userId))) return null;
    const details = readCreation(input, this.now());
    if (!details) return null;
    const record: CEEPrivateMatchProvisionRecord = {
      ...details,
      matchId: crypto.randomUUID(),
      roomId: crypto.randomUUID(),
      ownerUserId: userId,
      revision: 0,
      sealed: false,
      applications: [],
    };
    return this.options.store.create(record) ? ownerView(record) : null;
  }

  async readOwner(headers: Headers, matchId: string) {
    const userId = await this.options.accounts.currentUserId(headers);
    const match = userId && this.readRecord(matchId);
    return match && match.ownerUserId === userId ? ownerView(match) : null;
  }

  async readOwn(headers: Headers, matchId: string) {
    const userId = await this.options.accounts.currentUserId(headers);
    const match = userId && this.readRecord(matchId);
    return match && match.ownerUserId !== userId ? applicantView(match, userId, this.now()) : null;
  }

  async apply(headers: Headers, matchId: string, input: unknown) {
    const userId = await this.options.accounts.currentUserId(headers);
    if (!userId || !shape(input, ["label"], ["requestedRole"]) || !text(input.label, 48))
      return null;
    const requestedRole = Object.hasOwn(input, "requestedRole") ? input.requestedRole : "player";
    if (requestedRole !== "player" && requestedRole !== "referee" && requestedRole !== "capture")
      return null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const match = this.readRecord(matchId);
      if (!match || match.ownerUserId === userId) return null;
      const existing = match.applications.find((item) => item.userId === userId);
      if (existing)
        return roleFor(existing) === requestedRole
          ? applicantView(match, userId, this.now())
          : null;
      if (
        match.sealed ||
        match.endAt <= this.now() ||
        match.applications.length >= MAX_APPLICATIONS
      )
        return null;
      const next: CEEPrivateMatchProvisionRecord = {
        ...match,
        revision: match.revision + 1,
        applications: [
          ...match.applications,
          {
            applicationId: crypto.randomUUID(),
            userId,
            label: input.label,
            status: "pending",
            ...(Object.hasOwn(input, "requestedRole") ? { requestedRole } : {}),
          },
        ],
      };
      if (this.options.store.compareReplace(matchId, match.revision, next))
        return applicantView(next, userId, this.now());
    }
    return null;
  }

  async review(headers: Headers, matchId: string, input: unknown) {
    const userId = await this.options.accounts.currentUserId(headers);
    if (
      !userId ||
      !shape(input, ["applicationId", "decision", "expectedRevision"], ["teamId"]) ||
      !identifier(input.applicationId) ||
      (input.decision !== "approve" &&
        input.decision !== "reject" &&
        input.decision !== "revoke") ||
      !integer(input.expectedRevision, 0, Number.MAX_SAFE_INTEGER - 1)
    )
      return null;
    const match = this.readRecord(matchId);
    if (
      !match ||
      match.ownerUserId !== userId ||
      match.sealed ||
      match.endAt <= this.now() ||
      match.revision !== input.expectedRevision
    )
      return null;
    const previous = match.applications.find(
      ({ applicationId }) => applicationId === input.applicationId
    );
    if (!previous) return null;
    const role = roleFor(previous);
    const teamId = input.teamId;
    let decided: Application;
    if (input.decision === "revoke") {
      if (role === "player" || previous.status !== "approved" || teamId !== undefined) return null;
      decided = { ...previous, status: "revoked" };
    } else {
      if (previous.status !== "pending") return null;
      if (input.decision === "reject") {
        if (teamId !== undefined) return null;
        decided = { ...previous, status: "rejected" };
      } else if (role === "player") {
        if (
          approvedPlayers(match).length >= match.seatLimit ||
          (match.teamCount === 0
            ? teamId !== undefined
            : typeof teamId !== "string" || !teamsFor(match).includes(teamId))
        )
          return null;
        decided = {
          ...previous,
          status: "approved",
          seatId: crypto.randomUUID(),
          ...(typeof teamId === "string" ? { teamId } : {}),
        };
      } else {
        if (teamId !== undefined || (role === "capture" && approvedCapture(match))) return null;
        decided = { ...previous, status: "approved" };
      }
    }
    const next = {
      ...match,
      revision: match.revision + 1,
      applications: match.applications.map((item) =>
        item.applicationId === previous.applicationId ? decided : item
      ),
    };
    return this.options.store.compareReplace(matchId, match.revision, next)
      ? ownerView(next)
      : null;
  }

  async seal(headers: Headers, matchId: string, expectedRevision: number) {
    const userId = await this.options.accounts.currentUserId(headers);
    const match = userId && this.readRecord(matchId);
    if (
      !match ||
      match.ownerUserId !== userId ||
      match.sealed ||
      match.endAt <= this.now() ||
      match.revision !== expectedRevision
    )
      return null;
    if (
      approvedPlayers(match).length !== match.seatLimit ||
      teamsFor(match).some((id) => !approvedPlayers(match).some(({ teamId }) => teamId === id))
    )
      return null;
    const next = { ...match, sealed: true, revision: match.revision + 1 };
    createCEEMatchRoster(sealedManifest(next));
    return this.options.store.compareReplace(matchId, match.revision, next)
      ? ownerView(next)
      : null;
  }

  /** Capture has its own read-only route, not a native-room roster grant. */
  async canReadApprovedCapture(headers: Headers, matchId: string): Promise<boolean> {
    const userId = await this.options.accounts.currentUserId(headers);
    if (!userId) return false;
    const match = this.readRecord(matchId);
    return !!match?.sealed && approvedCapture(match)?.userId === userId;
  }

  /** Authenticated stable capture candidate, before any gameplay store lookup. */
  async approvedCaptureForProduction(headers: Headers, matchId: string) {
    const userId = await this.options.accounts.currentUserId(headers);
    if (!userId) return null;
    const match = this.readRecord(matchId);
    const actor = match?.sealed && this.now() < match.endAt ? approvedCapture(match) : undefined;
    return actor?.userId === userId ? { userId, selectionKey: actor.applicationId } : null;
  }

  /** Internal provisioning callback; transport must remove userId from browser responses. */
  captureCandidates(matchId: string) {
    const match = this.readRecord(matchId);
    const actor = match?.sealed ? approvedCapture(match) : undefined;
    return actor ? [{ key: actor.applicationId, label: actor.label, userId: actor.userId }] : [];
  }

  /** Trusted registry metadata: no entry before owner seals the approved participant roster. */
  isSealedForRuntime(matchId: string): boolean {
    return this.readRecord(matchId)?.sealed === true;
  }

  /** Only approved roster labels, already scoped to the sealed native seat. */
  approvedSeatLabels(matchId: string): ReadonlyMap<string, string> {
    const match = this.readRecord(matchId);
    return new Map(
      match?.sealed ? approvedPlayers(match).map(({ seatId, label }) => [seatId!, label]) : []
    );
  }

  /** Trusted composition only. Caller caches each runtime; browser packets cannot provision one. */
  createRuntime(matchId: string, setup: ProvisionedRuntimeOptions): CEEPrivateMatchRuntime | null {
    const match = this.readRecord(matchId);
    if (!match?.sealed) return null;
    const manifest = sealedManifest(match);
    const capture = approvedCapture(match);
    const fixedCaptureUserId = capture?.userId ?? null;
    const rosterVersion = createHash("sha256")
      .update(
        JSON.stringify(fixedCaptureUserId === null ? manifest : { manifest, fixedCaptureUserId })
      )
      .digest("hex");
    const labels = new Map(match.applications.map(({ userId, label }) => [userId, label]));
    const { duelRules, qualifierRules, checkpoint, ...native } = setup;
    return new CEEPrivateMatchRuntime({
      ...native,
      now: native.now ?? this.now,
      fixedCaptureUserId,
      access: this.access,
      matchId: match.matchId,
      roomId: match.roomId,
      startAt: match.startAt,
      endAt: match.endAt,
      seats: manifest.entrants.map((item) => ({ ...item, name: labels.get(item.userId)! })),
      ...(match.mode === "duel"
        ? {
            duel: { teams: ["team-1", "team-2"], rules: duelRules },
          }
        : { qualifier: qualifierRules ?? { questions: 1, matchPoint: 30 } }),
      ...(checkpoint ? { checkpoint: { ...checkpoint, rosterVersion } } : {}),
    });
  }
}
