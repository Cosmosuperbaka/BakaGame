import { useEffect, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import type { CEEPrivateMatchPauseView } from "@/lib/CEEPrivateMatchPauseView";

function ResumeCountdown({ initialMs }: { initialMs: number }) {
  const [deadline] = useState(() => performance.now() + initialMs);
  const [remaining, setRemaining] = useState(() => Math.ceil(initialMs / 1000));
  useEffect(() => {
    if (deadline <= performance.now()) return;
    const timer = setInterval(() => {
      const next = Math.ceil(Math.max(0, deadline - performance.now()) / 1000);
      setRemaining(next);
      if (next === 0) clearInterval(timer);
    }, 100);
    return () => clearInterval(timer);
  }, [deadline]);
  return <p>{remaining > 0 ? `${remaining} 秒后继续` : "等待服务器恢复比赛…"}</p>;
}

export function CEEPrivateMatchPause({
  pause,
  resume,
  pending = false,
  denied = false,
}: {
  pause: CEEPrivateMatchPauseView;
  resume?: () => void;
  pending?: boolean;
  denied?: boolean;
}) {
  const resuming = pause.state === "resuming";
  const resumeAt = pause.resumeAt ?? pause.serverNow;
  return (
    <Card asChild>
      <section className="space-y-2 px-4 py-3" aria-label="比赛暂停" role="status">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{resuming ? "即将恢复" : "比赛已暂停"}</Badge>
          {pause.missingCount > 0 ? (
            <span>{pause.missingCount} 个必要连接已断开，等待重连。</span>
          ) : null}
        </div>
        {pause.missingLabels?.length ? (
          <p className="text-sm text-muted-foreground">等待：{pause.missingLabels.join("、")}</p>
        ) : null}
        {pause.remainingMs !== undefined ? (
          <p className="text-sm text-muted-foreground">
            {pause.remainingMs === null
              ? "本题不限时"
              : `本题剩余 ${Math.ceil(pause.remainingMs / 1000)} 秒（已冻结）`}
          </p>
        ) : null}
        {resuming ? (
          <ResumeCountdown key={resumeAt} initialMs={Math.max(0, resumeAt - pause.serverNow)} />
        ) : null}
        {!resuming && pause.missingCount === 0 ? <p>所需连接已恢复，等待主办方继续比赛。</p> : null}
        {resume && pause.canResume ? (
          <Button type="button" variant="outline" loading={pending} onClick={resume}>
            继续比赛
          </Button>
        ) : null}
        {denied ? <p>未能恢复比赛，请等待房间状态更新后重试。</p> : null}
      </section>
    </Card>
  );
}
