import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { ORPCError } from "@orpc/client";
import type { GameReplay } from "@bakagame/shared";
import { LoginDialog } from "@/components/account/LoginDialog";
import { BackToHomeButton } from "@/components/common/BackToHomeButton";
import { Seo } from "@/components/common/Seo";
import { GameReplayPlayer } from "@/components/replay/GameReplayPlayer";
import { Button } from "@/components/ui/Button";
import { HTTP_JSON_TIMEOUT_MS } from "@/config/Constants";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { api, apiErrorMessage } from "@/lib/Api";
import { useAccountStore } from "@/stores/UseAccountStore";

function ReplayLogin({ onSignedIn }: { onSignedIn?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <p>登录参局账号后即可查看回放。</p>
      <Button onClick={() => setOpen(true)}>登录</Button>
      <LoginDialog
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next && useAccountStore.getState().status === "signedIn") onSignedIn?.();
        }}
      />
    </div>
  );
}

type ReplayState =
  | { kind: "ready"; replay: GameReplay }
  | { kind: "error"; message: string; retryable: boolean }
  | { kind: "login" };

function ReplayRequest({ id, retry }: { id: string; retry: () => void }) {
  const [state, setState] = useState<ReplayState | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(HTTP_JSON_TIMEOUT_MS)]);
    void api.account.gameReplay({ id }, { signal }).then(
      (replay) => {
        if (!controller.signal.aborted) setState({ kind: "ready", replay });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        if (cause instanceof ORPCError && cause.status === 401) {
          setState({ kind: "login" });
        } else if (cause instanceof ORPCError && (cause.status === 404 || cause.status === 400)) {
          setState({
            kind: "error",
            message: "找不到可供当前账号查看的对局回放。",
            retryable: false,
          });
        } else {
          setState({
            kind: "error",
            message: apiErrorMessage(cause, "回放加载失败，请稍后重试。"),
            retryable: true,
          });
        }
      }
    );
    return () => controller.abort();
  }, [id]);

  if (!state) return <p role="status">正在读取回放…</p>;
  if (state.kind === "login") return <ReplayLogin onSignedIn={retry} />;
  if (state.kind === "error")
    return (
      <div className="space-y-3">
        <p role="alert">{state.message}</p>
        {state.retryable && (
          <Button variant="outline" onClick={retry}>
            重新加载
          </Button>
        )}
      </div>
    );
  return <GameReplayPlayer replay={state.replay} />;
}

export default function GameReplayPage() {
  const { id = "" } = useParams();
  const navigate = usePageNavigate();
  const status = useAccountStore((state) => state.status);
  const accountId = useAccountStore((state) => state.profile?.id);
  const [attempt, setAttempt] = useState(0);
  return (
    <div className="h-full min-h-0 overflow-y-auto overscroll-contain">
      <Seo
        path={`/replay/${encodeURIComponent(id)}`}
        title="对局回放 - BakaGame"
        description="回看本人参与的已结算对局。"
        indexable={false}
      />
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-3xl items-center gap-3 px-4 py-4 sm:px-6">
          <BackToHomeButton onClick={() => void navigate("/")} />
          <h1 className="text-lg font-bold sm:text-xl">对局回放</h1>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl px-4 py-6 sm:px-6 sm:py-8">
        {status === "signedIn" && (
          <ReplayRequest
            key={JSON.stringify([id, accountId, attempt])}
            id={id}
            retry={() => setAttempt((value) => value + 1)}
          />
        )}
        {status === "guest" && <ReplayLogin />}
        {status === "loading" && <p role="status">正在确认登录状态…</p>}
        {status === "unavailable" && <p role="alert">账号服务暂时不可用，请稍后再试。</p>}
      </main>
    </div>
  );
}
