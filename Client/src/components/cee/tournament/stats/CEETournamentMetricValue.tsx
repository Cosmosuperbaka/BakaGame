import type { CEETournamentMetric } from "@bakagame/shared";
import { metricValue, ratingTone, type RatingTone } from "@/lib/tournament/Stats";

const TONE_CLASS: Record<RatingTone, string> = {
  good: "text-success",
  even: "text-muted-foreground",
  poor: "text-destructive",
};

/** 一项数据的数字。只有 Rating 带颜色：打得好的绿，不好的红，平平的灰。 */
export function CEETournamentMetricValue({
  metric,
  value,
}: {
  metric: CEETournamentMetric;
  value: number;
}) {
  const text = metricValue(metric, value);
  return metric === "rating" ? <span className={TONE_CLASS[ratingTone(value)]}>{text}</span> : text;
}
