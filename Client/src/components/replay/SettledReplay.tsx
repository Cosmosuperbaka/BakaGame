import { useEffect, useRef } from "react";
import { useIsPresent } from "framer-motion";
import { Clapperboard } from "lucide-react";
import type { GameId, RoundRecordRef } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { useReplayLauncher } from "@/hooks/UseReplayLauncher";
import { GAME_LABELS } from "@/lib/GameLabels";
import { openSettledReplay } from "@/lib/replay/OpenReplay";
import { ReplayOverlay } from "./ReplayOverlay";

const LABELS: Record<GameId, string> = {
  faker: "看这局回放",
  song: "看这轮回放",
  cee: "看这局回放",
};

/**
 * 结算画面上的「看这局回放」：放映盖在房间上面，人还在房里，合上就回到结算。
 *
 * 点下去先等记录写好、内容取齐再开场；房间进到下一阶段时放映自动收起，
 * 不让人在里面看着回放而错过开局。
 */
export function SettledReplay({
  game,
  record,
  notify,
}: {
  game: GameId;
  record: RoundRecordRef;
  /** 房间自己的提示条。 */
  notify: (text: string, type?: "info" | "error") => void;
}) {
  const { trigger, loading, opened, open, launch, close } = useReplayLauncher(
    (signal) => openSettledReplay(game, record, signal),
    {
      emptyText: "这一局的记录还没存好，过一会儿再点",
      onError: (message) => notify(message, "error"),
    }
  );
  // 结算画面开始退场就是下一阶段来了。
  const present = useIsPresent();
  const latest = useRef({ open, notify });
  useEffect(() => {
    latest.current = { open, notify };
  });
  useEffect(() => {
    if (!present && latest.current.open) latest.current.notify("房间进入下一步，回放已收起");
  }, [present]);

  return (
    <>
      <Button
        ref={trigger}
        variant="outline"
        size="lg"
        loading={loading}
        onClick={() => void launch()}
      >
        {loading ? null : <Clapperboard aria-hidden="true" />}
        {LABELS[game]}
      </Button>
      <ReplayOverlay
        open={open && present}
        title={`${GAME_LABELS[game]}回放`}
        onClose={close}
        trigger={trigger}
      >
        {opened ? (
          <opened.Theater
            replay={opened.replay}
            kit={opened.kit}
            start={{
              chapter: opened.replay.rounds.findIndex(({ number }) => number === record.round),
            }}
            onLeave={close}
          />
        ) : null}
      </ReplayOverlay>
    </>
  );
}
