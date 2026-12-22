import { useState, type FormEvent } from "react";
import { Link, useNavigate } from "react-router";
import { ChevronRight, Ticket, Trophy } from "lucide-react";
import { AccountButton, AccountDialogs, requestLogin } from "@/components/account/AccountEntry";
import { BackToHomeButton } from "@/components/common/BackToHomeButton";
import { Button } from "@/components/ui/Button";
import { Badge } from "@/components/ui/Badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import { validTournamentId } from "@/config/CEETournamentEntry";
import {
  eventApi,
  eventFormText,
  eventList,
  eventPath,
  eventRoles,
  eventView,
  postEvent,
  useEventRead,
} from "@/lib/CEETournamentEvents";
import { useAccountStore } from "@/stores/UseAccountStore";
function EventLobby() {
  const list = useEventRead(eventApi, eventList);
  const nav = useNavigate();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  async function submitApplication(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const f = new FormData(e.currentTarget);
    const code = eventFormText(f, "code"),
      label = eventFormText(f, "name");
    if (!validTournamentId(code) || !label) {
      setStatus("请填写有效的赛事邀请码和参赛显示名。");
      return;
    }
    setBusy(true);
    setStatus("");
    try {
      const joined = eventView(
        await postEvent(eventApi + "/" + encodeURIComponent(code) + "/applications", {
          label,
        })
      );
      if (!joined || joined.eventId !== code) throw Error();
      await nav(eventPath(joined.eventId));
    } catch {
      setStatus("无法确认报名，请核对邀请码后刷新我的赛事。");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid items-start gap-5 sm:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Trophy />
            我的赛事
          </CardTitle>
          <CardDescription>
            已报名和你主办的赛事都在这里。比赛房间归在各自的赛事下。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {list.loading ? (
            <p role="status">正在读取赛事…</p>
          ) : list.failed ? (
            <p role="alert">无法读取赛事，请确认登录后重试。</p>
          ) : list.data?.events.length ? (
            <ul className="divide-y">
              {list.data.events.map((x) => (
                <li key={x.eventId}>
                  <Link
                    to={eventPath(x.eventId)}
                    className="flex items-center justify-between gap-2 py-3"
                  >
                    <strong>{x.title}</strong>
                    <span className="flex items-center gap-1">
                      <Badge variant="outline">{eventRoles[x.role]}</Badge>
                      <ChevronRight className="size-4" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              暂无赛事。拿到邀请码后，可在此提交报名。
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={list.reload} disabled={list.loading}>
              刷新赛事
            </Button>
            {list.data?.canCreate && (
              <Button asChild>
                <Link to="/cee/tournament/new">创建赛事</Link>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Ticket />
            凭码报名
          </CardTitle>
          <CardDescription>提交后由主办方分配队伍。邀请码不是比赛房间号。</CardDescription>
        </CardHeader>
        <CardContent>
          <form className="grid gap-3" onSubmit={(e) => void submitApplication(e)}>
            <Label htmlFor="event-code">赛事邀请码</Label>
            <Input name="code" id="event-code" maxLength={128} required disabled={busy} />
            <Label htmlFor="event-name">参赛显示名</Label>
            <Input name="name" id="event-name" maxLength={48} required disabled={busy} />
            <Button className="w-fit" type="submit" disabled={busy}>
              提交赛事报名
            </Button>
            {status && <p role="alert">{status}</p>}
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
export default function CEETournamentLobbyPage() {
  const nav = useNavigate();
  const identity = useAccountStore((s) => s.profile?.id ?? s.status);
  const status = useAccountStore((s) => s.status);
  return (
    <main className="mx-auto min-h-screen w-full max-w-4xl px-4 py-5 sm:px-8">
      <header className="mb-8 flex items-center justify-between border-b pb-3">
        <BackToHomeButton onClick={() => void nav("/")} />
        <AccountButton />
      </header>
      <div className="mb-7 flex items-center gap-4">
        <img src="/assets/CEE.png" className="size-16 rounded-xl object-cover" alt="" />
        <div>
          <p className="text-sm text-muted-foreground">那个游戏</p>
          <h1 className="text-3xl font-bold">锦标赛</h1>
        </div>
      </div>
      {status === "guest" ? (
        <Card>
          <CardHeader>
            <CardTitle>我的赛事</CardTitle>
            <CardDescription>登录本站账号后，查看参赛资格或凭码报名。</CardDescription>
          </CardHeader>
          <CardContent>
            <Button onClick={requestLogin}>登录账号</Button>
          </CardContent>
        </Card>
      ) : (
        <EventLobby key={identity} />
      )}
      <AccountDialogs />
    </main>
  );
}
