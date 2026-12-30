import { useEffect, useEffectEvent, useState, type ComponentProps } from "react";
import { Clapperboard } from "lucide-react";
import { useLocation, useSearchParams } from "react-router";
import type { CEETournamentMatchLog } from "@bakagame/shared";
import { PageLoadingFallback } from "@/components/common/PageLoadingFallback";
import { ReplayOverlay } from "@/components/replay/ReplayOverlay";
import { Button } from "@/components/ui/Button";
import { useReplayLauncher } from "@/hooks/UseReplayLauncher";
import type { ReplayStart } from "@/hooks/UseReplayPlayer";
import { send } from "@/lib/CEEWs";
import { loadChunk } from "@/lib/ChunkRecovery";
import { REPLAY_PARAM, tournamentMatchPath } from "@/lib/tournament/Labels";
import { tournamentErrorMessage } from "@/lib/tournament/Practice";
import { useCEEStore } from "@/stores/UseCEEStore";

/**
 * 在对局页里看回放时，地址跟着题号走：刷新还在那一题，也能直接发给别人。
 * 别处打开的回放底下是另一页，不动它的地址。
 */
function useReplayAddress(tournamentId: string, matchId: string) {
  const { pathname } = useLocation();
  const [params, setParams] = useSearchParams();
  const own = pathname === tournamentMatchPath(tournamentId, matchId);
  const asked = params.get(REPLAY_PARAM) ?? "";
  const visit = (number: number | null) => {
    if (!own) return;
    setParams(
      (current) => {
        if (number === null) current.delete(REPLAY_PARAM);
        else current.set(REPLAY_PARAM, String(number));
        return current;
      },
      { replace: true }
    );
  };
  return { wanted: own && /^\d+$/.test(asked) ? Number(asked) : null, visit };
}

/** 链接里的题停着等人看；题号对不上的停在最近的一题。 */
function startAt({ questions }: CEETournamentMatchLog, wanted: number): ReplayStart {
  const chapter = questions.findIndex(({ number }) => number >= wanted);
  return { chapter: chapter < 0 ? questions.length - 1 : chapter, playing: false };
}

type ReplayProps = { tournamentId: string; matchId: string } & Pick<
  ComponentProps<typeof Button>,
  "variant" | "size" | "className"
>;

/** 题号、请求和已取到的放映只属于这一场，原位换场也从头开始。 */
export function CEETournamentReplayButton(props: ReplayProps) {
  return <ReplayButton key={tournamentMatchPath(props.tournamentId, props.matchId)} {...props} />;
}

/** 看一场打完的锦标赛对局。先取有哪些题，每一题的经过放到时再取。 */
function ReplayButton({ tournamentId, matchId, ...button }: ReplayProps) {
  const { wanted, visit } = useReplayAddress(tournamentId, matchId);
  // 照地址打开的停在那一题；退出后再按按钮，从头放。
  const [linked, setLinked] = useState(wanted);
  // 照地址打开的，内容取齐之前先盖住：底下就是这一场的赛果。
  const [covering, setCovering] = useState(wanted !== null);
  const { trigger, loading, opened, open, launch, close } = useReplayLauncher(
    async () => {
      const target = { tournamentId, matchId };
      const [log, { CEETournamentReplayTheater: Theater }] = await Promise.all([
        send("cee.tournament.matchLog", target),
        loadChunk(() => import("./CEETournamentReplayTheater")),
      ]);
      const read = (number: number) => send("cee.tournament.matchQuestion", { ...target, number });
      return log.questions.length ? { log, read, Theater } : null;
    },
    {
      emptyText: "这场没有开过题，没有可看的回放",
      errorText: tournamentErrorMessage,
      onError: (message) => {
        setCovering(false);
        useCEEStore.getState().showToast(message, "error");
      },
    }
  );
  const follow = useEffectEvent(() => {
    if (linked !== null) void launch();
  });
  useEffect(() => follow(), []);
  const leave = () => {
    close();
    setCovering(false);
    setLinked(null);
    visit(null);
  };
  return (
    <>
      <Button ref={trigger} {...button} loading={loading} onClick={() => void launch()}>
        {loading ? null : <Clapperboard aria-hidden="true" />}
        看回放
      </Button>
      <ReplayOverlay
        open={open || covering}
        title="对局回放"
        onClose={leave}
        trigger={trigger}
        instant={covering}
      >
        {opened ? (
          <opened.Theater
            log={opened.log}
            read={opened.read}
            start={linked === null ? undefined : startAt(opened.log, linked)}
            onQuestion={visit}
            onLeave={leave}
          />
        ) : (
          <PageLoadingFallback />
        )}
      </ReplayOverlay>
    </>
  );
}
