import { CEETournamentBracketPanel } from "@/components/cee/CEETournamentBracketPanel";
import type { BracketMatch } from "@/lib/CEETournamentBracket";
import { CompetitionClueFields } from "@/components/cee/CEEPrivateCompetitionClues";
import { newCompetitionClues, type CompetitionClueKey } from "@/lib/CEEPrivateCompetitionClueModel";
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { validTournamentId } from "@/config/CEETournamentEntry";
import { normalizedTeamNames, defaultTeamLabel } from "@/lib/CEETournamentTeams";
import {
  eventApi,
  eventFormText,
  eventList,
  eventPath,
  eventRoles,
  eventView,
  postEvent,
  roomModes,
  roomPath,
  useEventRead,
  type EventView,
  type Member,
  type RoomMode,
} from "@/lib/CEETournamentEvents";

const selectClass = "h-9 max-w-full rounded-md border bg-background px-3 text-sm";
type Change = (suffix: string, body: Record<string, unknown>) => Promise<boolean>;
function Block({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {note && <CardDescription>{note}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-3">{children}</CardContent>
    </Card>
  );
}
function TeamFields({
  names,
  set,
  disabled,
  min = 0,
}: {
  names: string[];
  set: (n: string[]) => void;
  disabled: boolean;
  min?: number;
}) {
  return (
    <div className="grid gap-3">
      <div className="grid gap-2 sm:grid-cols-2">
        {names.map((name, i) => (
          <label key={i} className="grid gap-1 text-sm">
            第 {i + 1} 队名称
            <Input
              required
              value={name}
              disabled={disabled}
              onChange={(e) => set(names.map((v, j) => (i === j ? e.target.value : v)))}
            />
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={disabled || names.length >= 72}
          onClick={() => set([...names, defaultTeamLabel(names.length)])}
        >
          添加队伍
        </Button>
        {names.length > min && (
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            onClick={() => set(names.slice(0, -1))}
          >
            移除末队
          </Button>
        )}
      </div>
    </div>
  );
}
export function CEETournamentEventCreate() {
  const { data, loading, reload } = useEventRead(eventApi, eventList);
  if (!data?.canCreate)
    return (
      <main className="mx-auto max-w-3xl space-y-4 px-4 py-6">
        <p role="status">{loading ? "正在确认赛事主办权限…" : "当前账号没有创建赛事的权限。"}</p>
        {!loading && (
          <Button variant="outline" onClick={reload}>
            重新检查
          </Button>
        )}
      </main>
    );
  return <AuthorizedEventCreate />;
}

function AuthorizedEventCreate() {
  const nav = useNavigate();
  const [names, set] = useState<string[]>([defaultTeamLabel(0), defaultTeamLabel(1)]);
  const [busy, b] = useState(false);
  const [error, err] = useState("");
  async function submitEvent(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const title = eventFormText(new FormData(e.currentTarget), "title"),
      teamNames = normalizedTeamNames(names);
    if (!title || !teamNames) {
      err("请检查赛事名称与队名；队名不能重复或留空。");
      return;
    }
    b(true);
    err("");
    try {
      const res = eventView(await postEvent(eventApi, { title, teamNames }));
      if (!res || res.role !== "owner") throw Error();
      await nav(eventPath(res.eventId), { replace: true });
    } catch {
      err("未能确认创建。请返回我的赛事刷新，切勿重复提交。");
    } finally {
      b(false);
    }
  }
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-4 py-6">
      <h1 className="font-serif text-3xl font-bold">创建赛事</h1>
      <Block title="赛事设置" note="一场赛事可以包含多个独立比赛房间。个人赛可以不建队。">
        <form className="grid gap-4" onSubmit={(e) => void submitEvent(e)}>
          <label className="grid gap-1 text-sm">
            赛事名称
            <Input name="title" maxLength={80} required disabled={busy} />
          </label>
          <TeamFields names={names} set={set} disabled={busy} />
          <Button className="w-fit" type="submit" disabled={busy}>
            创建赛事
          </Button>
          {error && <p role="alert">{error}</p>}
        </form>
      </Block>
    </main>
  );
}
function Assign({
  row,
  teams,
  busy,
  change,
}: {
  row: Member;
  teams: EventView["teams"];
  busy: boolean;
  change: Change;
}) {
  const [team, setTeam] = useState(row.teamId ?? "");
  const approved = row.status === "approved" || !!row.teamId;
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3" aria-label={row.label}>
      <span>
        <strong>{row.label}</strong>{" "}
        <Badge variant="outline">
          {approved ? (teams.find((t) => t.id === row.teamId)?.label ?? "个人选手") : "待审核"}
        </Badge>
      </span>
      <div className="flex flex-wrap gap-2">
        <select
          className={selectClass}
          aria-label="分配队伍"
          value={team}
          onChange={(e) => setTeam(e.target.value)}
          disabled={busy}
        >
          <option value="">个人选手（不分队）</option>
          {teams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          disabled={busy || (approved && team === (row.teamId ?? ""))}
          onClick={() =>
            void change("/review", {
              applicationId: row.applicationId,
              ...(team ? { teamId: team } : {}),
            })
          }
        >
          保存分队
        </Button>
      </div>
    </li>
  );
}
const time = (n: number) => {
  const d = new Date(n);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
function RoomBuilder({
  view,
  busy,
  change,
  node,
}: {
  view: EventView;
  busy: boolean;
  change: Change;
  node?: BracketMatch;
}) {
  const [mode, setMode] = useState<RoomMode>("duel");
  const [initialTime] = useState(() => Date.now());
  const [clueKeys, setClueKeys] = useState<CompetitionClueKey[]>(() => [...newCompetitionClues]);
  const [teams, st] = useState<string[]>(
    () => node?.teams.filter((t): t is string => t !== null) ?? []
  );
  const [members, sm] = useState<string[]>(() =>
    node
      ? (view.applications ?? [])
          .filter((a) => a.status === "approved" && node.teams.includes(a.teamId ?? ""))
          .map((a) => a.applicationId)
      : []
  );
  const [error, err] = useState("");
  const all = (view.applications ?? []).filter((a) => a.status === "approved" || a.teamId);
  const options = all.filter(
    (a) => mode === "individualQualifier" || teams.includes(a.teamId ?? "")
  );
  const roomTeams = mode === "individualQualifier" ? [] : teams,
    apps = members.filter((id) => options.some((a) => a.applicationId === id));
  const toggle = (v: string, sel: string[]) =>
    sel.includes(v) ? sel.filter((i) => i !== v) : [...sel, v];
  function valid() {
    if (apps.length > 72) return false;
    return mode === "individualQualifier"
      ? apps.length >= 3
      : (mode === "duel" ? teams.length === 2 : teams.length >= 3 && teams.length <= 12) &&
          teams.every((t) => options.some((a) => a.teamId === t && apps.includes(a.applicationId)));
  }
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget),
      title = eventFormText(f, "title"),
      startAt = new Date(eventFormText(f, "startAt")).getTime(),
      endAt = new Date(eventFormText(f, "endAt")).getTime();
    if (
      !title ||
      !Number.isFinite(startAt) ||
      !Number.isFinite(endAt) ||
      startAt >= endAt ||
      !valid()
    ) {
      err("请核对时间、赛制、参赛队伍及参赛选手。选中的每队至少安排一位选手。");
      return;
    }
    err("");
    await change("/rooms", {
      title,
      startAt,
      endAt,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC",
      mode,
      teamIds: roomTeams,
      applicationIds: apps,
      clueKeys,
      ...(node ? { bracketNodeId: node.id } : {}),
    });
  }
  return (
    <Block
      title={node ? "安排对阵 " + node.id : "安排比赛房间"}
      note={
        node
          ? "双方队伍和 BO" +
            node.bestOf +
            " 由对阵表锁定。选择选手、线索和赛程后创建正式比赛房间。"
          : "队伍与选手由主办方指定，每个房间独立计分、保存 BP。已创建房间的名单不随之后的赛事分队变更。"
      }
    >
      <form onSubmit={(e) => void submit(e)} className="grid gap-4">
        <Label htmlFor={node ? "event-bracket-title" : "event-room-title"}>房间名称</Label>
        <Input
          name="title"
          id={node ? "event-bracket-title" : "event-room-title"}
          defaultValue={node ? "对阵 " + node.id : ""}
          maxLength={80}
          required
          disabled={busy}
        />
        <label className="grid gap-1 text-sm">
          房间玩法
          <select
            className={selectClass}
            value={mode}
            disabled={busy || !!node}
            onChange={(e) => {
              setMode(e.target.value as RoomMode);
              st([]);
              sm([]);
            }}
          >
            {Object.entries(roomModes).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          {(["开始时间", "结束时间"] as const).map((l, i) => (
            <label key={l} className="grid gap-1 text-sm">
              {l}
              <Input
                name={i === 0 ? "startAt" : "endAt"}
                type="datetime-local"
                required
                defaultValue={time(initialTime + (i ? 7200000 : 0))}
                disabled={busy}
              />
            </label>
          ))}
        </div>
        {mode !== "individualQualifier" && (
          <fieldset className="space-y-2">
            <legend className="font-semibold">出场队伍</legend>
            <div className="flex flex-wrap gap-3">
              {view.teams.map((t) => (
                <label key={t.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={teams.includes(t.id)}
                    disabled={busy || !!node}
                    onChange={() => st(toggle(t.id, teams))}
                  />
                  {t.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <fieldset className="space-y-2">
          <legend className="font-semibold">本房选手</legend>
          <div className="flex flex-wrap gap-3">
            {options.length ? (
              options.map((a) => (
                <label key={a.applicationId} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={apps.includes(a.applicationId)}
                    disabled={busy}
                    onChange={() => sm(toggle(a.applicationId, members))}
                  />
                  {a.label}
                </label>
              ))
            ) : (
              <p className="text-sm text-muted-foreground">
                请先批准选手，团队赛还需选择出场队伍。
              </p>
            )}
          </div>
        </fieldset>
        <CompetitionClueFields selected={clueKeys} change={setClueKeys} disabled={busy} />
        <Button type="submit" disabled={busy || !valid()} className="w-fit">
          {node ? "创建正式对局" : "创建比赛房间"}
        </Button>
        {error && <p role="alert">{error}</p>}
      </form>
    </Block>
  );
}
function Owner({ view, busy, change }: { view: EventView; busy: boolean; change: Change }) {
  const [names, set] = useState(view.teams.map((t) => t.label));
  const [msg, setMsg] = useState("");
  return (
    <>
      <Block title="赛事队伍" note="队名供选手与直播识别；修改只影响之后新开的房间。">
        <TeamFields names={names} set={set} disabled={busy} min={view.teams.length} />
        <Button
          variant="outline"
          disabled={
            busy || JSON.stringify(names) === JSON.stringify(view.teams.map((t) => t.label))
          }
          onClick={() => {
            const teamNames = normalizedTeamNames(names);
            if (!teamNames) {
              setMsg("队名不能重复或留空。");
              return;
            }
            setMsg("");
            void change("/teams", { teamNames });
          }}
        >
          保存队伍
        </Button>
        {msg && <p role="alert">{msg}</p>}
      </Block>
      <Block title="报名与分队" note="只有主办方可以分配队伍。选手不能自行换队。">
        <p className="text-sm">
          赛事邀请码：<strong className="select-all break-all font-mono">{view.eventId}</strong>
        </p>
        {view.applications?.length ? (
          <ul className="divide-y">
            {view.applications.map((a) => (
              <Assign
                key={a.applicationId}
                row={a}
                teams={view.teams}
                busy={busy}
                change={change}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">尚无选手报名。</p>
        )}
      </Block>
      <RoomBuilder view={view} busy={busy} change={change} />
    </>
  );
}
function EventDetail({ id }: { id: string }) {
  const path = eventApi + "/" + encodeURIComponent(id);
  const { data, failed, reload } = useEventRead(path, eventView, 5000);
  const [selectedNode, setSelectedNode] = useState<string | null>(null);
  const [busy, b] = useState(false),
    [message, m] = useState("");
  const view = data?.eventId === id ? data : null;
  const selected = view?.stage?.matches.find((m) => m.id === selectedNode && m.status === "ready");
  const change: Change = async (suffix, body) => {
    if (!view || view.role !== "owner" || view.revision === undefined || busy) return false;
    b(true);
    m("");
    try {
      await postEvent(path + suffix, { ...body, expectedRevision: view.revision });
      m("已保存。");
      reload();
      return true;
    } catch {
      m("未能确认更改。请刷新赛事，核对结果后再操作。");
      reload();
      return false;
    } finally {
      b(false);
    }
  };
  if (!view)
    return (
      <main className="mx-auto max-w-4xl space-y-4 p-6">
        <p role="status">{failed ? "无权查看此赛事，或赛事不存在。" : "正在读取赛事…"}</p>
        <Button variant="outline" onClick={reload}>
          刷新赛事
        </Button>
      </main>
    );
  return (
    <main className="mx-auto max-w-7xl space-y-5 px-4 py-6">
      <header className="space-y-2">
        <Badge variant="outline">{eventRoles[view.role]}</Badge>
        <h1 className="font-serif text-3xl font-bold">{view.title}</h1>
        {view.own && (
          <p className="text-muted-foreground">
            {view.own.label}
            {view.own.teamId
              ? " · " + (view.teams.find((t) => t.id === view.own?.teamId)?.label ?? "已分队")
              : ""}
          </p>
        )}
      </header>
      <CEETournamentBracketPanel
        view={view}
        busy={busy}
        change={change}
        onSchedule={setSelectedNode}
      />
      {view.role === "owner" && selected && (
        <RoomBuilder key={selected.id} node={selected} view={view} busy={busy} change={change} />
      )}
      <Block
        title="比赛房间"
        note={
          view.role === "owner"
            ? "查看本赛事的房间，或在下方安排新对局。"
            : "只显示分配给你的房间。"
        }
      >
        {view.rooms.length ? (
          <div className="grid gap-3 sm:grid-cols-2">
            {view.rooms.map((r) => (
              <article
                key={r.matchId}
                aria-label={r.title}
                className="space-y-2 rounded-md border p-3"
              >
                <h3 className="font-semibold">{r.title}</h3>
                <p className="text-sm text-muted-foreground">{roomModes[r.mode]}</p>
                {r.schedule && <p className="text-sm text-muted-foreground">{r.schedule}</p>}
                <Button asChild size="sm">
                  <Link to={roomPath(r.matchId, view.role === "owner" ? "owner" : "player", id)}>
                    {view.role === "owner" ? "管理房间" : "进入房间"}
                  </Link>
                </Button>
              </article>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {view.role === "applicant" ? "报名已提交，等待主办方审核。" : "尚无分配的房间。"}
          </p>
        )}
        <Button variant="outline" onClick={reload} disabled={busy}>
          刷新赛事
        </Button>
      </Block>
      {message && <p role="status">{message}</p>}
      {view.role === "owner" && (
        <Owner key={view.revision} view={view} busy={busy} change={change} />
      )}
    </main>
  );
}
export function CEETournamentEventPage() {
  const { eventId } = useParams();
  return validTournamentId(eventId) ? (
    <EventDetail key={eventId} id={eventId} />
  ) : (
    <p role="alert">无效的赛事邀请码。</p>
  );
}
