import type { ReactNode } from "react";
import { UserRound } from "lucide-react";
import { SealedCard } from "./SealedCard";

/** 还没揭晓的角色，竖框与角色答案卡同一档大小。 */
export function SealedCharacter({
  title = "这是哪位角色？",
  note,
  badges,
}: {
  title?: string;
  note?: string;
  badges?: ReactNode;
}) {
  return (
    <SealedCard
      icon={UserRound}
      frameClassName="h-32 w-24"
      title={title}
      note={note}
      badges={badges}
    />
  );
}
