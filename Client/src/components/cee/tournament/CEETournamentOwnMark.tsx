import { cn } from "@/lib/Utils";

/** 名单与榜单里本人（或自己队伍）那一行左缘的一道主色；所在的行要能给它定位。 */
export const CEETournamentOwnMark = ({
  className = "inset-y-2 left-0",
}: {
  className?: string;
}) => <span aria-hidden="true" className={cn("absolute w-0.5 bg-primary", className)} />;
