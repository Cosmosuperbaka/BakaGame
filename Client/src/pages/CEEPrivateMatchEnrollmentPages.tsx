import { useState } from "react";
import { Link, useParams } from "react-router";
import {
  defaultTeamLabel,
  normalizedTeamNames,
  type NamedMatchTeam,
} from "@/lib/CEETournamentTeams";
import { EnrollmentClueEditor } from "@/components/cee/CEEPrivateCompetitionClues";
import {
  actionsPath,
  privatePath,
  readList,
  request,
  safeId,
  usePrivateLoad,
  roleStatus,
  roleText,
  type Enrollment,
  type ListedApplication,
  type ApplicationDecision,
} from "@/lib/CEEPrivateMatchEnrollment";
import {
  PrivateShell,
  Notice,
  TeamNameFields,
  Schedule,
} from "@/components/cee/CEEPrivateMatchEnrollmentUI";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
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
          审核选手与赛事职务。裁判和主播不占选手席位，名单锁定后不能改派。当前仅支持赛前名单管理。
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {data && (
          <>
            <Schedule schedule={data} />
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
                    key={row.id + "-" + data.revision}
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
                <Link to={privatePath + matchId + "/apply"}>查看报名状态页</Link>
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
