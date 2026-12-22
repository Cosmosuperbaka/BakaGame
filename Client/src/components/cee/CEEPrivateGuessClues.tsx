import type {
  CEEComparison,
  CEETournamentGuessTags,
  CEETournamentGuessValues,
} from "@bakagame/shared";
import { CEETournamentGuessTagBadges } from "./CEETournamentGuessTagBadges";
import { CEE_COMPARISON, CEE_TONE_CLASS } from "./CEEComparison";

const CLUES = [
  ["gender", "性别"],
  ["year", "最早出场"],
  ["latestYear", "最近出场"],
  ["appearancesCount", "出场作品数"],
  ["franchise", "同系列"],
  ["rating", "评分"],
  ["popularity", "热度"],
] as const;
type SafeGuessClues = CEETournamentGuessTags & {
  values?: CEETournamentGuessValues;
  feedback?: Partial<Record<(typeof CLUES)[number][0], string>>;
};
export function CEEPrivateGuessClues({ row }: { row: SafeGuessClues }) {
  return (
    <div role="group" aria-label="猜测线索" className="flex flex-wrap items-center gap-1.5">
      <CEETournamentGuessTagBadges tags={row.tags} extraTags={row.extraTags} />
      {CLUES.map(([key, field]) => {
        const comparison = row.feedback?.[key];
        if (!comparison || !Object.hasOwn(CEE_COMPARISON, comparison)) return null;
        const raw = key === "franchise" ? undefined : row.values?.[key];
        const fact =
          key === "gender"
            ? raw === "female"
              ? "女"
              : raw === "male"
                ? "男"
                : undefined
            : typeof raw === "number"
              ? raw
              : undefined;
        const unknown = comparison === "?";
        const {
          icon: Icon,
          label: hint,
          tone,
        } = CEE_COMPARISON[unknown ? "?" : (comparison as CEEComparison)];
        return (
          <span
            key={key}
            title={field + "：" + hint}
            className={
              "inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs " +
              CEE_TONE_CLASS[tone]
            }
          >
            <span>{field}</span>
            {fact !== undefined && <b className="tabular-nums">{fact}</b>}
            {unknown && <span>未知</span>}
            <Icon aria-label={hint} role="img" className="size-3.5" />
            <span className="sr-only">
              {field}：{unknown ? "?" : comparison}
            </span>
          </span>
        );
      })}
    </div>
  );
}
