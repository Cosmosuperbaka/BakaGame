import { useEffect } from "react";
import type { CEETournamentPicks, CEETournamentPredictionView } from "@bakagame/shared";
import { keepPicks, samePicks } from "@/lib/tournament/Betting";
import {
  ceeTournamentOwnDraft,
  ceeTournamentPickKey,
  useCEETournamentDraftStore,
} from "@/stores/UseCEETournamentDraftStore";

/**
 * 挑好还没保存的竞猜选择：与管理页的草稿放在一处，切页签、离开赛事页再回来都还在。
 * 存好了或改回了原样就放下；中途离开名单的参赛方不再算挑着。
 */
export function useCEETournamentPickDraft(
  tournamentId: string,
  { id, status, options }: CEETournamentPredictionView,
  saved: CEETournamentPicks
) {
  const key = ceeTournamentPickKey(tournamentId, id);
  const { put, drop } = useCEETournamentDraftStore.getState();
  const kept = useCEETournamentDraftStore(({ drafts }) => drafts[key]);
  const draft = kept && status === "open" ? (kept.list[0]!.value as CEETournamentPicks) : null;
  const picks = draft ? keepPicks(draft, options) : saved;
  const dirty = !samePicks(picks, saved);
  useEffect(() => {
    if (!dirty) drop(key);
  }, [key, dirty, drop]);
  return {
    picks,
    dirty,
    edit: (value: CEETournamentPicks) => put(key, ceeTournamentOwnDraft(value, true)),
    discard: () => drop(key),
  };
}

/** 截止了、撤掉了的竞猜存不了，它们的草稿跟着放下。 */
export function useCEETournamentPickSweep(
  tournamentId: string,
  predictions: readonly Pick<CEETournamentPredictionView, "id" | "status">[]
) {
  useEffect(() => {
    const { drafts, drop } = useCEETournamentDraftStore.getState();
    const open = new Set(
      predictions
        .filter(({ status }) => status === "open")
        .map(({ id }) => ceeTournamentPickKey(tournamentId, id))
    );
    for (const key of Object.keys(drafts))
      if (key.startsWith(ceeTournamentPickKey(tournamentId)) && !open.has(key)) drop(key);
  }, [tournamentId, predictions]);
}

/** 这届赛事有没有挑好还没保存的。 */
export const useCEETournamentPickUnsaved = (tournamentId: string): boolean =>
  useCEETournamentDraftStore(({ drafts }) =>
    Object.keys(drafts).some((key) => key.startsWith(ceeTournamentPickKey(tournamentId)))
  );
