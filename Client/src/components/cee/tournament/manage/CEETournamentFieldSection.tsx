import type { ReactNode, Ref } from "react";

/** 管理页里的一段设置：左边是这一段管什么，右边是字段；窄屏上下排。 */
export function CEETournamentFieldSection({
  title,
  hint,
  ref,
  children,
}: {
  title: string;
  hint?: string;
  ref?: Ref<HTMLElement>;
  children: ReactNode;
}) {
  return (
    <section ref={ref} aria-label={title} className="cee-rule grid gap-4 py-6">
      <div className="space-y-1">
        <h3 className="text-base font-semibold">{title}</h3>
        {hint ? <p className="text-xs leading-relaxed text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}
