import {
  defaultTeamLabel,
  normalizedTeamNames,
  readNamedTeams,
  type NamedMatchTeam,
} from "@/lib/CEETournamentTeams";
import {
  CompetitionClueFields,
  EnrollmentClueEditor,
} from "@/components/cee/CEEPrivateCompetitionClues";
import {
  readCompetitionClues,
  newCompetitionClues,
  type CompetitionClueKey,
} from "@/lib/CEEPrivateCompetitionClueModel";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useParams } from "react-router";

import { CEEPrivateMatchBroadcastSource } from "@/components/cee/CEEPrivateMatchBroadcast";
import { CEEPrivateMatchRoleChoice } from "@/components/cee/CEEPrivateMatchStaff";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";

const api = "/api/cee/organizer-matches";
const privatePath = "/private-tools/cee/matches/";
const modes = {
  duel: "双队对抗",
  teamQualifier: "多队晋级赛",
  individualQualifier: "个人晋级赛",
} as const;
type Mode = keyof typeof modes;

const asRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const safeId = (value: unknown): value is string =>
  typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/u.test(value);

async function request(path: string, signal?: AbortSignal, body?: unknown): Promise<unknown> {
  const response = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    credentials: "same-origin",
    cache: "no-store",
    signal,
    ...(body === undefined
      ? {}
      : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.json();
}

function formText(form: FormData, field: string): string {
  const value = form.get(field);
  return typeof value === "string" ? value : "";
}

function actionsPath(matchId: string) {
  return api + "/" + encodeURIComponent(matchId);
}

function PrivateShell({
  title,
  section,
  children,
}: {
  title: string;
  section: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
      <header className="mb-7 border-b border-border pb-5">
        <Badge variant="outline">{section}</Badge>
        <h1 className="mt-2 text-3xl font-semibold">{title}</h1>
      </header>
      {children}
    </main>
  );
}

function FormField({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function Notice({ children }: { children: ReactNode }) {
  return children ? (
    <p role="status" className="text-sm text-muted-foreground">
      {children}
    </p>
  ) : null;
}

function TeamNameFields({
  names,
  onChange,
  disabled,
}: {
  names: string[];
  onChange: (i: number, value: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {names.map((label, i) => (
        <FormField key={i} id={"cee-team-name-" + i} label={`第 ${i + 1} 队名称`}>
          <Input
            id={"cee-team-name-" + i}
            value={label}
            disabled={disabled}
            required
            onChange={(e) => onChange(i, e.target.value)}
          />
        </FormField>
      ))}
    </div>
  );
}

export function CEEPrivateMatchCreatePage() {
  const [mode, setMode] = useState<Mode>("duel");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [created, setCreated] = useState<string | null>(null);
  const [clueKeys, setClueKeys] = useState<CompetitionClueKey[]>(() => [...newCompetitionClues]);
  const [count, setCount] = useState("3");
  const [labels, setLabels] = useState<string[]>([]);
  const teamCountForMode =
    mode === "duel"
      ? 2
      : mode === "teamQualifier"
        ? Math.max(0, Math.min(12, Math.floor(Number(count)) || 0))
        : 0;
  const names = Array.from(
    { length: teamCountForMode },
    (_, i) => labels[i] ?? defaultTeamLabel(i)
  );
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || created) return;
    const form = new FormData(event.currentTarget);
    const title = formText(form, "title").trim();
    const startAt = new Date(formText(form, "startAt"));
    const endAt = new Date(formText(form, "endAt"));
    const seatLimit = Number(formText(form, "seatLimit"));
    const teamCount = Number(formText(form, "teamCount"));
    if (!title || !Number.isFinite(+startAt) || !Number.isFinite(+endAt) || startAt >= endAt) {
      setNotice("请填写赛事名称，结束时间须晚于开始时间。");
      return;
    }
    const teamNames = normalizedTeamNames(names);
    if (!teamNames || names.length > seatLimit) {
      setNotice("队名不能留空、重复或超过 32 个字符，队伍数不能超过席位数。");
      return;
    }
    setPending(true);
    setNotice("");
    try {
      const result = asRecord(
        await request(api, undefined, {
          title,
          startAt: +startAt,
          endAt: +endAt,
          timeZone: timezone,
          seatLimit,
          mode,
          ...(mode === "teamQualifier" ? { teamCount } : {}),
          ...(teamNames.length ? { teamNames } : {}),
          clueKeys,
        })
      );
      if (!safeId(result?.matchId)) throw new Error("Invalid match response");
      setCreated(result.matchId);
    } catch {
      setNotice("未能创建赛事。请确认当前账号具备建赛权限，或稍后再试。");
    } finally {
      setPending(false);
    }
  }

  return (
    <PrivateShell title="创建比赛" section="锦标赛 · 主办方">
      <Card>
        <CardHeader>
          <CardTitle>赛事报名</CardTitle>
          <CardDescription>先创建并审核名单；创建赛事不等于开赛。</CardDescription>
        </CardHeader>
        <CardContent>
          {created ? (
            <div className="grid gap-3">
              <Notice>赛事已创建，可前往审核报名。</Notice>
              <Button asChild>
                <Link to={privatePath + created + "/enrollment"}>管理报名</Link>
              </Button>
            </div>
          ) : (
            <form onSubmit={(event) => void create(event)} className="grid gap-5">
              <FormField id="cee-match-title" label="赛事名称">
                <Input
                  id="cee-match-title"
                  name="title"
                  maxLength={80}
                  required
                  disabled={pending}
                />
              </FormField>
              <FormField id="cee-match-mode" label="比赛模式">
                <Select
                  value={mode}
                  onValueChange={(value) => setMode(value as Mode)}
                  disabled={pending}
                >
                  <SelectTrigger id="cee-match-mode">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(modes).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </FormField>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField id="cee-match-start" label="开始时间">
                  <Input
                    id="cee-match-start"
                    name="startAt"
                    type="datetime-local"
                    required
                    disabled={pending}
                  />
                </FormField>
                <FormField id="cee-match-end" label="结束时间">
                  <Input
                    id="cee-match-end"
                    name="endAt"
                    type="datetime-local"
                    required
                    disabled={pending}
                  />
                </FormField>
              </div>
              <p className="text-sm text-muted-foreground">时区：{timezone}</p>
              <div className="grid gap-4 sm:grid-cols-2">
                <FormField id="cee-match-seats" label="选手人数上限">
                  <Input
                    id="cee-match-seats"
                    name="seatLimit"
                    type="number"
                    min={mode === "individualQualifier" ? 3 : 2}
                    max={72}
                    defaultValue={8}
                    required
                    disabled={pending}
                  />
                </FormField>
                {mode === "teamQualifier" && (
                  <FormField id="cee-match-teams" label="队伍数量">
                    <Input
                      id="cee-match-teams"
                      name="teamCount"
                      type="number"
                      min={3}
                      max={12}
                      value={count}
                      onChange={(event) => setCount(event.target.value)}
                      required
                      disabled={pending}
                    />
                  </FormField>
                )}
              </div>
              <CompetitionClueFields selected={clueKeys} change={setClueKeys} disabled={pending} />
              {teamCountForMode > 0 && (
                <fieldset className="space-y-3">
                  <legend className="font-semibold">参赛队伍</legend>
                  <p className="text-sm text-muted-foreground">
                    这些队名也会显示在比分和直播画面上。
                  </p>
                  <TeamNameFields
                    names={names}
                    disabled={pending}
                    onChange={(i, v) =>
                      setLabels((prev) => {
                        const next = [...prev];
                        next[i] = v;
                        return next;
                      })
                    }
                  />
                </fieldset>
              )}
              <Button type="submit" disabled={pending}>
                {pending ? "正在创建…" : "创建比赛"}
              </Button>
              <Notice>{notice}</Notice>
            </form>
          )}
        </CardContent>
      </Card>
    </PrivateShell>
  );
}

const statusText = {
  none: "尚未报名",
  pending: "待审核",
  approved: "已批准",
  rejected: "未获批准",
  revoked: "职务已撤销",
} as const;
type ApplicationStatus = keyof typeof statusText;
type ApplicationRole = "player" | "referee" | "capture";
type ApplicationDecision = "approve" | "reject" | "revoke" | "assign";
const roleText = { player: "选手", referee: "裁判", capture: "主播" } as const;
function readRole(value: unknown): ApplicationRole | null {
  if (value === undefined) return "player";
  return value === "player" || value === "referee" || value === "capture" ? value : null;
}
function roleStatus(status: ApplicationStatus, role: ApplicationRole, canReadCapture = false) {
  if (role === "capture" && status === "approved")
    return canReadCapture ? "已指定为直播账号" : "主播资格已审核";
  return role === "player" || status === "revoked" || status === "none"
    ? statusText[status]
    : { pending: "待任命", approved: "已任命", rejected: "未获任命" }[status];
}
type ListedApplication = {
  id: string;
  label: string;
  status: ApplicationStatus;
  role: ApplicationRole;
  teamId?: string;
};
type Enrollment = {
  clueKeys?: CompetitionClueKey[];
  title: string;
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

function readList(value: unknown): Enrollment | null {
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
  const teams = readNamedTeams(input.teamIds, input.teams);
  if (!teams) return null;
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
    title: input.title,
    revision: input.revision,
    sealed: input.sealed,
    seatLimit: input.seatLimit,
    teams,
    ...(clueKeys ? { clueKeys } : {}),
    applications,
  };
}

function usePrivateLoad<T>(path: string, decode: (payload: unknown) => T | null) {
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

function ApplicationForm({ matchId }: { matchId: string }) {
  const { data, failure, reload } = usePrivateLoad(
    actionsPath(matchId) + "/application",
    decodeOwn
  );
  const [role, setRole] = useState<ApplicationRole>("player");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setNotice("");
    const label = formText(new FormData(event.currentTarget), "label").trim();
    try {
      await request(actionsPath(matchId) + "/applications", undefined, {
        label,
        ...(role === "player" ? {} : { requestedRole: role }),
      });
      setNotice("已提交报名，请等候主办方审核。");
    } catch {
      setNotice("未能确认报名。请先刷新状态，不要重复提交。");
    } finally {
      reload();
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>参赛申请</CardTitle>
        <CardDescription>
          使用本站账号报名。可以申请参赛，也可以申请担任裁判或主播。
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {data && (
          <p>
            <Badge variant="outline">
              {roleStatus(data.status, data.role, data.canReadCapture)}
            </Badge>
            {data.teamName && (
              <Badge className="ml-2" variant="secondary">
                {data.teamName}
              </Badge>
            )}
            {data.status !== "none" && <span className="ml-2 text-sm">{roleText[data.role]}</span>}
          </p>
        )}
        {data?.status === "none" && data.accepting && (
          <form onSubmit={(event) => void apply(event)} className="grid gap-3">
            <FormField id="cee-match-role" label="申请身份">
              <CEEPrivateMatchRoleChoice value={role} onChange={setRole} disabled={pending} />
            </FormField>
            <FormField
              id="cee-entrant-label"
              label={role === "player" ? "参赛显示名" : "职务显示名"}
            >
              <Input
                id="cee-entrant-label"
                name="label"
                maxLength={48}
                required
                disabled={pending}
              />
            </FormField>
            <Button type="submit" disabled={pending || !!notice}>
              提交报名
            </Button>
          </form>
        )}
        {data?.status === "approved" && !data.ready && <Notice>主办方锁定名单后可进场。</Notice>}
        {data?.status === "none" && !data.accepting && <Notice>报名已结束。</Notice>}
        {data?.status === "approved" && data.ready && data.role !== "capture" && (
          <Button asChild>
            <Link to={privatePath + matchId + "/player"}>
              {data.role === "referee" ? "进入裁判席" : "进入比赛"}
            </Link>
          </Button>
        )}
        {data?.status === "approved" &&
          data.ready &&
          data.role === "capture" &&
          (data.canReadCapture ? (
            <>
              <Button asChild>
                <Link to={privatePath + matchId + "/broadcast-view"}>打开只读转播</Link>
              </Button>
              <Notice>只读转播不会触发掉线暂停。主播掉线保护须由主办方另行启用。</Notice>
            </>
          ) : (
            <Notice>目前没有转播权限。主办方指定直播账号后，请刷新状态。</Notice>
          ))}
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            setNotice("");
            reload();
          }}
          disabled={pending}
        >
          刷新状态
        </Button>
        <Notice>{failure ? "暂时无法查看报名状态。请先登录本站并确认邀请链接。" : notice}</Notice>
      </CardContent>
    </Card>
  );
}

function decodeOwn(value: unknown): {
  status: ApplicationStatus;
  role: ApplicationRole;
  canReadCapture: boolean;
  teamName?: string;
  ready: boolean;
  accepting: boolean;
} | null {
  const input = asRecord(value);
  if (!input || typeof input.sealed !== "boolean" || typeof input.accepting !== "boolean")
    return null;
  const application = asRecord(input.application);
  const status = input.application === null ? "none" : readStatus(application?.status);
  const role = readRole(application?.requestedRole);
  return status && role
    ? {
        status,
        role,
        ...(status === "approved" && role === "player" && typeof application?.teamName === "string"
          ? { teamName: application.teamName }
          : {}),
        canReadCapture:
          input.sealed &&
          role === "capture" &&
          status === "approved" &&
          input.canReadCapture === true,
        ready: input.sealed && status === "approved",
        accepting: input.accepting && !input.sealed,
      }
    : null;
}

export function CEEPrivateMatchApplicationPage() {
  const { matchId } = useParams();
  return (
    <PrivateShell title="比赛报名" section="锦标赛 · 选手">
      {safeId(matchId) ? (
        <ApplicationForm key={matchId} matchId={matchId} />
      ) : (
        <Notice>无效的报名链接。</Notice>
      )}
    </PrivateShell>
  );
}

function ReviewRow({
  row,
  teams,
  disabled,
  finish,
}: {
  row: ListedApplication;
  teams: readonly NamedMatchTeam[];
  disabled: boolean;
  finish: (decision: ApplicationDecision, teamId?: string) => void;
}) {
  const [team, setTeam] = useState(row.teamId ?? "");
  const player = row.role === "player";
  const chooseTeam = player && teams.length > 0;
  return (
    <li className="grid gap-3 border-b border-border py-3 last:border-b-0" aria-label={row.label}>
      <div className="flex flex-wrap items-center gap-2">
        <strong>{row.label}</strong>
        <Badge variant="outline">{roleStatus(row.status, row.role)}</Badge>
        {!player && <Badge variant="outline">{roleText[row.role]}</Badge>}
        {row.teamId && (
          <span className="text-sm">
            {teams.find(({ id }) => id === row.teamId)?.label ?? "队伍待核对"}
          </span>
        )}
      </div>
      {(row.status === "pending" || (chooseTeam && row.status === "approved")) && !disabled && (
        <div className="flex flex-wrap items-center gap-2">
          {chooseTeam && (
            <Select value={team} onValueChange={setTeam}>
              <SelectTrigger aria-label="分配队伍">
                <SelectValue placeholder="分配队伍" />
              </SelectTrigger>
              <SelectContent>
                {teams.map(({ id: teamId, label }) => (
                  <SelectItem key={teamId} value={teamId}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          <Button
            type="button"
            disabled={chooseTeam && (!team || (row.status === "approved" && team === row.teamId))}
            onClick={() =>
              finish(row.status === "approved" ? "assign" : "approve", team || undefined)
            }
          >
            {row.status === "approved" ? "调整分队" : player ? "批准" : "任命"}
          </Button>
          {row.status === "pending" && (
            <Button type="button" variant="outline" onClick={() => finish("reject")}>
              拒绝
            </Button>
          )}
        </div>
      )}
      {!player && row.status === "approved" && !disabled && (
        <Button type="button" variant="outline" className="w-fit" onClick={() => finish("revoke")}>
          撤销{roleText[row.role]}职务
        </Button>
      )}
    </li>
  );
}

function EditTeams({
  data,
  disabled,
  save,
}: {
  data: Enrollment;
  disabled: boolean;
  save: (teamNames: string[]) => void;
}) {
  const [names, setNames] = useState(() => data.teams.map((t) => t.label));
  const [notice, setNotice] = useState("");
  const changed =
    names.length !== data.teams.length || names.some((name, i) => name !== data.teams[i]?.label);
  return (
    <fieldset className="grid gap-3 rounded-md border p-4">
      <legend className="px-1 font-semibold">参赛队伍</legend>
      {data.sealed ? (
        <div className="flex flex-wrap gap-2">
          {data.teams.map((t) => (
            <Badge key={t.id} variant="secondary">
              {t.label}
            </Badge>
          ))}
        </div>
      ) : (
        <>
          <TeamNameFields
            names={names}
            disabled={disabled}
            onChange={(i, v) => setNames((prev) => prev.map((n, j) => (i === j ? v : n)))}
          />
          <div className="flex flex-wrap gap-2">
            {data.teams.length >= 3 && names.length < Math.min(12, data.seatLimit) && (
              <Button
                type="button"
                variant="outline"
                disabled={disabled}
                onClick={() => setNames((prev) => [...prev, defaultTeamLabel(prev.length)])}
              >
                添加队伍
              </Button>
            )}
            {names.length > data.teams.length && (
              <Button
                type="button"
                variant="ghost"
                disabled={disabled}
                onClick={() => setNames((prev) => prev.slice(0, -1))}
              >
                撤销新增
              </Button>
            )}
            <Button
              type="button"
              disabled={disabled || !changed}
              onClick={() => {
                const valid = normalizedTeamNames(names);
                if (!valid) {
                  setNotice("队名不能留空、重复或超过 32 个字符。");
                  return;
                }
                setNotice("");
                save(valid);
              }}
            >
              保存队伍
            </Button>
          </div>
          <Notice>{notice}</Notice>
        </>
      )}
    </fieldset>
  );
}

function EnrollmentManager({ matchId }: { matchId: string }) {
  const { data, failure, reload } = usePrivateLoad(
    actionsPath(matchId) + "/applications",
    readList
  );
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const approved =
    data?.applications.filter((row) => row.role === "player" && row.status === "approved") ?? [];
  const canSeal =
    data &&
    approved.length === data.seatLimit &&
    data.teams.every((team) => approved.some((row) => row.teamId === team.id));

  async function change(path: string, body: unknown) {
    if (pending || needsRefresh) return;
    setPending(true);
    setNotice("");
    try {
      await request(actionsPath(matchId) + path, undefined, body);
      reload();
    } catch {
      setNeedsRefresh(true);
      setNotice("未能确认操作。请刷新名单后核对状态。");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{data?.title ?? "参赛名单"}</CardTitle>
        <CardDescription>
          审核选手与赛事职务。裁判和主播不占选手席位，名单锁定后不能改派。
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {data && (
          <>
            <p>
              <Badge variant="outline">{data.sealed ? "名单已锁定" : "报名审核中"}</Badge>
            </p>
            {!data.sealed && (
              <p className="text-sm text-muted-foreground">
                已批准 {approved.length}／{data.seatLimit} 人。人数须达到设定值
                {data.teams.length > 0 ? "，且每队至少一人" : ""}才能锁定。
              </p>
            )}
            {!data.sealed && (
              <Link className="text-primary underline" to={privatePath + matchId + "/apply"}>
                报名链接
              </Link>
            )}
            <EnrollmentClueEditor
              key={"clues-" + data.revision}
              official={data.clueKeys}
              locked={data.sealed}
              disabled={pending || needsRefresh}
              save={(clueKeys) =>
                void change("/clues", { clueKeys, expectedRevision: data.revision })
              }
            />
            {data.teams.length > 0 && (
              <EditTeams
                key={data.revision}
                data={data}
                disabled={pending || needsRefresh}
                save={(teamNames) =>
                  void change("/teams", { teamNames, expectedRevision: data.revision })
                }
              />
            )}
            {data.applications.length === 0 ? (
              <Notice>目前没有报名。</Notice>
            ) : (
              <ul aria-label="报名名单">
                {data.applications.map((row) => (
                  <ReviewRow
                    key={row.id}
                    row={row}
                    teams={data.teams}
                    disabled={data.sealed || pending || needsRefresh}
                    finish={(decision, teamId) =>
                      void change("/applications/review", {
                        applicationId: row.id,
                        decision,
                        expectedRevision: data.revision,
                        ...(teamId ? { teamId } : {}),
                      })
                    }
                  />
                ))}
              </ul>
            )}
            {data.sealed ? (
              <Button asChild>
                <Link to={privatePath + matchId + "/organizer"}>进入比赛控制台</Link>
              </Button>
            ) : (
              <Button
                type="button"
                disabled={pending || needsRefresh || !canSeal}
                onClick={() => void change("/seal", { expectedRevision: data.revision })}
              >
                锁定名单
              </Button>
            )}
          </>
        )}
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() => {
            setNeedsRefresh(false);
            setNotice("");
            reload();
          }}
        >
          刷新名单
        </Button>
        <Notice>{failure ? "当前账号无法查看该赛事的报名名单。" : notice}</Notice>
      </CardContent>
    </Card>
  );
}

export function CEEPrivateMatchEnrollmentPage() {
  const { matchId } = useParams();
  return (
    <PrivateShell title="审核报名" section="锦标赛 · 主办方">
      {safeId(matchId) ? (
        <EnrollmentManager key={matchId} matchId={matchId} />
      ) : (
        <Notice>无效的赛事链接。</Notice>
      )}
    </PrivateShell>
  );
}

/** A passive designated staff view; the server independently rechecks readout permission. */
export function CEEPrivateMatchStaffBroadcastPage() {
  const { matchId } = useParams();
  return (
    <CEEPrivateMatchBroadcastSource matchId={safeId(matchId) ? matchId : null} access="capture" />
  );
}
