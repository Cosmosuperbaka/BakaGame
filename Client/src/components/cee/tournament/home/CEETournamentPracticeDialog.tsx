import { useMemo, useState } from "react";
import { AnimatePresence, motion, useIsPresent } from "framer-motion";
import { FlaskConical, Search } from "lucide-react";
import type {
  CEETournamentMatchEntry,
  CEETournamentPayload,
  CEETournamentPracticeSetup,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { CEETournamentStaleNotice } from "@/components/cee/tournament/CEETournamentStaleNotice";
import { useCreatePractice } from "@/hooks/UseCEEPracticeCreate";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { phaseSwap } from "@/lib/motion/Choreography";
import { optionTappable } from "@/lib/motion/Feedback";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import type { OriginPoint } from "@/lib/motion/Origin";
import { matchEntrants, tournamentEntrants } from "@/lib/tournament/Entrants";
import { nodeTitle } from "@/lib/tournament/Labels";
import { practiceSourceOf } from "@/lib/tournament/Practice";
import {
  defaultPracticeSetup,
  sanitizePracticeSetup,
  validatePracticeSetup,
} from "@/lib/tournament/PracticeSetup";
import {
  matchRules,
  contestOf,
  RULE_SECTION_TEXT,
  RULE_SECTIONS,
  ruleFacts,
  stageContest,
} from "@/lib/tournament/Rules";
import { cn } from "@/lib/Utils";
import type { ProtocolError } from "@/lib/WebsocketClient";
import { CEETournamentPracticeCustomForm } from "./CEETournamentPracticeCustomForm";

type PracticeSource = CEETournamentPayload<"cee.tournament.practiceCreate">["source"];
type PracticeMode = "copy" | "custom";

interface PracticeOption {
  key: string;
  group: string;
  title: string;
  sides: string;
  statusText: string;
  source: PracticeSource;
  facts: { label: string; text: string }[];
}

const MATCH_STATUS_LABEL: Record<CEETournamentMatchEntry["status"], string> = {
  waiting: "未开打",
  live: "进行中",
  done: "已打完",
  expired: "待裁定",
};

const MODE_OPTIONS: { value: PracticeMode; label: string }[] = [
  { value: "copy", label: "复制对局" },
  { value: "custom", label: "自定义设置" },
];

function rulesSummary(
  view: CEETournamentView,
  stage: CEETournamentStageView | undefined,
  match: CEETournamentMatchEntry | undefined,
  entrantCount: number
) {
  const rules = matchRules(view.rules, stage?.rules, match);
  const contest = stage ? stageContest(stage) : contestOf(entrantCount);
  return RULE_SECTIONS.flatMap((section) => {
    const text = ruleFacts(section, rules, contest).join("，");
    return text ? [{ label: RULE_SECTION_TEXT[section], text }] : [];
  });
}

function matchPracticeOptions(
  view: CEETournamentView,
  entrants: ReturnType<typeof tournamentEntrants>
): { options: PracticeOption[]; usedNodeIds: Set<string> } {
  const options: PracticeOption[] = [];
  const usedNodeIds = new Set<string>();
  for (const match of view.matches) {
    if (match.nodeId) usedNodeIds.add(match.nodeId);
    const source = practiceSourceOf({ nodeId: match.nodeId, title: match.title, match });
    if (!source) continue;
    const stage = view.stages.find(
      ({ id, nodes }) =>
        id === match.exhibition?.stageId || nodes.some((node) => node.id === match.nodeId)
    );
    const sideNames = matchEntrants(match, entrants).map(({ name }) => name);
    options.push({
      key: `match:${match.id}`,
      group: match.exhibition ? "表演赛" : (stage?.name ?? "已安排对局"),
      title: match.title,
      sides: sideNames.join(sideNames.length > 2 ? "、" : " 对 "),
      statusText: MATCH_STATUS_LABEL[match.status],
      source,
      facts: rulesSummary(view, stage, match, sideNames.length),
    });
  }
  return { options, usedNodeIds };
}

function nodePracticeOptions(
  view: CEETournamentView,
  entrants: ReturnType<typeof tournamentEntrants>,
  usedNodeIds: ReadonlySet<string>
): PracticeOption[] {
  const options: PracticeOption[] = [];
  for (const stage of view.stages) {
    if (stage.format.kind === "split") continue;
    for (const node of stage.nodes) {
      if (node.status === "bye" || node.status === "skipped" || usedNodeIds.has(node.id)) continue;
      const title = nodeTitle(node, stage);
      const source = practiceSourceOf({ nodeId: node.id, title });
      if (!source) continue;
      const sideNames = node.slots.map(
        ({ entrantId }) => (entrantId && entrants.get(entrantId)?.name) || "待定"
      );
      options.push({
        key: `node:${node.id}`,
        group: stage.name,
        title,
        sides: sideNames.join(sideNames.length > 2 ? "、" : " 对 "),
        statusText: node.status === "ready" ? "待安排" : "未开排",
        source,
        facts: rulesSummary(view, stage, undefined, sideNames.length),
      });
    }
  }
  return options;
}

function collectPracticeOptions(view: CEETournamentView): PracticeOption[] {
  const entrants = tournamentEntrants(view);
  const { options, usedNodeIds } = matchPracticeOptions(view, entrants);
  return [...options, ...nodePracticeOptions(view, entrants, usedNodeIds)];
}

function CopyPracticePanel({
  options,
  query,
  onQueryChange,
  selected,
  onSelect,
}: {
  options: PracticeOption[];
  query: string;
  onQueryChange: (value: string) => void;
  selected: PracticeOption | null;
  onSelect: (key: string) => void;
}) {
  const [, scrollRef] = useScrollFade<HTMLDivElement>("y");
  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      normalized
        ? options.filter((item) =>
            `${item.group} ${item.title} ${item.sides}`.toLowerCase().includes(normalized)
          )
        : options,
    [options, normalized]
  );

  const grouped = useMemo(() => {
    const map = new Map<string, PracticeOption[]>();
    for (const item of filtered) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [filtered]);

  if (!options.length) {
    return (
      <p className="py-6 text-center text-sm text-muted-foreground">
        赛程尚未安排可复制的对局或场次，可切换到「自定义设置」自行开房。
      </p>
    );
  }

  return (
    <div className="space-y-4">
      <div className="relative">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          placeholder="搜索阶段、场次或参赛方"
          aria-label="搜索训练房来源"
          className="pl-9"
        />
      </div>
      <div
        ref={scrollRef}
        role="radiogroup"
        aria-label="选择要复制的对局"
        className="scrollbar-hidden scroll-fade-y max-h-64 space-y-3 overflow-y-auto pr-1"
      >
        <PresenceBoundary>
          <AnimatePresence initial={false} mode="wait">
            {grouped.length ? (
              <motion.div
                key="results"
                variants={fadeSwap}
                initial="initial"
                animate="animate"
                exit="exit"
                className="space-y-3"
              >
                {grouped.map(([group, items]) => (
                  <div key={group} className="space-y-1.5">
                    <p className="font-ui text-xs text-muted-foreground">{group}</p>
                    <div className="grid gap-1.5">
                      {items.map((item) => {
                        const active = selected?.key === item.key;
                        return (
                          <motion.button
                            key={item.key}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            {...optionTappable}
                            onClick={() => onSelect(item.key)}
                            className={cn(
                              "flex w-full cursor-pointer flex-col gap-0.5 rounded-md border px-3 py-2 text-left transition-colors",
                              active
                                ? "border-primary bg-primary/8"
                                : "bg-background hover:border-primary/40"
                            )}
                          >
                            <span className="flex items-center justify-between gap-2 text-sm">
                              <span className="min-w-0 truncate font-medium">{item.title}</span>
                              <span className="shrink-0 font-ui text-xs text-muted-foreground">
                                {item.statusText}
                              </span>
                            </span>
                            <span className="truncate text-xs text-muted-foreground">
                              {item.sides}
                            </span>
                          </motion.button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </motion.div>
            ) : (
              <motion.p
                key="empty"
                variants={fadeSwap}
                initial="initial"
                animate="animate"
                exit="exit"
                className="py-6 text-center text-sm text-muted-foreground"
              >
                没有匹配的对局或场次。
              </motion.p>
            )}
          </AnimatePresence>
        </PresenceBoundary>
      </div>
      <PresenceBoundary>
        <AnimatePresence initial={false} mode="wait">
          {selected ? (
            <motion.dl
              key={selected.key}
              variants={fadeSwap}
              initial="initial"
              animate="animate"
              exit="exit"
              aria-label="即将复制的规则摘要"
              className="space-y-1.5 rounded-md border bg-muted/35 px-3 py-2.5 text-xs"
            >
              {selected.facts.map(({ label, text }) => (
                <div key={label} className="flex gap-2">
                  <dt className="w-16 shrink-0 font-ui text-muted-foreground">{label}</dt>
                  <dd className="min-w-0 text-foreground">{text}</dd>
                </div>
              ))}
            </motion.dl>
          ) : null}
        </AnimatePresence>
      </PresenceBoundary>
    </div>
  );
}

interface PracticeDialogBodyProps {
  view: CEETournamentView;
  live: boolean;
  failure?: ProtocolError | null;
  onRetry?: () => void;
  onClose: () => void;
}

function PracticeDialogBody({ view, live, failure, onRetry, onClose }: PracticeDialogBodyProps) {
  const options = useMemo(() => collectPracticeOptions(view), [view]);
  const [mode, setMode] = useState<PracticeMode>(() => (options.length > 0 ? "copy" : "custom"));
  const [query, setQuery] = useState("");
  const [selectedKey, setSelectedKey] = useState("");
  const [customSetup, setCustomSetup] = useState<CEETournamentPracticeSetup>(() =>
    defaultPracticeSetup(view)
  );
  const [copying, setCopying] = useState(false);
  const present = useIsPresent();
  const active = present && live;
  const practice = useCreatePractice(view.id, active, onClose);

  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      normalized
        ? options.filter((item) =>
            `${item.group} ${item.title} ${item.sides}`.toLowerCase().includes(normalized)
          )
        : options,
    [options, normalized]
  );
  const selected = filtered.find((item) => item.key === selectedKey) ?? filtered[0] ?? null;
  const customError = mode === "custom" ? validatePracticeSetup(customSetup) : null;
  const canCreate =
    active && !copying && (mode === "copy" ? Boolean(selected) : customError === null);

  const submit = () => {
    if (!canCreate || practice.busy) return;
    if (mode === "copy") {
      if (selected) void practice.create(selected.source);
      return;
    }
    void practice.create({ custom: sanitizePracticeSetup(customSetup) });
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <FlaskConical aria-hidden="true" className="size-4 text-primary" />
          创建训练房
        </DialogTitle>
        <DialogDescription>
          复制任意对局或场次，或自定义参赛方与规则并按项复制已有数值；不会计入正式赛事。
        </DialogDescription>
      </DialogHeader>
      {!live ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span role="status">设置已保留，赛事同步后可继续。</span>
          <CEETournamentStaleNotice stale failure={failure} onRetry={onRetry} />
        </div>
      ) : null}
      <DialogBody>
        <div className="space-y-4" inert={!active || practice.busy}>
          <SegmentedControl
            aria-label="训练房创建方式"
            value={mode}
            options={MODE_OPTIONS}
            onValueChange={setMode}
          />
          <PresenceBoundary>
            <AnimatePresence initial={false} mode="wait">
              <motion.div
                key={mode}
                variants={phaseSwap}
                initial="initial"
                animate="animate"
                exit="exit"
              >
                {mode === "copy" ? (
                  <CopyPracticePanel
                    options={options}
                    query={query}
                    onQueryChange={setQuery}
                    selected={selected}
                    onSelect={setSelectedKey}
                  />
                ) : (
                  <CEETournamentPracticeCustomForm
                    view={view}
                    setup={customSetup}
                    onChange={setCustomSetup}
                    copying={copying}
                    onCopyingChange={setCopying}
                    disabled={!active || practice.busy}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </PresenceBoundary>
        </div>
      </DialogBody>
      <DialogFooter className="flex-wrap items-center gap-2">
        <AnimatePresence initial={false}>
          {customError ? (
            <motion.p
              key="error"
              role="alert"
              variants={fadeSwap}
              initial="initial"
              animate="animate"
              exit="exit"
              className="mr-auto text-xs text-destructive"
            >
              {customError}
            </motion.p>
          ) : null}
        </AnimatePresence>
        <Button variant="outline" onClick={onClose} disabled={live && practice.busy}>
          取消
        </Button>
        <Button disabled={!canCreate} loading={practice.busy} onClick={submit}>
          <FlaskConical aria-hidden="true" />
          创建训练房
        </Button>
      </DialogFooter>
    </>
  );
}

/**
 * 赛事内唯一的训练房创建入口：支持复制任意对局或场次，也支持自定义设置并从赛事/阶段/对局逐项读取数值。
 * 每次重新打开时按最新赛事视图重建表单状态，关闭期间保持原内容以免打断退场动画。
 */
export function CEETournamentPracticeDialog({
  open,
  origin,
  ...body
}: PracticeDialogBodyProps & {
  open: boolean;
  origin: OriginPoint | null;
}) {
  const [prevOpen, setPrevOpen] = useState(open);
  const [sessionId, setSessionId] = useState(0);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) setSessionId((current) => current + 1);
  }

  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || body.onClose()}>
      <DialogContent framed className="max-w-2xl">
        <PracticeDialogBody key={sessionId} {...body} />
      </DialogContent>
    </Dialog>
  );
}
