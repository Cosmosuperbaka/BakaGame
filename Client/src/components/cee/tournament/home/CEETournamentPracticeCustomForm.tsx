import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import { AlertTriangle, Check, Copy, Plus, Trash2 } from "lucide-react";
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
import { Group as SelectGroup } from "@radix-ui/react-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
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
  capturePracticeScope,
  defaultPracticeSetup,
  hasPracticeScopeChanged,
  PRACTICE_BEST_OF_OPTIONS,
  PRACTICE_COPY_SCOPE_GROUPS,
  practiceCopyScopeLabel,
  practiceTemplateSources,
  type PracticeCopyScope,
} from "@/lib/tournament/PracticeSetup";
import {
  patchFullRules,
  RULE_SECTION_TEXT,
  RULE_SECTIONS,
  type RuleSection,
} from "@/lib/tournament/Rules";
import { cn } from "@/lib/Utils";
import { CEETournamentRuleFields } from "../manage/CEETournamentRuleFields";

/** 人气区间放在「题目」里一起填：手机上一排放不下五个分组。 */
const RULE_TAB_OPTIONS: { value: RuleSection; label: string }[] = RULE_SECTIONS.filter(
  (section) => section !== "answerPopularity"
).map((section) => ({ value: section, label: RULE_SECTION_TEXT[section] }));

type CopyFeedback = { token: string; tone: "success" | "warning"; text: string };

interface CustomFormProps {
  view: CEETournamentView;
  setup: CEETournamentPracticeSetup;
  onChange: Dispatch<SetStateAction<CEETournamentPracticeSetup>>;
  copying: boolean;
  onCopyingChange: (copying: boolean) => void;
  disabled: boolean;
}

function TemplateCopyBar({
  view,
  setup,
  onChange,
  copying,
  onCopyingChange,
  disabled,
}: CustomFormProps) {
  const sources = useMemo(() => practiceTemplateSources(view), [view]);
  const [selectedKey, setSelectedKey] = useState(
    () => sources.find((item) => item.kind !== "tournament")?.key ?? sources[0]?.key ?? ""
  );
  const [scope, setScope] = useState<PracticeCopyScope>("all");
  const [feedback, setFeedback] = useState<CopyFeedback | null>(null);
  const present = useIsPresent();
  const requestSeqRef = useRef(0);
  const latestSetupRef = useRef(setup);
  const { run } = useCEETournamentAction();

  useEffect(() => {
    latestSetupRef.current = setup;
  }, [setup]);

  // 切换模式开始退场、赛事失联或表单卸载时，先作废旧读取，再让创建按钮解除等待。
  useLayoutEffect(() => {
    return () => {
      requestSeqRef.current += 1;
      onCopyingChange(false);
    };
  }, [disabled, present, onCopyingChange]);

  if (!sources.length) return null;

  const active = sources.find((item) => item.key === selectedKey) ?? sources[0]!;
  const scopeLabel = practiceCopyScopeLabel(scope);
  const currentToken = `${active.key}:${scope}`;
  const copied = feedback?.token === currentToken && feedback.tone === "success";

  const cancelPending = () => {
    requestSeqRef.current += 1;
    onCopyingChange(false);
    setFeedback(null);
  };

  const applyWithGuard = (
    template: CEETournamentPracticeSetup,
    beforeSnapshot: string,
    targetScope: PracticeCopyScope,
    targetToken: string,
    sourceName: string
  ) => {
    const skipped = hasPracticeScopeChanged(beforeSnapshot, latestSetupRef.current, targetScope);
    if (!skipped) {
      onChange((latest) =>
        hasPracticeScopeChanged(beforeSnapshot, latest, targetScope)
          ? latest
          : applyPracticeTemplate(latest, template, targetScope)
      );
    }
    const label = practiceCopyScopeLabel(targetScope);
    setFeedback(
      skipped
        ? {
            token: targetToken,
            tone: "warning",
            text: `读取期间你已手动修改「${label}」，已保留当前输入`,
          }
        : {
            token: targetToken,
            tone: "success",
            text: `已从「${sourceName}」复制「${label}」`,
          }
    );
  };

  const handleCopy = async () => {
    if (disabled || !present || copying) return;
    const seq = ++requestSeqRef.current;
    const beforeSnapshot = capturePracticeScope(latestSetupRef.current, scope);
    const sourceName = `${active.group} · ${active.label}`;
    if (active.source === null) {
      applyWithGuard(defaultPracticeSetup(view), beforeSnapshot, scope, currentToken, sourceName);
      return;
    }
    onCopyingChange(true);
    const reply = await run(
      "cee.tournament.practiceTemplate",
      { tournamentId: view.id, source: active.source },
      { key: `practiceTemplate:${seq}` }
    );
    if (seq !== requestSeqRef.current) return;
    onCopyingChange(false);
    if (!reply) return;
    applyWithGuard(reply.setup, beforeSnapshot, scope, currentToken, sourceName);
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
            cancelPending();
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
            cancelPending();
          }}
        >
          <SelectTrigger
            aria-label="模板复制项"
            className="h-8 w-44 shrink-0 bg-background text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {PRACTICE_COPY_SCOPE_GROUPS.map((group) => (
              <SelectGroup key={group.label}>
                <SelectLabel className="text-2xs">{group.label}</SelectLabel>
                {group.options.map((item) => (
                  <SelectItem key={item.value} value={item.value}>
                    {item.label}
                  </SelectItem>
                ))}
              </SelectGroup>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0"
          loading={copying}
          disabled={disabled || !present}
          aria-label={copied ? `已复制 ${scopeLabel}` : "读取并复制"}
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
        <p
          role={feedback?.tone === "warning" ? "alert" : "status"}
          className={cn(
            "flex items-center gap-1.5 text-xs",
            feedback?.tone === "warning" ? "text-warning" : "text-success"
          )}
        >
          {feedback?.tone === "warning" ? (
            <AlertTriangle aria-hidden="true" className="size-3.5 shrink-0" />
          ) : (
            <Check aria-hidden="true" className="size-3.5 shrink-0" />
          )}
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
 * 自定义训练房设置表单：支持从赛事通用规则、任意阶段、对局或场次按整套、整段或单个值读取并复制，
 * 并用函数式更新与请求世代防护慢请求覆盖玩家最新输入或来源切换。
 */
export function CEETournamentPracticeCustomForm(props: CustomFormProps) {
  const { setup, onChange } = props;
  const [section, setSection] = useState<RuleSection>("scoring");
  const isBrawl = setup.sides.length > 2;
  const cuts = setup.cuts ?? [1];

  const handleRulePatch = (patch: CEETournamentRuleOverrides) => {
    onChange((latest) => {
      const rules = patchFullRules(latest.rules, patch);
      return { ...latest, rules: { ...rules, settings: { ...rules.settings, syncMode: false } } };
    });
  };

  return (
    <div className="space-y-4">
      <TemplateCopyBar {...props} />

      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        <label className="space-y-1.5 text-xs">
          <span className="font-ui text-muted-foreground">训练房标题</span>
          <Input
            value={setup.title}
            maxLength={LIMITS.titleLength}
            aria-label="训练房标题"
            placeholder="例如：半决赛规则演练"
            onChange={(event) => onChange((latest) => ({ ...latest, title: event.target.value }))}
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
              onChange((latest) => ({ ...latest, bestOf: Number(value) as CEETournamentBestOf }))
            }
          />
        </div>
      </div>

      <SettingSwitchRow
        label="没有导播时暂停"
        description="开启后，若无导播在场则自动停表。"
        checked={setup.pauseWithoutDirector}
        onCheckedChange={(pauseWithoutDirector) =>
          onChange((latest) => ({ ...latest, pauseWithoutDirector }))
        }
      />

      <SidesEditor
        sides={setup.sides}
        cuts={cuts}
        onChange={(sides, nextCuts) =>
          onChange((latest) => ({
            ...latest,
            sides,
            cuts: nextCuts,
            bestOf: sides.length > 2 ? 1 : latest.bestOf,
          }))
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
              {section === "settings" ? (
                <div className="mt-4 border-t pt-4">
                  <CEETournamentRuleFields
                    section="answerPopularity"
                    rules={setup.rules}
                    onChange={handleRulePatch}
                  />
                </div>
              ) : null}
            </motion.div>
          </AnimatePresence>
        </PresenceBoundary>
      </div>
    </div>
  );
}
