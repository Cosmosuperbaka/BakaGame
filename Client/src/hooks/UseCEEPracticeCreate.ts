import { useLayoutEffect, useRef } from "react";
import type { CEETournamentPayload } from "@bakagame/shared";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { tournamentMatchPath } from "@/lib/tournament/Labels";

type PracticeSource = CEETournamentPayload<"cee.tournament.practiceCreate">["source"];

/** 开一间练习房并在成功后直接进入；连点按来源加锁防重，失败统一弹中文提示。 */
export function useCreatePractice(tournamentId: string, active: boolean, onCreated: () => void) {
  const { run, busy, isPending } = useCEETournamentAction();
  const navigate = usePageNavigate();
  // 关闭时退场动画会保留旧表单。只有发起请求的那次打开仍有效，才能关窗和跳转。
  const session = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    if (!active) return;
    session.current = Symbol("practice");
    return () => {
      session.current = null;
    };
  }, [active, tournamentId]);
  const keyOf = (source: PracticeSource) =>
    "custom" in source
      ? "practice:custom"
      : "nodeId" in source
        ? `practice:node:${source.nodeId}`
        : `practice:match:${source.matchId}`;
  const create = async (source: PracticeSource) => {
    const owner = session.current;
    if (!owner) return;
    const reply = await run(
      "cee.tournament.practiceCreate",
      { tournamentId, source },
      { key: keyOf(source) }
    );
    if (!reply || session.current !== owner) return;
    onCreated();
    void navigate(tournamentMatchPath(tournamentId, reply.matchId));
  };
  return {
    create,
    busy,
    isPending: (source: PracticeSource) => isPending(keyOf(source)),
  };
}
