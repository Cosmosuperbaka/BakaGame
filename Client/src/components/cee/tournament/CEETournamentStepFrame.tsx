import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { FormAlert } from "@/components/account/FormAlert";
import { Button } from "@/components/ui/Button";
import { DialogBody, DialogDescription, DialogFooter, DialogHeader } from "@/components/ui/Dialog";
import { useCEETournamentWriteProblem } from "@/hooks/UseCEETournamentAction";
import { CEETournamentDialogTitle } from "./CEETournamentDialogTitle";

/**
 * 弹窗里的一步表单：标题、字段、出了什么错，底部一个提交按钮；从详情进来的能返回。
 * 放在 `framed` 的弹窗里：字段再多，按钮与还差什么也一直看得到。
 */
export function CEETournamentStepFrame({
  title,
  description,
  problem = null,
  notice = null,
  error,
  remedy = null,
  extra = null,
  busy,
  submitLabel,
  onBack,
  onSubmit,
  children,
}: {
  title: string;
  description?: string;
  /** 还差什么才能提交。 */
  problem?: string | null;
  /** 能提交，但会牵动什么；和 `problem` 占同一个位置。 */
  notice?: string | null;
  /** 上一次提交为什么没成。 */
  error: string | null;
  /** 没成时接下来能去做的事，紧跟在原因后面。 */
  remedy?: ReactNode;
  /** 页脚里额外的次要操作。 */
  extra?: ReactNode;
  busy: boolean;
  submitLabel: string;
  onBack: (() => void) | null;
  onSubmit: () => Promise<void>;
  children: ReactNode;
}) {
  const blocked = useCEETournamentWriteProblem() ?? problem;
  const hint = blocked ?? notice;
  return (
    <form
      className="flex min-h-0 min-w-0 flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!busy && blocked === null) void onSubmit();
      }}
    >
      <DialogHeader>
        <CEETournamentDialogTitle title={title} />
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </DialogHeader>
      <DialogBody>{children}</DialogBody>
      {error ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <FormAlert className="min-w-0 flex-1 basis-56">{error}</FormAlert>
          {remedy}
        </div>
      ) : null}
      <DialogFooter className="sm:items-center">
        {hint ? (
          <p
            className="cee-footer-start cee-footer-hint text-sm text-muted-foreground"
            aria-live="polite"
          >
            {hint}
          </p>
        ) : null}
        {extra}
        {onBack ? (
          <Button variant="outline" disabled={busy} onClick={onBack}>
            <ArrowLeft aria-hidden="true" />
            返回
          </Button>
        ) : null}
        <Button type="submit" loading={busy} disabled={blocked !== null}>
          {submitLabel}
        </Button>
      </DialogFooter>
    </form>
  );
}
