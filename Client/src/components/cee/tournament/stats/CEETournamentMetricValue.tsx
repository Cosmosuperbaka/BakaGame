import type { CEETournamentMetric } from "@bakagame/shared";
import { metricTone, metricValue, type MetricTone } from "@/lib/tournament/Stats";

const TONE_CLASS: Record<MetricTone, string> = {
  good: "text-success",
  even: "text-muted-foreground",
  poor: "text-destructive",
};

/** 一项数据的数字。Rating 与摆动带颜色：好的绿，不好的红，平平的灰。 */
export function CEETournamentMetricValue({
  metric,
  value,
}: {
  metric: CEETournamentMetric;
  value: number;
}) {
  const text = metricValue(metric, value);
  const tone = metricTone(metric, value);
  return tone ? <span className={TONE_CLASS[tone]}>{text}</span> : text;
}
