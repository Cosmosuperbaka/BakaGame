import { useState, type FormEvent } from "react";
import { useParams } from "react-router";
import {
  actionsPath,
  decodeOwn,
  usePrivateLoad,
  request,
  formText,
  safeId,
  roleStatus,
  roleText,
  type ApplicationRole,
} from "@/lib/CEEPrivateMatchEnrollment";
import {
  PrivateShell,
  FormField,
  Notice,
  Schedule,
} from "@/components/cee/CEEPrivateMatchEnrollmentUI";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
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
        <CardTitle>{data?.title ?? "参赛申请"}</CardTitle>
        <CardDescription>
          使用本站账号申请参赛、裁判或主播；当前仅登记角色，不提供比赛或转播入口。
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        {data && <Schedule schedule={data} />}
        {data && (
          <p>
            <Badge variant="outline">{roleStatus(data.status, data.role)}</Badge>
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
              <Select
                value={role}
                onValueChange={(value) => {
                  if (value === "player" || value === "referee" || value === "capture")
                    setRole(value);
                }}
                disabled={pending}
              >
                <SelectTrigger id="cee-match-role">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(roleText).map(([value, label]) => (
                    <SelectItem key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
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
        {data?.status === "approved" && !data.ready && <Notice>等待主办方锁定名单。</Notice>}
        {data?.status === "none" && !data.accepting && <Notice>报名已结束。</Notice>}
        {data?.status === "approved" && data.ready && (
          <Notice>名单已锁定。已确认报名资格；本阶段尚不提供比赛或转播入口。</Notice>
        )}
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
