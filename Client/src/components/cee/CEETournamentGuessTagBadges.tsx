import { Check } from "lucide-react";
import type { CEETournamentGuessTags } from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";

const names = { subject: "作品", character: "角色", voice: "声优" } as const;
export function CEETournamentGuessTagBadges({ tags, extraTags }: CEETournamentGuessTags) {
  if (!tags?.length && !extraTags?.length) return null;
  return (
    <div className="flex flex-wrap gap-1" aria-label="标签反馈">
      {tags?.map(({ text, matched, kind }, index) => (
        <Badge
          key={kind + index}
          size="sm"
          variant={matched ? "matched" : "muted"}
          title={names[kind] + "标签：" + (matched ? "匹配" : "不匹配")}
        >
          <span className="sr-only">{names[kind]}：</span>
          {text}
          {matched && <Check className="size-3" role="img" aria-label="匹配" />}
        </Badge>
      ))}
      {extraTags?.map(({ section, tags: values }) => (
        <span
          key={section}
          className="inline-flex flex-wrap items-center gap-1 text-xs text-muted-foreground"
        >
          <span>{section}</span>
          {values.map(({ text, matched }, i) => (
            <Badge key={i} size="sm" variant={matched ? "matched" : "muted"}>
              {text}
              {matched && <Check className="size-3" role="img" aria-label="匹配" />}
            </Badge>
          ))}
        </span>
      ))}
    </div>
  );
}
