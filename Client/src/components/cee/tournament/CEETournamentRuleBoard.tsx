import type { CEETournamentClue, CEETournamentMatchRules } from "@bakagame/shared";
import { CEE_TOURNAMENT_CLUES } from "@bakagame/shared/values";
import {
  RULE_SECTION_TEXT,
  RULE_SECTIONS,
  spokenRules,
  TOURNAMENT_CLUE_TEXT,
  winParts,
  type RuleContest,
  type RuleFigure,
  type RuleLine,
  type RuleSection,
} from "@/lib/tournament/Rules";
import { cn } from "@/lib/Utils";
import {
  CEETournamentRuleNote,
  CLUE_ICON,
  RULE_SECTION_ICON,
  RULE_TOPIC_ICON,
} from "./CEETournamentRuleMarks";

/** 一局打到什么时候算赢：最要紧的数写大。 */
function Goal({ win }: { win: CEETournamentMatchRules["scoring"]["win"] }) {
  const [before, value, after] = winParts(win);
  return (
    <p className="font-serif text-lg leading-snug font-semibold sm:text-xl">
      {before}{" "}
      <span className="px-0.5 align-[-0.06em] text-4xl leading-none text-primary tabular-nums sm:text-5xl">
        {value}
      </span>{" "}
      {after}
    </p>
  );
}

/** 就是一个数的几条并排摆开，先看数，再看说的是什么。 */
function Figures({ figures }: { figures: readonly RuleFigure[] }) {
  return (
    <dl className="flex flex-wrap gap-x-7 gap-y-2 pb-1">
      {figures.map(({ value, unit, label }) => (
        <div key={label} className="flex flex-col-reverse">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-serif text-3xl leading-tight font-semibold tabular-nums">
            {value}
            <span className="pl-1 text-sm font-normal text-muted-foreground">{unit}</span>
          </dd>
        </div>
      ))}
    </dl>
  );
}

function ClueRow({
  label,
  clues,
  given,
}: {
  label: string;
  clues: readonly CEETournamentClue[];
  given: boolean;
}) {
  if (!clues.length) return null;
  return (
    <div className="space-y-1.5">
      <p className="text-xs text-muted-foreground">{label}</p>
      <ul aria-label={label} className="flex flex-wrap gap-1.5">
        {clues.map((clue) => {
          const Icon = CLUE_ICON[clue];
          return (
            <li
              key={clue}
              className={cn(
                "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
                given ? "bg-background" : "border-dashed text-muted-foreground"
              )}
            >
              <Icon
                aria-hidden="true"
                className={cn("size-3.5 shrink-0", given ? "text-primary/70" : "opacity-60")}
              />
              {TOURNAMENT_CLUE_TEXT[clue]}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
/** 猜错之后能看到哪些、看不到哪些，各一排。 */
function Clues({ clues }: { clues: readonly CEETournamentClue[] }) {
  const given = CEE_TOURNAMENT_CLUES.filter((clue) => clues.includes(clue));
  const withheld = CEE_TOURNAMENT_CLUES.filter((clue) => !clues.includes(clue));
  return (
    <>
      <ClueRow label="猜错后告诉选手" clues={given} given />
      <ClueRow label={given.length ? "不告诉" : "一样都不告诉"} clues={withheld} given={false} />
    </>
  );
}

function Lines({ lines }: { lines: readonly RuleLine[] }) {
  const figures = lines.flatMap(({ figure }) => figure ?? []);
  // 怎么算赢已经写在最上面。
  const notes = lines.filter(({ topic, figure }) => !figure && topic !== "goal");
  return (
    <>
      {figures.length ? <Figures figures={figures} /> : null}
      {notes.length ? (
        <ul className="space-y-1.5 text-sm leading-relaxed text-muted-foreground">
          {notes.map(({ topic, text }) => (
            <CEETournamentRuleNote key={text} icon={RULE_TOPIC_ICON[topic]} text={text} />
          ))}
        </ul>
      ) : null}
    </>
  );
}

/** 人气区间只有一句、多半还不限，并进「题目」里说，不单占一段。 */
const BOARD_SECTIONS = RULE_SECTIONS.filter((section) => section !== "answerPopularity");
const boardLines = (...[section, ...rest]: Parameters<typeof spokenRules>): RuleLine[] => [
  ...spokenRules(section, ...rest),
  ...(section === "settings" ? spokenRules("answerPopularity", ...rest) : []),
];

function Section({
  section,
  heading: Heading,
  rules,
  contest,
}: {
  section: RuleSection;
  heading: "h3" | "h4";
  rules: CEETournamentMatchRules;
  contest: RuleContest;
}) {
  const Icon = RULE_SECTION_ICON[section];
  return (
    <section data-section={section} className="min-w-0 space-y-2.5 border-t pt-3">
      <Heading className="flex items-center gap-2 text-sm font-semibold">
        <Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
        {RULE_SECTION_TEXT[section]}
      </Heading>
      {section === "clues" ? (
        <Clues clues={rules.clues} />
      ) : (
        <Lines lines={boardLines(section, rules, contest)} />
      )}
    </section>
  );
}

/** 给人看的一整份规则：先说怎么算赢，再分四段。数写大，其余每句配一枚图标，扫一眼就能找到要看的那条。 */
export function CEETournamentRuleBoard({
  rules,
  contest,
  heading,
}: {
  rules: CEETournamentMatchRules;
  contest: RuleContest;
  /** 四段的标题是第几级，看它摆在哪里。 */
  heading: "h3" | "h4";
}) {
  return (
    <div className="space-y-4">
      <Goal win={rules.scoring.win} />
      <div className="cee-rule-sections grid gap-x-8 gap-y-5 sm:grid-cols-2">
        {BOARD_SECTIONS.map((section) => (
          <Section
            key={section}
            section={section}
            heading={heading}
            rules={rules}
            contest={contest}
          />
        ))}
      </div>
    </div>
  );
}
