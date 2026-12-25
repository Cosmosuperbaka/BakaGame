import { useState } from "react";
import { motion } from "framer-motion";
import type { CEETournamentUnit } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { SettingSegmented } from "@/components/common/room/settings/ChoiceFields";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { listContainer, listItem } from "@/lib/motion/Choreography";
import { optionTappable } from "@/lib/motion/Feedback";
import { UNIT_OPTIONS } from "@/lib/tournament/Labels";
import { draftCards } from "@/lib/tournament/StageCards";
import { DEFAULT_ENTRANTS, type StageDraft } from "@/lib/tournament/StageDraft";
import { STAGE_TEMPLATES, type StageTemplate } from "@/lib/tournament/StageTemplates";
import { CEETournamentOutline } from "../bracket/CEETournamentOutline";

function TemplateCard({
  template: { name, note, least, most = LIMITS.entrants, build },
  entrants,
  unit,
  onPick,
}: {
  template: StageTemplate;
  entrants: number;
  unit: CEETournamentUnit;
  onPick: (stages: StageDraft) => void;
}) {
  // 人数不合适的照样画出样子，只是不能选。
  const fitting = Math.max(least, Math.min(most, entrants));
  const stages = build(fitting, unit);
  const cards = draftCards(stages);
  const matches = cards.reduce((total, card) => total + card.matches, 0);
  const reason =
    entrants < least ? `至少要 ${least} 方` : entrants > most ? `最多 ${most} 方` : null;
  return (
    <motion.button
      type="button"
      {...optionTappable}
      disabled={reason !== null}
      onClick={() => onPick(stages)}
      className="flex h-full w-full cursor-pointer gap-3 rounded-md border bg-card p-4 text-left font-ui text-card-foreground shadow-sm transition-colors hover:border-primary/40 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-col"
    >
      <span className="cee-template flex shrink-0 items-center">
        <CEETournamentOutline
          stages={cards.map(({ layer, format }) => ({ layer, kind: format.kind }))}
        />
      </span>
      <span className="min-w-0 space-y-1">
        <span className="block font-serif text-base font-semibold">{name}</span>
        <span className="block text-xs text-muted-foreground">{note}</span>
        <span className="block pt-1 text-xs text-muted-foreground tabular-nums">
          {reason ?? `最多 ${matches} 场`}
        </span>
      </span>
    </motion.button>
  );
}

/** 从一套常见赛制开始：先说有多少方、按队伍还是按选手，挑好后每一处都能再改。 */
export function CEETournamentTemplates({
  counts,
  onPick,
}: {
  /** 名单上现有的队伍数与选手数，作为人数的起点。 */
  counts: Record<CEETournamentUnit, number>;
  onPick: (stages: StageDraft) => void;
}) {
  const [unit, setUnit] = useState<CEETournamentUnit>(
    counts.solo > 0 && counts.team === 0 ? "solo" : "team"
  );
  const [asked, setAsked] = useState<number | null>(null);
  const present = Math.min(LIMITS.entrants, counts[unit]);
  const entrants = asked ?? (present >= 2 ? present : DEFAULT_ENTRANTS);
  return (
    <div className="space-y-5">
      <div className="grid max-w-3xl gap-x-10 gap-y-3 sm:grid-cols-2">
        <SettingSegmented
          label="参赛单位"
          value={unit}
          options={UNIT_OPTIONS}
          onValueChange={setUnit}
        />
        <SettingStepper
          label="有多少方"
          value={entrants}
          minimum={2}
          maximum={LIMITS.entrants}
          onChange={setAsked}
        />
      </div>
      <motion.ul
        variants={listContainer(STAGE_TEMPLATES.length)}
        initial="initial"
        animate="animate"
        className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
      >
        {STAGE_TEMPLATES.map((template) => (
          <motion.li key={template.key} variants={listItem}>
            <TemplateCard template={template} entrants={entrants} unit={unit} onPick={onPick} />
          </motion.li>
        ))}
      </motion.ul>
    </div>
  );
}
