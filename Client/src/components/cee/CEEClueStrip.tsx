import { Check } from "lucide-react";
import type { CEEFeedback } from "@bakagame/shared";
import { ClampedText } from "@/components/ui/ClampedText";

/** 共同作品：每部作品前立一道书脊，有几部一眼数得清；默认最多两行，放不下时用右上角的箭头展开。 */
function SharedWorks({ works }: { works: CEEFeedback["sharedAppearances"] }) {
  return (
    <div className="cee-clue-works">
      <span>共同作品</span>
      <ClampedText label="共同作品" toggleClassName="text-success">
        {works.map((work, index) => (
          <span key={`${index}:${work.id}`} className="cee-clue-work">
            {work.nameCn || work.name || `作品 ${work.id}`}
          </span>
        ))}
      </ClampedText>
    </div>
  );
}

/** 游戏专属标签：一个分区一枚双段标签，左段是分区名、右段是取值；对上的取值转绿并带勾。 */
function ExtraTags({ groups }: { groups: CEEFeedback["extraTags"] }) {
  return (
    <ul className="cee-clue-specs" aria-label="游戏专属标签">
      {groups.map((group) => (
        <li
          key={group.section}
          className="cee-clue-spec"
          data-hit={group.tags.some((tag) => tag.matched) || undefined}
        >
          <span className="cee-clue-spec-name">{group.section}</span>
          <span className="cee-clue-spec-values">
            {group.tags.map((tag) => (
              <span key={tag.text} data-hit={tag.matched || undefined}>
                {tag.text}
                {tag.matched ? <Check role="img" aria-label="匹配" /> : null}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** 一次猜测下方的整行线索：共同作品在上，游戏专属标签在下，没有的那样不占位。 */
export function CEEClueStrip({ feedback }: { feedback: CEEFeedback }) {
  return (
    <>
      {feedback.sharedAppearances.length ? (
        <SharedWorks works={feedback.sharedAppearances} />
      ) : null}
      {feedback.extraTags.length ? <ExtraTags groups={feedback.extraTags} /> : null}
    </>
  );
}
