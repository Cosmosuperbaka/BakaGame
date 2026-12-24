import { createLucideIcon, Mars, Venus, type LucideIcon } from "lucide-react";
import type { CEECharacterView } from "@bakagame/shared";
import { cn } from "@/lib/Utils";
import { CEE_GENDER_TEXT } from "./CEEComparison";

type Gender = CEECharacterView["gender"];

/** lucide 的问号都带外框；这枚只留问号本身，大小与 ♂♀ 相当，笔画沿用同一套。 */
const QuestionMark = createLucideIcon("question-mark", [
  ["path", { d: "M7.5 8.25a4.5 4.5 0 1 1 6.6 3.98c-1.3.68-2.1 1.62-2.1 3.02v.5", key: "hook" }],
  ["path", { d: "M12 20h.01", key: "dot" }],
]);

const ICONS: Record<Gender, LucideIcon> = { female: Venus, male: Mars, "?": QuestionMark };

/** 性别符号：反馈表与答案卡共用。颜色跟随所在文字，不按性别分色；读屏照念「女 / 男 / 未知」。 */
export function CEEGenderMark({ gender, className }: { gender: Gender; className?: string }) {
  const Icon = ICONS[gender];
  return (
    <Icon
      className={cn("size-4 shrink-0", className)}
      role="img"
      aria-label={CEE_GENDER_TEXT[gender]}
    />
  );
}
