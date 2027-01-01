import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Copy } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { iconToggle } from "@/lib/motion/NamedMoves";
import {
  ruleCopySources,
  type RuleCopyExclude,
  type RuleCopyScope,
  type RuleCopySource,
} from "@/lib/tournament/RuleCopy";
import { RULE_SECTION_TEXT, RULE_SECTIONS } from "@/lib/tournament/Rules";
import { useCEETournamentScope } from "../CEETournamentScope";

const SCOPE_OPTIONS: readonly { value: RuleCopyScope; label: string }[] = [
  { value: "all", label: "全部规则" },
  ...RULE_SECTIONS.map((section) => ({ value: section, label: RULE_SECTION_TEXT[section] })),
];

/**
 * 从当前赛事已有的赛事通用规则、阶段或对局中复制数值，支持整份或单段复制。
 * 没有任何可复制来源时自动隐藏，不占版面。
 */
export function CEETournamentRuleCopyBar({
  excludeStageId,
  excludeMatchId,
  target,
  stagePath,
  onCopy,
}: RuleCopyExclude & {
  target: "通用规则" | "本阶段" | "本场";
  stagePath?: (stageId: string) => string | null;
  onCopy: (source: RuleCopySource, scope: RuleCopyScope) => void;
}) {
  const { view } = useCEETournamentScope();
  const sources = ruleCopySources(view, { excludeStageId, excludeMatchId }).filter(
    (source) => target !== "通用规则" || source.kind !== "tournament"
  );
  const [selectedKey, setSelectedKey] = useState("");
  const [scope, setScope] = useState<RuleCopyScope | "">("");
  const [copied, setCopied] = useState(false);
  if (!sources.length) return null;

  // 来源被删除时不能悄悄换成第一项，预览和复制都只认操作者点过的那一份。
  const active = sources.find((source) => source.key === selectedKey);
  const editPath = active?.kind === "stage" ? stagePath?.(active.stageId) : null;

  const apply = () => {
    if (!active || !scope) return;
    onCopy(active, scope);
    setCopied(true);
  };

  return (
    <div
      role="group"
      aria-label="复制已有规则数值"
      className="flex flex-wrap items-center gap-2 rounded-md border bg-muted/35 p-2.5 text-xs"
    >
      <div className="flex min-w-0 flex-[2_1_14rem] items-center gap-2">
        <span className="shrink-0 font-medium">复制来源</span>
        <Select
          value={active?.key ?? ""}
          onValueChange={(next) => {
            setSelectedKey(next);
            setScope("");
            setCopied(false);
          }}
        >
          <SelectTrigger aria-label="复制来源" className="h-8 min-w-0 flex-1 bg-background text-xs">
            <SelectValue placeholder="选择已保存的规则" />
          </SelectTrigger>
          <SelectContent>
            {sources.map((source) => (
              <SelectItem key={source.key} value={source.key}>
                {source.group} · {source.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="flex min-w-0 flex-[1_1_14rem] items-center gap-2">
        <Select
          value={active ? scope : ""}
          disabled={!active}
          onValueChange={(next) => {
            setScope(next as RuleCopyScope);
            setCopied(false);
          }}
        >
          <SelectTrigger aria-label="复制范围" className="h-8 min-w-0 flex-1 bg-background text-xs">
            <SelectValue placeholder="复制范围" />
          </SelectTrigger>
          <SelectContent>
            {SCOPE_OPTIONS.map((option) => (
              <SelectItem key={option.value} value={option.value}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 shrink-0"
          disabled={!active || !scope}
          onClick={apply}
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
          <span aria-live="polite">{active && copied ? "已复制" : `复制到${target}`}</span>
        </Button>
      </div>
      {active ? (
        <div className="flex w-full flex-wrap items-center justify-between gap-x-2 text-muted-foreground">
          <span aria-live="polite">
            来源的题目设置 · {active.settingsFrom} ·{" "}
            {active.rules.settings.nonstopMode ? "血战开启" : "血战关闭"}
          </span>
          {editPath ? (
            <Button variant="link" size="sm" className="h-7 px-0" asChild>
              <Link replace to={editPath}>
                编辑此阶段
              </Link>
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
