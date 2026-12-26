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

const MARKS: Record<Gender, { icon: LucideIcon; color?: string }> = {
  male: { icon: Mars, color: "text-gender-male" },
  female: { icon: Venus, color: "text-gender-female" },
  "?": { icon: QuestionMark },
};

/** 只给性别符号上色，未知问号与旁边的判定图标仍继承各自的文字色。 */
export function CEEGenderMark({ gender, className }: { gender: Gender; className?: string }) {
  const { icon: Icon, color } = MARKS[gender];
  return (
    <Icon
      className={cn("size-4 shrink-0", color, className)}
      role="img"
      aria-label={CEE_GENDER_TEXT[gender]}
    />
  );
}
