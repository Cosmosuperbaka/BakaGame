import { useEffect, useState, type ReactNode } from "react";
import { CircleAlert, Redo2, Undo2 } from "lucide-react";
import { FormAlert } from "@/components/account/FormAlert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import type { CEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { useOriginTracker } from "@/hooks/UseOriginTracker";

type Steps = Pick<CEETournamentDraft<unknown>, "undo" | "redo">;

/** 正在输入文字时，撤销归输入框自己。 */
const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement &&
  target.matches("textarea, [contenteditable], input:not([type=radio], [type=checkbox])");

function useUndoKeys({ undo, redo }: Steps, confirming: boolean) {
  useEffect(() => {
    // 确认放弃或强行保存时，窗口级快捷键不能改动弹窗背后的草稿。
    if (confirming) return;
    const handle = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !(event.ctrlKey || event.metaKey) || typing(event.target))
        return;
      const key = event.key.toLowerCase();
      const again = key === "y" || (key === "z" && event.shiftKey);
      if (key !== "z" && !again) return;
      event.preventDefault();
      (again ? redo : undo)?.();
    };
    addEventListener("keydown", handle);
    return () => removeEventListener("keydown", handle);
  }, [confirming, undo, redo]);
}

function StepButton({
  label,
  run,
  children,
}: {
  label: string;
  run: (() => void) | null;
  children: ReactNode;
}) {
  return (
    <Hint label={label}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={label}
        disabled={!run}
        onClick={() => run?.()}
      >
        {children}
      </Button>
    </Hint>
  );
}

/** 管理页各块草稿吸顶的一条：撤销、重做、还有几处要改、放弃与保存。 */
export function CEETournamentDraftBar({
  draft: { undo, redo, dirty, form, discard },
  subject,
  problems = 0,
  onNextProblem,
  onSave,
  children,
}: {
  draft: Omit<CEETournamentDraft<unknown>, "value" | "change">;
  /** 存的是什么：赛制、规则。 */
  subject: string;
  /** 还有几处改好才能存。 */
  problems?: number;
  /** 点「几处要改」去看下一处；不给就不写，由 `children` 自己说清楚是哪几处。 */
  onNextProblem?: () => void;
  onSave: () => void;
  children?: ReactNode;
}) {
  const [confirming, setConfirming] = useState(false);
  const { origin, capture } = useOriginTracker();
  useUndoKeys({ undo, redo }, confirming || form.loss !== null);
  return (
    <div className="cee-toolbar sticky top-0 z-sticky flex flex-wrap items-center gap-x-1 gap-y-2 border-b py-2">
      <StepButton label="撤销" run={undo}>
        <Undo2 aria-hidden="true" />
      </StepButton>
      <StepButton label="重做" run={redo}>
        <Redo2 aria-hidden="true" />
      </StepButton>
      {children}
      <div className="ml-auto flex items-center gap-1.5">
        {problems && onNextProblem ? (
          <Button
            variant="ghost"
            size="sm"
            className="text-destructive hover:text-destructive"
            onClick={onNextProblem}
          >
            <CircleAlert aria-hidden="true" />
            {problems} 处要改
          </Button>
        ) : null}
        {dirty ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={form.busy}
            onClick={(event) => {
              capture(event);
              setConfirming(true);
            }}
          >
            放弃修改
          </Button>
        ) : null}
        <Button size="sm" disabled={!dirty || problems > 0} loading={form.busy} onClick={onSave}>
          保存{subject}
        </Button>
      </div>
      {form.error ? <FormAlert className="w-full px-2">{form.error}</FormAlert> : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        origin={origin}
        title="放弃这些修改？"
        description={`${subject}会回到上次保存的样子，这之后改的都不要了。`}
        confirmLabel="放弃修改"
        onConfirm={() => {
          discard();
          setConfirming(false);
        }}
      />
    </div>
  );
}
