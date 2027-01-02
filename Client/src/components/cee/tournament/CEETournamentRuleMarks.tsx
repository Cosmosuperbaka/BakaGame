import type { ReactNode } from "react";
import {
  CalendarDays,
  CalendarRange,
  CircleHelp,
  Clapperboard,
  Eye,
  Flame,
  Gavel,
  Lightbulb,
  Link2,
  ListPlus,
  Lock,
  Megaphone,
  Mic,
  MonitorPlay,
  Network,
  Play,
  Puzzle,
  Repeat,
  Star,
  Swords,
  Tags,
  Target,
  Timer,
  TrendingUp,
  Trophy,
  UserRound,
  Users,
  VenusAndMars,
  WifiOff,
  type LucideIcon,
} from "lucide-react";
import type { CEETournamentClue } from "@bakagame/shared";
import {
  RULE_SECTION_TEXT,
  type RuleSection,
  type RuleTopic,
  type RuleVariant,
} from "@/lib/tournament/Rules";

// 规则旁边的小图标：一眼认出说的是哪件事，不必逐句读完。

export const RULE_SECTION_ICON: Record<RuleSection, LucideIcon> = {
  scoring: Trophy,
  settings: CircleHelp,
  answerPopularity: TrendingUp,
  clues: Lightbulb,
  flow: MonitorPlay,
};
export const RULE_TOPIC_ICON: Record<RuleTopic, LucideIcon> = {
  points: Target,
  goal: Trophy,
  tie: Swords,
  bans: Lock,
  picker: Gavel,
  scope: CalendarRange,
  cast: UserRound,
  extra: ListPlus,
  popularity: TrendingUp,
  attempts: Repeat,
  timer: Timer,
  sync: Users,
  nonstop: Flame,
  clues: Lightbulb,
  watch: Eye,
  reveal: Megaphone,
  start: Play,
  pause: WifiOff,
};
export const CLUE_ICON: Record<CEETournamentClue, LucideIcon> = {
  gender: VenusAndMars,
  popularity: Flame,
  appearancesCount: Clapperboard,
  rating: Star,
  year: CalendarDays,
  subjectTags: Tags,
  characterTags: UserRound,
  voiceActors: Mic,
  extraTags: Puzzle,
  sharedAppearances: Link2,
  franchise: Network,
};

/** 句子里的数写重，扫一眼就看到。 */
const NUMBERS = /((?:BO)?\d+(?:–\d+)?)/;
const stressNumbers = (text: string): ReactNode =>
  text.split(NUMBERS).map((part, index) =>
    index % 2 ? (
      <b key={index} className="font-semibold text-foreground tabular-nums">
        {part}
      </b>
    ) : (
      part
    )
  );

/** 一句规则：图标落在第一行的字高里，折行后对齐文字。 */
export function CEETournamentRuleNote({
  icon: Icon,
  title,
  text,
}: {
  icon: LucideIcon;
  /** 这句说的是哪一类。 */
  title?: string;
  text: string;
}) {
  return (
    <li className="flex gap-2">
      <Icon aria-hidden="true" className="mt-[0.3em] size-[1.05em] shrink-0 text-primary/70" />
      <span className="min-w-0">
        {title ? <span className="font-medium text-foreground">{title}：</span> : null}
        {stressNumbers(text)}
      </span>
    </li>
  );
}

/** 和上一级不一样的一段：先写是哪一类规则。 */
export function CEETournamentRuleVariant({
  variant: { section, facts },
}: {
  variant: RuleVariant;
}) {
  return (
    <CEETournamentRuleNote
      icon={RULE_SECTION_ICON[section]}
      title={RULE_SECTION_TEXT[section]}
      text={facts.join("，")}
    />
  );
}
