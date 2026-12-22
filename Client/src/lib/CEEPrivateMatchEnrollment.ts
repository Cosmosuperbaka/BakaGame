import { useEffect, useState } from "react";
import { resolveServerUrl } from "@/lib/ServerEndpoint";
import { readNamedTeams, type NamedMatchTeam } from "@/lib/CEETournamentTeams";
import {
  readCompetitionClues,
  type CompetitionClueKey,
} from "@/lib/CEEPrivateCompetitionClueModel";

export const api = "/api/cee/organizer-matches";
export const privatePath = "/private-tools/cee/matches/";

export const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
export const safeId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/u.test(value);

export async function request(
  path: string,
  signal?: AbortSignal,
  body?: unknown
): Promise<unknown> {
  const response = await fetch(resolveServerUrl(path), {
    method: body === undefined ? "GET" : "POST",
    credentials: "include",
    cache: "no-store",
    signal,
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}
export function formText(form: FormData, field: string): string {
  const value = form.get(field);
  return typeof value === "string" ? value : "";
}
export function actionsPath(matchId: string) {
  return api + "/" + encodeURIComponent(matchId);
}
const statusText = {
  none: "尚未报名",
  pending: "待审核",
  approved: "已批准",
  rejected: "未获批准",
  revoked: "职务已撤销",
} as const;
type ApplicationStatus = keyof typeof statusText;
export type ApplicationRole = "player" | "referee" | "capture";
export type ApplicationDecision = "approve" | "reject" | "revoke" | "assign";
export const roleText = { player: "选手", referee: "裁判", capture: "主播" } as const;
function readRole(value: unknown): ApplicationRole | null {
  if (value === undefined) return "player";
  return value === "player" || value === "referee" || value === "capture" ? value : null;
}
export function roleStatus(status: ApplicationStatus, role: ApplicationRole) {
  if (role === "capture" && status === "approved") return "主播资格已审核";
  return role === "player" || status === "revoked" || status === "none"
    ? statusText[status]
    : { pending: "待任命", approved: "已任命", rejected: "未获任命" }[status];
}
export type ListedApplication = {
  id: string;
  label: string;
  status: ApplicationStatus;
  role: ApplicationRole;
  teamId?: string;
};
export type MatchSchedule = {
  title: string;
  startAt: number;
  endAt: number;
  timeZone: string;
};

function readSchedule(input: Record<string, unknown>): MatchSchedule | null {
  const { title, startAt, endAt, timeZone } = input;
  if (
    typeof title !== "string" ||
    typeof startAt !== "number" ||
    !Number.isFinite(+new Date(startAt)) ||
    typeof endAt !== "number" ||
    !Number.isFinite(+new Date(endAt)) ||
    endAt <= startAt ||
    typeof timeZone !== "string"
  )
    return null;
  try {
    new Intl.DateTimeFormat("zh-CN", { timeZone });
  } catch {
    return null;
  }
  return { title, startAt, endAt, timeZone };
}
export type Enrollment = MatchSchedule & {
  clueKeys?: CompetitionClueKey[];
  revision: number;
  sealed: boolean;
  seatLimit: number;
  teams: readonly NamedMatchTeam[];
  applications: readonly ListedApplication[];
};

function readStatus(value: unknown): ApplicationStatus | null {
  return typeof value === "string" && Object.hasOwn(statusText, value)
    ? (value as ApplicationStatus)
    : null;
}

export function readList(value: unknown): Enrollment | null {
  const input = asRecord(value);
  if (
    !input ||
    typeof input.title !== "string" ||
    typeof input.revision !== "number" ||
    !Number.isSafeInteger(input.revision) ||
    input.revision < 0 ||
    typeof input.sealed !== "boolean" ||
    typeof input.seatLimit !== "number" ||
    !Number.isSafeInteger(input.seatLimit) ||
    input.seatLimit < 2 ||
    !Array.isArray(input.applications) ||
    !Array.isArray(input.teamIds) ||
    !input.teamIds.every(safeId)
  )
    return null;
  const schedule = readSchedule(input);
  const teams = readNamedTeams(input.teamIds, input.teams);
  if (!schedule || !teams) return null;
  const clueKeys = readCompetitionClues(input.clueKeys);
  if (input.clueKeys !== undefined && !clueKeys) return null;
  const applications: ListedApplication[] = [];
  for (const raw of input.applications) {
    const row = asRecord(raw);
    const status = readStatus(row?.status);
    const role = readRole(row?.requestedRole);
    if (
      !row ||
      !safeId(row.applicationId) ||
      typeof row.label !== "string" ||
      !status ||
      !role ||
      status === "none"
    )
      return null;
    applications.push({
      id: row.applicationId,
      label: row.label,
      status,
      role,
      ...(safeId(row.teamId) ? { teamId: row.teamId } : {}),
    });
  }
  return {
    ...schedule,
    revision: input.revision,
    sealed: input.sealed,
    seatLimit: input.seatLimit,
    teams,
    ...(clueKeys ? { clueKeys } : {}),
    applications,
  };
}
export function decodeOwn(value: unknown):
  | (MatchSchedule & {
      status: ApplicationStatus;
      role: ApplicationRole;
      teamName?: string;
      ready: boolean;
      accepting: boolean;
    })
  | null {
  const input = asRecord(value);
  if (!input || typeof input.sealed !== "boolean" || typeof input.accepting !== "boolean")
    return null;
  const schedule = readSchedule(input);
  if (!schedule) return null;
  const application = asRecord(input.application);
  const status = input.application === null ? "none" : readStatus(application?.status);
  const role = readRole(application?.requestedRole);
  return status && role
    ? {
        ...schedule,
        status,
        role,
        ...(status === "approved" && role === "player" && typeof application?.teamName === "string"
          ? { teamName: application.teamName }
          : {}),
        ready: input.sealed && status === "approved",
        accepting: input.accepting && !input.sealed,
      }
    : null;
}
export function usePrivateLoad<T>(path: string, decode: (payload: unknown) => T | null) {
  const [result, setResult] = useState<{ data: T | null; cycle: number } | null>(null);
  const [cycle, reload] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void request(path, controller.signal)
      .then((value) => {
        const parsed = decode(value);
        if (!parsed) throw new Error("Invalid private enrollment response");
        if (!controller.signal.aborted) setResult({ data: parsed, cycle });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ data: null, cycle });
      });
    return () => controller.abort();
  }, [path, decode, cycle]);
  return {
    data: result?.cycle === cycle ? result.data : null,
    failure: result?.cycle === cycle && result.data === null,
    reload: () => reload((n) => n + 1),
  };
}
