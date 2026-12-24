import { useEffect, useMemo, useRef } from "react";
import { useReducedMotion } from "framer-motion";
import { History } from "lucide-react";
import type { WhoIsFakerRoomSnapshot } from "@bakagame/shared";
import { FakerPlayerList } from "@/components/whoisfaker/layout/FakerPlayerList";
import { FakerRoomHeaderCenter } from "@/components/whoisfaker/layout/FakerRoomHeaderCenter";
import { FakerRoomPlayerAside } from "@/components/whoisfaker/layout/FakerRoomPlayerAside";
import { buildSpeechHistory } from "@/components/whoisfaker/layout/FakerSpeechHistory";
import { useFakerHistoryPanel } from "@/components/whoisfaker/layout/UseFakerHistoryPanel";
import { BlankGuessWaiting } from "@/components/whoisfaker/phases/FakerBlankGuessPhase";
import { FakerDescriptionPhase } from "@/components/whoisfaker/phases/FakerDescriptionPhase";
import { FakerFeedbackResult } from "@/components/whoisfaker/phases/FakerFeedbackPhase";
import { FakerNightPhase } from "@/components/whoisfaker/phases/FakerNightPhase";
import { FakerRoundResult } from "@/components/whoisfaker/phases/FakerRoundResult";
import { FakerVotingPhase } from "@/components/whoisfaker/phases/FakerVotingPhase";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { GAME_LABELS } from "@/lib/GameLabels";
import {
  fakerReplayFrame,
  type FakerReplay,
  type FakerReplayFrame,
} from "@/lib/replay/FakerReplay";
import { createStillWhoIsFakerStore, WhoIsFakerStoreScope } from "@/stores/UseWhoIsFakerStore";
import { ReplayRoom, type ReplayStageProps } from "./ReplayRoom";

/** 顶栏中间的词语停靠位只给对局里的本人用，回放里没有「我的词」。 */
const NO_DOCK = { width: 0, height: 0 };
const NO_ANCHOR = { current: null };
const noop = () => undefined;

/** 投票：票型排在得票数下面，窄屏上在视野外；票一出来就带进视野，谁投了谁才是要看的。 */
function FakerReplayVoting({ filled }: { filled: boolean }) {
  const end = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  useEffect(() => {
    if (filled)
      end.current?.scrollIntoView({
        block: "nearest",
        behavior: reduceMotion ? "auto" : "smooth",
      });
  }, [filled, reduceMotion]);
  return (
    <>
      <FakerVotingPhase />
      <div ref={end} aria-hidden="true" />
    </>
  );
}

function FakerScene({
  snapshot,
  scene,
  speakingId,
  totalsKnown,
  revealed,
}: {
  snapshot: WhoIsFakerRoomSnapshot;
  scene: FakerReplayFrame["scene"];
  speakingId?: string;
  totalsKnown: boolean;
  revealed: boolean;
}) {
  const { status, players, summary } = snapshot;
  const voting = <FakerReplayVoting filled={scene?.phase === "voting" && scene.filled} />;
  const speaking = <FakerDescriptionPhase speakingId={speakingId} />;
  switch (status.phase) {
    case "description":
      return speaking;
    case "voting":
      return voting;
    case "tieBreak":
      return status.tieBreakStage === "vote" ? voting : speaking;
    case "night":
      return (
        <>
          <FakerNightPhase />
          {revealed ? null : (
            <p className="text-center text-sm text-muted-foreground">
              夜里是谁动的手，揭晓时就知道了
            </p>
          )}
        </>
      );
    case "blankGuess":
      return <BlankGuessWaiting />;
    case "feedback":
      return (
        <div className="mx-auto max-w-lg space-y-6">
          <FakerFeedbackResult feedback={status.feedback!} players={players} />
        </div>
      );
    case "gameOver":
      return (
        <div className="mx-auto max-w-2xl space-y-5">
          <FakerRoundResult summary={summary!} players={players} totalsKnown={totalsKnown} />
        </div>
      );
    default:
      return null;
  }
}

/**
 * 谁是卧底的回放：把那一刻的房间快照装进一份只读状态，用对局里的同一批阶段组件画出来。
 * 看的人坐在旁观位上，身份与词语要么从头亮着，要么等揭晓那一步。
 */
export function FakerReplayStage({
  view,
  match: { roomId },
  replay,
  load,
  onLeave,
}: ReplayStageProps<FakerReplay>) {
  const { step, revealed } = view;
  const frame = useMemo(
    () => (replay ? fakerReplayFrame(replay, step, { roomId, revealed }) : null),
    [replay, step, roomId, revealed]
  );
  const store = useMemo(
    () => (frame ? createStillWhoIsFakerStore(frame.snapshot, frame.privateState) : null),
    [frame]
  );
  const snapshot = frame?.snapshot;
  const history = useMemo(
    () =>
      snapshot
        ? buildSpeechHistory(snapshot.descriptions, snapshot.players, snapshot.status)
        : undefined,
    [snapshot]
  );
  const historyAvailable = Boolean(frame?.scene);
  const panel = useFakerHistoryPanel({
    roundId: view.chapter.id,
    historyAvailable,
    desktopSidebar: useMinWidth("md"),
  });

  const roles = snapshot?.summary?.revealedRoles;
  const revealedRoles = useMemo(
    () => (roles ? new Map(roles.map(({ playerId, role }) => [playerId, role])) : undefined),
    [roles]
  );

  if (!replay || !frame || !store || !snapshot)
    return (
      <ReplayRoom
        view={view}
        load={load}
        title={GAME_LABELS.faker}
        roomId={roomId}
        onLeave={onLeave}
        stageKey="opening"
      />
    );

  const list = (withHistory: boolean, compact = false) => (
    <WhoIsFakerStoreScope value={store}>
      <FakerPlayerList
        players={snapshot.players}
        hostPlayerId=""
        isHost={false}
        phase={snapshot.status.phase}
        allowSpectators={false}
        roleConfig={snapshot.settings.roleConfig}
        privateState={frame.privateState}
        playerMarks={{}}
        onMarkChange={noop}
        revealedRoles={revealedRoles}
        unknownScores={frame.unknownScores}
        speakingId={frame.speakingId}
        {...(withHistory ? { history, compact } : {})}
      />
    </WhoIsFakerStoreScope>
  );

  return (
    <ReplayRoom
      view={view}
      load={load}
      omitted={replay.round.omitted}
      title={GAME_LABELS.faker}
      roomId={roomId}
      onLeave={onLeave}
      center={
        <FakerRoomHeaderCenter
          day={snapshot.status.day}
          dayVisible={Boolean(frame.scene)}
          isQuestioner={false}
          isSpectator={false}
          globalWords={frame.scene ? frame.privateState.globalWords : undefined}
          privateInfoVisible={false}
          assignedWordText={undefined}
          dockSize={NO_DOCK}
          wordAnchorRef={NO_ANCHOR}
        />
      }
      players={list(false)}
      column={
        <FakerRoomPlayerAside
          historyAvailable={historyAvailable}
          historyOpen={panel.historyOpen}
          onToggleHistory={panel.toggleHistory}
          panelId={panel.panelId}
          toggleRef={panel.toggleRef}
          onSettled={panel.onSidebarSettled}
          list={list(panel.historyRendered)}
        />
      }
      inert={panel.gameInert}
      openDrawer={panel.openDrawer}
      onDrawerChange={panel.onDrawerChange}
      drawers={
        historyAvailable
          ? [
              {
                key: "history",
                icon: History,
                label: panel.historyDrawerOpen ? "收起发言历史" : "展开发言历史",
                side: "left",
                title: "发言历史",
                closeFrom: "md",
                className: "w-full",
                content: list(true, true),
              },
            ]
          : []
      }
      stageKey={frame.phaseKey}
    >
      <WhoIsFakerStoreScope value={store}>
        <FakerScene
          snapshot={snapshot}
          scene={frame.scene}
          speakingId={frame.speakingId}
          totalsKnown={replay.round.seats.every(({ total }) => total !== null)}
          revealed={revealed}
        />
      </WhoIsFakerStoreScope>
    </ReplayRoom>
  );
}
