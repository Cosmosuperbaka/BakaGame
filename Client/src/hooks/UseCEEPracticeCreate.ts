import type { CEETournamentPayload } from "@bakagame/shared";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { tournamentMatchPath } from "@/lib/tournament/Labels";

type PracticeSource = CEETournamentPayload<"cee.tournament.practiceCreate">["source"];

/** 开一间练习房并在成功后直接进入；连点按来源加锁防重，失败统一弹中文提示。 */
export function useCreatePractice(tournamentId: string, onCreated?: () => void) {
  const { run, busy, isPending } = useCEETournamentAction();
  const navigate = usePageNavigate();
  const keyOf = (source: PracticeSource) =>
    "custom" in source
      ? "practice:custom"
      : "nodeId" in source
        ? `practice:node:${source.nodeId}`
        : `practice:match:${source.matchId}`;
  const create = async (source: PracticeSource) => {
    const reply = await run(
      "cee.tournament.practiceCreate",
      { tournamentId, source },
      { key: keyOf(source) }
    );
    if (!reply) return;
    onCreated?.();
    void navigate(tournamentMatchPath(tournamentId, reply.matchId));
  };
  return {
    create,
    busy,
    isPending: (source: PracticeSource) => isPending(keyOf(source)),
  };
}
