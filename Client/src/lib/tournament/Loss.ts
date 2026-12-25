import type { CEETournamentLoss, CEETournamentView } from "@bakagame/shared";
import { afterName, drawTitle, placingTitle, TOURNAMENT_MATCH_STATUS_TEXT } from "./Labels";
import { locateMatch } from "./Locate";

/** 强行改动会作废的一处：是哪一处，现在走到哪了。 */
export interface LossLine {
  key: string;
  title: string;
  /** 抽签与排好的对阵没有「走到哪了」，为 null。 */
  status: string | null;
}

/** 把会跟着作废的抽签、对阵与对局逐条写出来，先对阵后对局。 */
export function lossLines(
  view: Pick<CEETournamentView, "stages" | "matches">,
  { draws, matchIds }: CEETournamentLoss
): LossLine[] {
  return [
    ...draws.flatMap(({ stageId, round }) => {
      const stage = view.stages.find(({ id }) => id === stageId);
      if (!stage) return [];
      const title = (stage.pairing === "manual" ? placingTitle : drawTitle)(round, stage);
      return [{ key: `${stageId}:${round}`, title: afterName(stage.name, title), status: null }];
    }),
    ...matchIds.flatMap((matchId) => {
      const place = locateMatch(view, { nodeId: null, matchId });
      if (!place?.match) return [];
      return [
        {
          key: matchId,
          title: place.full,
          status: TOURNAMENT_MATCH_STATUS_TEXT[place.match.status],
        },
      ];
    }),
  ];
}
