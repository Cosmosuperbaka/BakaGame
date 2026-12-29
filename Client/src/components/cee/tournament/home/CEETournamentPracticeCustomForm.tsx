import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy, Plus, Trash2 } from "lucide-react";
import type {
  CEETournamentBestOf,
  CEETournamentPracticeSetup,
  CEETournamentRuleOverrides,
  CEETournamentView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { Input } from "@/components/ui/Input";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { listItem } from "@/lib/motion/Choreography";
import { fadeSwap, iconToggle } from "@/lib/motion/NamedMoves";
import { spring } from "@/lib/motion/Transitions";
import {
  applyPracticeTemplate,
  defaultPracticeSetup,
  PRACTICE_BEST_OF_OPTIONS,
  PRACTICE_COPY_SCOPES,
  practiceTemplateSources,
  type PracticeCopyScope,
} from "@/lib/tournament/PracticeSetup";
import { RULE_SECTION_TEXT, RULE_SECTIONS, type RuleSection } from "@/lib/tournament/Rules";
import { CEETournamentRuleFields } from "../manage/CEETournamentRuleFields";

const RULE_TAB_OPTIONS = RULE_SECTIONS.map((section) => ({
  value: section,
  label: RULE_SECTION_TEXT[section],
}));

function TemplateCopyBar({
  view,
  onApply,
}: {
  view: CEETournamentView;
  onApply: (template: CEETournamentPracticeSetup, scope: PracticeCopyScope) => void;
}) {
  const sources = useMemo(() => practiceTemplateSources(view), [view]);
  const [selectedKey, setSelectedKey] = useState(
    () => sources.find((item) => item.kind !== "tournament")?.key ?? sources[0]?.key ?? ""
  );
  const [scope, setScope] = useState<PracticeCopyScope>("all");
  const [feedback, setFeedback] = useState<{ token: string; text: string } | null>(null);
  const { run, isPending } = useCEETournamentAction();

  if (!sources.length) return null;

  const active = sources.find((item) => item.key === selectedKey) ?? sources[0]!;
  const scopeLabel = PRACTICE_COPY_SCOPES.find((item) => item.value === scope)?.label ?? "整套设置";
  const currentToken = `${active.key}:${scope}`;
  const copied = feedback?.token === currentToken;
  const loading = isPending("cee.tournament.practiceTemplate");

  const handleCopy = async () => {
    let setup: CEETournamentPracticeSetup;
    if (active.source === null) {
      setup = defaultPracticeSetup(view);
    } else {
      const reply = await run(
        "cee.tournament.practiceTemplate",
        { tournamentId: view.id, source: active.source },
        { key: "cee.tournament.practiceTemplate" }
      );
      if (!reply) return;
      setup = reply.setup;
    }
    onApply(setup, scope);
    setFeedback({
      token: currentToken,
      text: `已从「${active.group} · ${active.label}」复制「${scopeLabel}」`,
    });
  };

  return (
    <div
      role="group"
      aria-label="从已有阶段或对局复制数值"
      className="space-y-2 rounded-md border bg-muted/35 p-2.5"
    >
      <div className="flex flex-wrap items-center gap-2">
        <Select
          value={active.key}
          onValueChange={(next) => {
            setSelectedKey(next);
            setFeedback(null);
          }}
        >
          <SelectTrigger
            aria-label="模板来源"
            className="h-8 min-w-40 flex-1 bg-background text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {sources.map((item) => (
              <SelectItem key={item.key} value={item.key}>
                {item.group} · {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          value={scope}
          onValueChange={(next) => {
            setScope(next as PracticeCopyScope);
            setFeedback(null);
          }}
        >
          <SelectTrigger
            aria-label="模板复制项"
            className="h-8 w-36 shrink-0 bg-background text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRACTICE_COPY_SCOPES.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0"
          loading={loading}
          onClick={() => void handleCopy()}
        >
          <AnimatePresence initial={false} mode="wait">
            <motion.span
              key={copied ? "check" : "copy"}
              variants={iconToggle}
              initial="initial"
              animate="animate"
              exit="exit"
              className="inline-flex"
            >
              {copied ? (
                <Check aria-hidden="true" className="text-success" />
              ) : (
                <Copy aria-hidden="true" />
              )}
            </motion.span>
          </AnimatePresence>
          <span aria-live="polite">{copied ? "已复制" : "读取并复制"}</span>
        </Button>
      </div>
      <CollapsibleRegion open={feedback !== null}>
        <p className="flex items-center gap-1.5 text-xs text-success">
          <Check aria-hidden="true" className="size-3.5 shrink-0" />
          <span>{feedback?.text}</span>
        </p>
      </CollapsibleRegion>
    </div>
  );
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function ensureRowIds(
  state: { ids: string[]; next: number },
  length: number
): { ids: string[]; next: number } {
  if (state.ids.length === length) return state;
  if (state.ids.length > length) return { ids: state.ids.slice(0, length), next: state.next };
  const ids = [...state.ids];
  let next = state.next;
  while (ids.length < length) ids.push(`side-${++next}`);
  return { ids, next };
}

function SidesEditor({
  sides,
  cuts,
  onChange,
}: {
  sides: CEETournamentPracticeSetup["sides"];
  cuts: number[];
  onChange: (sides: CEETournamentPracticeSetup["sides"], cuts: number[]) => void;
}) {
  const [rowState, setRowState] = useState<{ ids: string[]; next: number }>(() => ({
    ids: sides.map((_, index) => `side-${index + 1}`),
    next: sides.length,
  }));

  const currentRows = ensureRowIds(rowState, sides.length);
  if (currentRows !== rowState) setRowState(currentRows);
  const effectiveIds = currentRows.ids;

  const totalSeats = sides.reduce((sum, side) => sum + side.size, 0);
  const canAdd = sides.length < LIMITS.entrants && totalSeats < LIMITS.seatsPerMatch;

  const updateSide = (
    index: number,
    patch: Partial<CEETournamentPracticeSetup["sides"][number]>
  ) => {
    const next = sides.map((side, i) => (i === index ? { ...side, ...patch } : side));
    onChange(next, cuts);
  };

  const addSide = () => {
    if (!canAdd) return;
    let serial = sides.length + 1;
    const names = new Set(sides.map((side) => side.name));
    while (names.has(`第${serial}方`)) serial++;
    const nextNum = currentRows.next + 1;
    setRowState({ ids: [...effectiveIds, `side-${nextNum}`], next: nextNum });
    onChange([...sides, { name: `第${serial}方`, size: 1, headStart: 0 }], cuts);
  };

  const removeSide = (index: number) => {
    if (sides.length <= 2) return;
    const next = sides.filter((_, i) => i !== index);
    setRowState({ ids: effectiveIds.filter((_, i) => i !== index), next: currentRows.next });
    const nextCuts = next.length <= 2 ? [1] : cuts.filter((rank) => rank < next.length);
    onChange(next, nextCuts.length ? nextCuts : [1]);
  };

  const toggleCut = (rank: number, pressed: boolean) => {
    const set = new Set(cuts);
    if (pressed) set.add(rank);
    else if (set.size > 1) set.delete(rank);
    onChange(
      sides,
      [...set].sort((a, b) => a - b)
    );
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="font-ui text-xs text-muted-foreground tabular-nums">
          参赛方与席位（共 {sides.length} 方 / {totalSeats} 席，上限 {LIMITS.seatsPerMatch} 席）
        </span>
        <Button type="button" variant="outline" size="sm" disabled={!canAdd} onClick={addSide}>
          <Plus aria-hidden="true" />
          添加一方
        </Button>
      </div>
      <div className="space-y-2">
        <PresenceBoundary>
          <AnimatePresence initial={false}>
            {sides.map((side, index) => {
              const otherSeats = totalSeats - side.size;
              const maxSize = Math.max(1, LIMITS.seatsPerMatch - otherSeats);
              return (
                <motion.div
                  key={effectiveIds[index]}
                  variants={listItem}
                  initial="initial"
                  animate="animate"
                  exit="exit"
                  layout="position"
                  transition={{ layout: spring.settle }}
                  className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_auto] items-center gap-2"
                >
                  <Input
                    value={side.name}
                    maxLength={LIMITS.labelLength}
                    aria-label={`第${index + 1}方名称`}
                    placeholder={`第${index + 1}方`}
                    onChange={(event) => updateSide(index, { name: event.target.value })}
                  />
                  <label className="flex flex-col gap-0.5 text-[11px] text-muted-foreground">
                    <span>席位</span>
                    <Input
                      type="number"
                      min={1}
                      max={maxSize}
                      value={side.size}
                      aria-label={`第${index + 1}方席位`}
                      className="h-8 tabular-nums"
                      onChange={(event) =>
                        updateSide(index, {
                          size: clampInt(event.target.value, 1, maxSize, side.size),
                        })
                      }
                    />
                  </label>
                  <label className="flex flex-col gap-0.5 text-[11px] text-muted-foreground">
                    <span>带分</span>
                    <Input
                      type="number"
                      min={0}
                      max={LIMITS.points}
                      value={side.headStart}
                      aria-label={`第${index + 1}方初始带分`}
                      className="h-8 tabular-nums"
                      onChange={(event) =>
                        updateSide(index, {
                          headStart: clampInt(event.target.value, 0, LIMITS.points, side.headStart),
                        })
                      }
                    />
                  </label>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={`移除第${index + 1}方`}
                    disabled={sides.length <= 2}
                    onClick={() => removeSide(index)}
                    className="mt-4 size-8"
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </PresenceBoundary>
      </div>
      <CollapsibleRegion open={sides.length > 2}>
        <div
          role="group"
          aria-label="名次线"
          className="space-y-1.5 rounded-md border bg-muted/25 p-2.5"
        >
          <p className="text-xs text-muted-foreground">需要分出先后的名次线（混战固定一局）：</p>
          <div className="flex flex-wrap gap-1.5">
            {Array.from({ length: Math.max(0, sides.length - 1) }, (_, i) => i + 1).map((rank) => (
              <ToggleChip
                key={rank}
                pressed={cuts.includes(rank)}
                onPressedChange={(pressed) => toggleCut(rank, pressed)}
              >
                前 {rank} 名
              </ToggleChip>
            ))}
          </div>
        </div>
      </CollapsibleRegion>
    </div>
  );
}

/**
 * 自定义训练房设置表单：支持从赛事通用规则、任意阶段、对局或场次读取模板并逐项复制，也可完全自主配置。
 */
export function CEETournamentPracticeCustomForm({
  view,
  setup,
  onChange,
}: {
  view: CEETournamentView;
  setup: CEETournamentPracticeSetup;
  onChange: (next: CEETournamentPracticeSetup) => void;
}) {
  const [section, setSection] = useState<RuleSection>("scoring");
  const isBrawl = setup.sides.length > 2;
  const cuts = setup.cuts ?? [1];

  const handleRulePatch = (patch: CEETournamentRuleOverrides) => {
    const nextRules = { ...setup.rules, ...patch };
    nextRules.settings = { ...nextRules.settings, syncMode: false };
    onChange({ ...setup, rules: nextRules });
  };

  return (
    <div className="space-y-4">
      <TemplateCopyBar
        view={view}
        onApply={(template, scope) => onChange(applyPracticeTemplate(setup, template, scope))}
      />

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="space-y-1.5 text-xs">
          <span className="font-ui text-muted-foreground">训练房标题</span>
          <Input
            value={setup.title}
            maxLength={LIMITS.titleLength}
            aria-label="训练房标题"
            placeholder="例如：半决赛规则演练"
            onChange={(event) => onChange({ ...setup, title: event.target.value })}
          />
        </label>
        <div className="space-y-1.5 text-xs">
          <span className="block font-ui text-muted-foreground">
            局数{isBrawl ? "（混战固定 BO1）" : ""}
          </span>
          <SegmentedControl
            size="sm"
            aria-label="训练房局数"
            value={`${isBrawl ? 1 : setup.bestOf}`}
            options={PRACTICE_BEST_OF_OPTIONS.map((opt) => ({
              ...opt,
              disabled: isBrawl && opt.value !== "1",
            }))}
            onValueChange={(value) =>
              onChange({ ...setup, bestOf: Number(value) as CEETournamentBestOf })
            }
          />
        </div>
      </div>

      <SettingSwitchRow
        label="没有导播时暂停"
        description="开启后，若无导播在场则自动停表。"
        checked={setup.pauseWithoutDirector}
        onCheckedChange={(pauseWithoutDirector) => onChange({ ...setup, pauseWithoutDirector })}
      />

      <SidesEditor
        sides={setup.sides}
        cuts={cuts}
        onChange={(sides, nextCuts) =>
          onChange({
            ...setup,
            sides,
            cuts: nextCuts,
            bestOf: sides.length > 2 ? 1 : setup.bestOf,
          })
        }
      />

      <div className="space-y-3 border-t pt-3">
        <SegmentedControl
          size="sm"
          aria-label="训练房规则分组"
          value={section}
          options={RULE_TAB_OPTIONS}
          onValueChange={setSection}
          className="w-full"
        />
        <PresenceBoundary>
          <AnimatePresence initial={false} mode="wait">
            <motion.div
              key={section}
              variants={fadeSwap}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              <CEETournamentRuleFields
                section={section}
                rules={setup.rules}
                onChange={handleRulePatch}
              />
            </motion.div>
          </AnimatePresence>
        </PresenceBoundary>
      </div>
    </div>
  );
}
