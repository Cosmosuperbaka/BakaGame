import type { CEETournamentAnswerPopularity } from "../../shared/CEETournamentRules";

/** 两端都算在范围内。系统抽题先筛候选，开题前再按实际拿到的角色资料核对。 */
export const fitsCEETournamentAnswerPopularity = (
  popularity: number,
  { min, max }: CEETournamentAnswerPopularity
) => (min === null || popularity >= min) && (max === null || popularity <= max);
