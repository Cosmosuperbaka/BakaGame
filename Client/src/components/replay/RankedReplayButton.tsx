import type { ComponentProps, ReactNode } from "react";
import { Clapperboard } from "lucide-react";
import type { RankedReplay } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import { useReplayLauncher } from "@/hooks/UseReplayLauncher";
import { loadChunk } from "@/lib/ChunkRecovery";
import { useCEEStore } from "@/stores/UseCEEStore";
import { ReplayOverlay } from "./ReplayOverlay";

/** 看一整场排位的回放。内容由 `read` 给：刚打完的那场手里就有，往期的向接口取。 */
export function RankedReplayButton({
  read,
  hint,
  children,
  ...button
}: {
  read: (signal: AbortSignal) => Promise<RankedReplay>;
  /** 只放图标时悬停说明它是什么，读屏的名字由 `aria-label` 给。 */
  hint?: string;
  children?: ReactNode;
} & Pick<ComponentProps<typeof Button>, "variant" | "size" | "className" | "aria-label">) {
  const { trigger, loading, opened, open, launch, close } = useReplayLauncher(
    async (signal) => {
      const [replay, { RankedReplayTheater: Theater }] = await Promise.all([
        read(signal),
        loadChunk(() => import("./RankedReplayTheater")),
      ]);
      return replay.games.length ? { replay, Theater } : null;
    },
    {
      emptyText: "这场没有打完一局，没有可看的回放",
      onError: (message) => useCEEStore.getState().showToast(message, "error"),
    }
  );
  const control = (
    <Button ref={trigger} {...button} loading={loading} onClick={() => void launch()}>
      {loading ? null : <Clapperboard aria-hidden="true" />}
      {children}
    </Button>
  );
  return (
    <>
      {hint ? <Hint label={hint}>{control}</Hint> : control}
      <ReplayOverlay open={open} title="排位赛回放" onClose={close} trigger={trigger}>
        {opened ? <opened.Theater replay={opened.replay} onLeave={close} /> : null}
      </ReplayOverlay>
    </>
  );
}
