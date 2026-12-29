import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Clapperboard,
  Clock,
  LogIn,
  RotateCw,
  SearchX,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";
import { useLocation, useNavigate, useParams } from "react-router";
import { LoginDialog } from "@/components/account/LoginDialog";
import { BackToHomeButton } from "@/components/common/BackToHomeButton";
import { Seo } from "@/components/common/Seo";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { apiErrorMessage } from "@/lib/Api";
import { phaseSwap } from "@/lib/motion/Choreography";
import { fadeSwap, statusGlyphSwap } from "@/lib/motion/NamedMoves";
import type { OriginPoint } from "@/lib/motion/Origin";
import {
  isReplayMissing,
  isReplayRoomOpen,
  isSignedOut,
  openReplay,
  type OpenedReplay,
} from "@/lib/replay/OpenReplay";
import { useAccountStore } from "@/stores/UseAccountStore";

/** 还看不到放映时的整页说明：一枚图标、一句结论、一句缘由，底下是能做的事。 */
function Notice({
  icon: Icon,
  title,
  detail,
  children,
}: {
  icon: LucideIcon;
  title: string;
  detail?: string;
  children?: ReactNode;
}) {
  return (
    <section className="flex max-w-sm flex-col items-center gap-3 text-center">
      <motion.div variants={statusGlyphSwap} initial="initial" animate="animate">
        <Icon className="size-8 text-muted-foreground" aria-hidden="true" />
      </motion.div>
      <h2 className="text-xl font-semibold">{title}</h2>
      {detail ? <p className="text-sm text-muted-foreground">{detail}</p> : null}
      {children ? <div className="mt-2 flex flex-wrap justify-center gap-2">{children}</div> : null}
    </section>
  );
}

function SignInNotice() {
  const [origin, setOrigin] = useState<OriginPoint | null>(null);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Notice
        icon={Clapperboard}
        title="登录后就能看回放"
        detail="只有当时一起玩的人看得到，用参加那局的账号登录。"
      >
        <Button
          onClick={(event) => {
            setOrigin(originOfEvent(event));
            setOpen(true);
          }}
        >
          <LogIn aria-hidden="true" />
          登录
        </Button>
      </Notice>
      <LoginDialog open={open} onOpenChange={setOpen} origin={origin} />
    </>
  );
}

type Reading =
  | { kind: "loading" }
  | { kind: "ready"; opened: OpenedReplay }
  | { kind: "roomOpen"; message: string }
  | { kind: "missing" }
  | { kind: "signedOut" }
  | { kind: "error"; message: string };

/** 读一份回放。换记录、换账号或重试都由外面的键整块重来。 */
function useReplay(id: string): Reading {
  const [reading, setReading] = useState<Reading>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    void openReplay(id, controller.signal).then(
      (opened) => {
        if (!controller.signal.aborted)
          setReading(opened.replay.rounds.length ? { kind: "ready", opened } : { kind: "missing" });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        if (isSignedOut(cause)) setReading({ kind: "signedOut" });
        else if (isReplayRoomOpen(cause))
          setReading({
            kind: "roomOpen",
            message: apiErrorMessage(cause, "房间关闭后才能看这场回放，关闭后再来刷新。"),
          });
        else if (isReplayMissing(cause)) setReading({ kind: "missing" });
        else
          setReading({ kind: "error", message: apiErrorMessage(cause, "网络不太顺，稍后再试。") });
      }
    );
    return () => controller.abort();
  }, [id]);
  return reading;
}

function Loading({ text }: { text: string }) {
  return (
    <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
      <Spinner className="size-4 text-primary" />
      {text}
    </p>
  );
}

function Replay({ id, onRetry }: { id: string; onRetry: () => void }) {
  const reading = useReplay(id);
  const navigate = usePageNavigate();
  const goBack = useNavigate();
  const { key } = useLocation();
  // 从「我的对局」这类站内入口进来就退回原处；直接打开链接的没有上一页，去首页。
  const leave = () => void (key === "default" ? navigate("/") : goBack(-1));
  return (
    <AnimatePresence initial={false} mode="popLayout">
      {reading.kind === "ready" ? (
        <motion.div
          key="theater"
          variants={phaseSwap}
          initial="initial"
          animate="animate"
          className="h-full min-h-0"
        >
          <reading.opened.Theater
            replay={reading.opened.replay}
            kit={reading.opened.kit}
            onLeave={leave}
          />
        </motion.div>
      ) : (
        <Lobby key={reading.kind}>
          {reading.kind === "loading" ? (
            <Loading text="正在读取回放" />
          ) : reading.kind === "signedOut" ? (
            <SignInNotice />
          ) : reading.kind === "roomOpen" ? (
            <Notice icon={Clock} title="房间还没有关闭" detail={reading.message}>
              <Button variant="outline" onClick={onRetry}>
                <RotateCw aria-hidden="true" />
                重新查看
              </Button>
              <Button variant="ghost" onClick={() => void navigate("/")}>
                回到首页
              </Button>
            </Notice>
          ) : reading.kind === "missing" ? (
            <Notice
              icon={SearchX}
              title="没有找到这场对局"
              detail="可能链接不对、房间还没关闭，或你当时没有登录这个账号参加。"
            >
              <Button variant="outline" onClick={() => void navigate("/")}>
                回到首页
              </Button>
            </Notice>
          ) : (
            <Notice icon={TriangleAlert} title="回放没有读出来" detail={reading.message}>
              <Button variant="outline" onClick={onRetry}>
                <RotateCw aria-hidden="true" />
                再试一次
              </Button>
            </Notice>
          )}
        </Lobby>
      )}
    </AnimatePresence>
  );
}

/** 放映开场之前的页面：顶栏能回首页，说明摆在正中。 */
function Lobby({ children, ref }: { children: ReactNode; ref?: React.Ref<HTMLDivElement> }) {
  const navigate = usePageNavigate();
  return (
    <motion.div
      ref={ref}
      variants={fadeSwap}
      initial="initial"
      animate="animate"
      exit="exit"
      className="flex h-full min-h-0 flex-col"
    >
      <header className="flex items-center gap-3 border-b px-4 py-3 sm:px-6">
        <BackToHomeButton onClick={() => void navigate("/")} />
        <h1 className="font-semibold">对局回放</h1>
      </header>
      <main className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-10">
        {children}
      </main>
    </motion.div>
  );
}

export default function GameReplayPage() {
  const { id = "" } = useParams();
  const status = useAccountStore((state) => state.status);
  const accountId = useAccountStore((state) => state.profile?.id);
  const [attempt, setAttempt] = useState(0);
  return (
    <div className="h-full min-h-0 overflow-hidden">
      <Seo
        path={`/replay/${encodeURIComponent(id)}`}
        title="对局回放 - BakaGame"
        description="回看自己参加过的对局。"
        indexable={false}
      />
      {status === "signedIn" ? (
        <Replay
          key={JSON.stringify([id, accountId, attempt])}
          id={id}
          onRetry={() => setAttempt((value) => value + 1)}
        />
      ) : (
        <Lobby>
          {status === "loading" ? (
            <Loading text="正在确认登录状态" />
          ) : status === "guest" ? (
            <SignInNotice />
          ) : (
            <Notice
              icon={TriangleAlert}
              title="现在连不上账号服务"
              detail="回放要先确认是谁在看，过一会儿刷新页面再试。"
            />
          )}
        </Lobby>
      )}
    </div>
  );
}
