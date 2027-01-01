import { useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ArrowLeft, ArrowLeftRight, Lock, Undo2, UserPlus } from "lucide-react";
import type { CEETournamentMemberView, CEETournamentTeam } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { DialogBody, DialogDescription, DialogFooter, DialogHeader } from "@/components/ui/Dialog";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Spinner } from "@/components/ui/Spinner";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { phaseSwap, playerRelayout } from "@/lib/motion/Choreography";
import { fadeSwap, statusGlyphSwap } from "@/lib/motion/NamedMoves";
import {
  isWrongSubQq,
  subQqProblem,
  substituteCandidates,
  type SubstituteCandidate,
  type SubstituteSeat,
  type SubstituteSide,
} from "@/lib/tournament/Substitutions";
import { cn } from "@/lib/Utils";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentDialogTitle } from "./CEETournamentDialogTitle";
import { CEETournamentSearchInput } from "./CEETournamentSearchInput";

type PickMode = "roster" | "qq";
type SeatAction = "assign" | "revoke";
type PredictionAction = "void" | "keep";
type RosterSync = "loading" | { retry: () => void } | undefined;

const MODE_OPTIONS: { value: PickMode; label: string }[] = [
  { value: "roster", label: "从名单选" },
  { value: "qq", label: "填 QQ 号" },
];
const PREDICTION_OPTIONS: { value: PredictionAction; label: string }[] = [
  { value: "void", label: "作废退款" },
  { value: "keep", label: "保留预测" },
];
const SEARCH_THRESHOLD = 6;

function RosterPicker({
  candidates,
  selectedId,
  rosterSync,
  onSelect,
}: {
  candidates: readonly SubstituteCandidate[];
  selectedId: string | null;
  rosterSync: RosterSync;
  onSelect: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const shown = wanted
    ? candidates.filter(
        ({ label, note }) =>
          label.toLowerCase().includes(wanted) || (note?.toLowerCase().includes(wanted) ?? false)
      )
    : candidates;
  if (rosterSync && rosterSync !== "loading")
    return (
      <div
        role="status"
        className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
      >
        赛事名单暂时无法读取
        <Button type="button" size="sm" variant="outline" onClick={rosterSync.retry}>
          重试名单
        </Button>
      </div>
    );
  const viewKey = rosterSync === "loading" ? "loading" : !candidates.length ? "empty" : "list";
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.div key={viewKey} variants={fadeSwap} initial="initial" animate="animate" exit="exit">
        {viewKey === "loading" ? (
          <p role="status" className="flex items-center gap-2 py-2 text-sm text-muted-foreground">
            <Spinner className="size-4" />
            正在读取赛事名单
          </p>
        ) : viewKey === "empty" ? (
          <p className="py-1 text-sm text-muted-foreground">
            名单里没有可调度的已绑定账号，请切换到「填 QQ 号」直接指定站内账号。
          </p>
        ) : (
          <div className="space-y-2.5">
            {candidates.length > SEARCH_THRESHOLD ? (
              <div className="flex max-w-xs">
                <CEETournamentSearchInput label="搜索名单" value={query} onChange={setQuery} />
              </div>
            ) : null}
            <AnimatePresence initial={false} mode="wait">
              <motion.div
                key={shown.length ? "matches" : "nomatch"}
                variants={fadeSwap}
                initial="initial"
                animate="animate"
                exit="exit"
              >
                {shown.length ? (
                  <div role="group" aria-label="选择替补成员" className="flex flex-wrap gap-1.5">
                    {shown.map(({ id, label, note }) => (
                      <ToggleChip
                        key={id}
                        pressed={selectedId === id}
                        onPressedChange={() => onSelect(id)}
                      >
                        <span>{label}</span>
                        {note ? (
                          <span className="ml-1 text-xs font-normal text-muted-foreground">
                            {note}
                          </span>
                        ) : null}
                      </ToggleChip>
                    ))}
                  </div>
                ) : (
                  <p className="text-xs text-muted-foreground">没有匹配的成员。</p>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
        )}
      </motion.div>
    </AnimatePresence>
  );
}

function QqFields({
  qqNumber,
  label,
  onQqChange,
  onLabelChange,
}: {
  qqNumber: string;
  label: string;
  onQqChange: (value: string) => void;
  onLabelChange: (value: string) => void;
}) {
  return (
    <div className="space-y-2">
      <div className="grid gap-3 sm:grid-cols-2">
        <SettingTextField
          label="QQ 号"
          value={qqNumber}
          onChange={onQqChange}
          placeholder="站内账号绑定的 QQ"
          inputMode="numeric"
          error={isWrongSubQq(qqNumber, label) ? "QQ 号是 5 到 11 位数字" : null}
        />
        <SettingTextField
          label="本场显示名（可选）"
          value={label}
          onChange={onLabelChange}
          placeholder="留空用站内昵称"
          maxLength={LIMITS.labelLength}
        />
      </div>
      <p className="text-xs text-muted-foreground">
        对方须已有站内账号；临时指派不会替他报名或授予工作人员身份。
      </p>
    </div>
  );
}

function SeatPicker({
  tournamentId,
  matchId,
  seat,
  revoking,
  candidates,
  rosterSync,
  locked,
  onDone,
  onCancel,
}: {
  tournamentId: string;
  matchId: string;
  seat: SubstituteSeat;
  revoking: boolean;
  candidates: readonly SubstituteCandidate[];
  rosterSync: RosterSync;
  locked: boolean;
  onDone: () => void;
  onCancel: () => void;
}) {
  const [mode, setMode] = useState<PickMode>("roster");
  const [predictions, setPredictions] = useState<PredictionAction>("void");
  const [memberId, setMemberId] = useState<string | null>(seat.replacement?.memberId ?? null);
  const [qqNumber, setQqNumber] = useState("");
  const [label, setLabel] = useState("");
  const form = useCEETournamentForm(() => {
    useCEEStore
      .getState()
      .showToast(
        revoking ? "已撤销替补" : seat.replacement ? "替补已改派" : "替补已指定",
        "success"
      );
    onDone();
  });

  // 选中后成员可能离开、被占用或失去同步。恢复时须重新选择，不能提交不可见的旧人选。
  const selected = !rosterSync && candidates.some(({ id }) => id === memberId);
  if (memberId !== null && !selected) setMemberId(null);
  const problem = revoking
    ? null
    : mode === "roster"
      ? selected
        ? null
        : "先选一名成员"
      : subQqProblem(qqNumber);
  const outgoing = seat.replacement?.label ?? seat.originalLabel;

  const submit = async () => {
    if (locked || problem) return;
    const replacement = revoking
      ? null
      : mode === "roster"
        ? { memberId: memberId! }
        : {
            qqNumber: qqNumber.trim(),
            ...(label.trim() ? { label: label.trim() } : {}),
          };
    await form.submit("cee.tournament.substitute", {
      tournamentId,
      matchId,
      originalId: seat.originalId,
      replacement,
      ...(predictions === "keep" ? { keepPredictions: true } : {}),
    });
  };

  return (
    <form
      className="space-y-3 rounded-md border border-border/80 bg-muted/30 p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {revoking ? (
        <p className="text-sm">
          撤下{outgoing}，由{seat.originalLabel}上场。
        </p>
      ) : (
        <>
          <SegmentedControl
            size="sm"
            aria-label={`为${seat.originalLabel}选择替补方式`}
            value={mode}
            options={MODE_OPTIONS}
            onValueChange={(next) => {
              form.reset();
              setMode(next);
            }}
          />
          <PresenceBoundary>
            <AnimatePresence initial={false} mode="popLayout">
              <motion.div
                key={mode}
                variants={phaseSwap}
                initial="initial"
                animate="animate"
                exit="exit"
              >
                {mode === "roster" ? (
                  <RosterPicker
                    candidates={candidates}
                    selectedId={memberId}
                    rosterSync={rosterSync}
                    onSelect={(id) => {
                      form.reset();
                      setMemberId(id);
                    }}
                  />
                ) : (
                  <QqFields
                    qqNumber={qqNumber}
                    label={label}
                    onQqChange={(next) => {
                      form.reset();
                      setQqNumber(next);
                    }}
                    onLabelChange={(next) => {
                      form.reset();
                      setLabel(next);
                    }}
                  />
                )}
              </motion.div>
            </AnimatePresence>
          </PresenceBoundary>
        </>
      )}
      <div className="space-y-1.5 border-t pt-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium">本场个人预测</span>
          <SegmentedControl
            size="sm"
            aria-label="本场个人预测"
            value={predictions}
            options={PREDICTION_OPTIONS}
            onValueChange={setPredictions}
          />
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground" aria-live="polite">
          {predictions === "keep"
            ? `押「${outgoing}」的注由${revoking ? `「${seat.originalLabel}」` : "新替补"}承接，按实际出场表现结算。`
            : `涉及「${outgoing}」的单场个人预测整项作废，退回所有人的本金。`}
        </p>
      </div>
      <CollapsibleRegion open={Boolean(form.error)}>
        {form.error ? <FormAlert className="text-sm">{form.error}</FormAlert> : null}
      </CollapsibleRegion>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {problem ? (
          <p className="mr-auto text-xs text-muted-foreground" aria-live="polite">
            {problem}
          </p>
        ) : null}
        <Button type="button" variant="ghost" size="sm" disabled={form.busy} onClick={onCancel}>
          取消
        </Button>
        <Button type="submit" size="sm" loading={form.busy} disabled={locked || problem !== null}>
          {revoking ? "确认撤销" : seat.replacement ? "确认改派" : "确认指定"}
        </Button>
      </div>
    </form>
  );
}

function SeatOnlineMark({ online }: { online?: boolean }) {
  if (online === undefined) return null;
  return (
    <AnimatePresence initial={false} mode="wait">
      <motion.span
        key={online ? "in" : "out"}
        variants={statusGlyphSwap}
        initial="initial"
        animate="animate"
        exit="exit"
        className={cn("text-xs", online ? "text-success" : "text-muted-foreground")}
      >
        {online ? "已到场" : "未到场"}
      </motion.span>
    </AnimatePresence>
  );
}

function SeatRow({
  tournamentId,
  matchId,
  seat,
  candidates,
  rosterSync,
  locked,
  reduced,
  editing,
  onToggleEdit,
  onCloseEdit,
}: {
  tournamentId: string;
  matchId: string;
  seat: SubstituteSeat;
  candidates: readonly SubstituteCandidate[];
  rosterSync: RosterSync;
  locked: boolean;
  reduced: boolean | null;
  editing: SeatAction | null;
  onToggleEdit: (action: SeatAction) => void;
  onCloseEdit: () => void;
}) {
  return (
    <motion.li
      layout={reduced ? false : "position"}
      transition={playerRelayout}
      className="space-y-2 border-t py-2.5 first:border-t-0"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-36">
          <AnimatePresence initial={false} mode="wait">
            {seat.replacement ? (
              <motion.div
                key={`sub-${seat.replacement.memberId}`}
                variants={fadeSwap}
                initial="initial"
                animate="animate"
                exit="exit"
                className="flex flex-wrap items-center gap-x-2 gap-y-1"
              >
                <Badge variant="active" size="xs" className="shrink-0">
                  替补
                </Badge>
                <span className="font-serif text-base font-semibold">{seat.replacement.label}</span>
                <span className="text-xs text-muted-foreground">代 {seat.originalLabel}</span>
                <SeatOnlineMark online={seat.online} />
              </motion.div>
            ) : (
              <motion.div
                key="orig"
                variants={fadeSwap}
                initial="initial"
                animate="animate"
                exit="exit"
                className="flex flex-wrap items-center gap-x-2 gap-y-1"
              >
                <span className="font-serif text-base font-medium">{seat.originalLabel}</span>
                <SeatOnlineMark online={seat.online} />
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={editing === "assign" && !locked}
            disabled={locked}
            onClick={() => onToggleEdit("assign")}
          >
            {seat.replacement ? (
              <>
                <ArrowLeftRight aria-hidden="true" />
                改派
              </>
            ) : (
              <>
                <UserPlus aria-hidden="true" />
                指定替补
              </>
            )}
          </Button>
          {seat.replacement ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              aria-expanded={editing === "revoke" && !locked}
              disabled={locked}
              onClick={() => onToggleEdit("revoke")}
            >
              <Undo2 aria-hidden="true" />
              撤销
            </Button>
          ) : null}
        </div>
      </div>
      <CollapsibleRegion open={editing !== null && !locked}>
        <SeatPicker
          key={`${editing}-${seat.replacement?.memberId ?? "new"}`}
          revoking={editing === "revoke"}
          tournamentId={tournamentId}
          matchId={matchId}
          seat={seat}
          candidates={candidates}
          rosterSync={rosterSync}
          locked={locked}
          onDone={onCloseEdit}
          onCancel={onCloseEdit}
        />
      </CollapsibleRegion>
    </motion.li>
  );
}

/** 管理员为单场每席指定、改派或撤销替补；可从赛事名单选择或填站内账号 QQ 号，第一题开出后锁定。 */
export function CEETournamentSubstituteEditor({
  tournamentId,
  matchId,
  title,
  sides,
  members,
  teams,
  rosterSync,
  locked,
  backLabel = "返回",
  onBack,
}: {
  tournamentId: string;
  matchId: string;
  title: string;
  sides: readonly SubstituteSide[];
  members: readonly CEETournamentMemberView[];
  teams: readonly CEETournamentTeam[];
  rosterSync?: RosterSync;
  locked: boolean;
  backLabel?: string;
  onBack: () => void;
}) {
  const [editing, setEditing] = useState<{ id: string; action: SeatAction } | null>(null);
  const reduced = useReducedMotion();
  return (
    <div className="flex min-h-0 min-w-0 flex-col gap-4">
      <DialogHeader>
        <CEETournamentDialogTitle title="单场替补" />
        <DialogDescription>
          只替「{title}」这一场，第一题开出后锁定；不改变报名、身份或其它场次。
        </DialogDescription>
      </DialogHeader>
      <DialogBody>
        <CollapsibleRegion open={locked}>
          <p
            role="status"
            className="mb-3 flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm"
          >
            <Lock aria-hidden="true" className="size-4 shrink-0 text-warning" />
            第一题已开出或本场已结束，替补已锁定，不能再修改。
          </p>
        </CollapsibleRegion>
        <PresenceBoundary>
          <div className="space-y-4">
            {sides.map((side) => (
              <section
                key={side.entrantId}
                aria-label={side.entrantName}
                className="rounded-md border bg-card px-3.5 py-2.5"
              >
                <h3 className="pb-1 font-ui text-xs font-semibold text-muted-foreground">
                  {side.entrantName}
                </h3>
                <ul>
                  {side.seats.map((seat) => (
                    <SeatRow
                      key={seat.originalId}
                      tournamentId={tournamentId}
                      matchId={matchId}
                      seat={seat}
                      candidates={substituteCandidates(members, teams, sides, seat.originalId)}
                      rosterSync={rosterSync}
                      locked={locked}
                      reduced={reduced}
                      editing={
                        editing?.id === (seat.replacement?.memberId ?? seat.originalId)
                          ? editing.action
                          : null
                      }
                      onToggleEdit={(action) => {
                        const id = seat.replacement?.memberId ?? seat.originalId;
                        setEditing((current) =>
                          current?.id === id && current.action === action ? null : { id, action }
                        );
                      }}
                      onCloseEdit={() => setEditing(null)}
                    />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </PresenceBoundary>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onBack}>
          {backLabel === "返回" ? <ArrowLeft aria-hidden="true" /> : null}
          {backLabel}
        </Button>
      </DialogFooter>
    </div>
  );
}
