import type { ReactNode } from "react";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Label } from "@/components/ui/Label";
import type { MatchSchedule } from "@/lib/CEEPrivateMatchEnrollment";

export function PrivateShell({
  title,
  section,
  children,
}: {
  title: string;
  section: string;
  children: ReactNode;
}) {
  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-8 sm:px-8">
      <header className="mb-7 border-b border-border pb-5">
        <Badge variant="outline">{section}</Badge>
        <h1 className="mt-2 text-3xl font-semibold">{title}</h1>
      </header>
      {children}
    </main>
  );
}

export function FormField({
  label,
  id,
  children,
}: {
  label: string;
  id: string;
  children: ReactNode;
}) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return children ? (
    <p role="status" className="text-sm text-muted-foreground">
      {children}
    </p>
  ) : null;
}

export function TeamNameFields({
  names,
  onChange,
  disabled,
}: {
  names: string[];
  onChange: (i: number, value: string) => void;
  disabled: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {names.map((label, i) => (
        <FormField key={i} id={"cee-team-name-" + i} label={`第 ${i + 1} 队名称`}>
          <Input
            id={"cee-team-name-" + i}
            value={label}
            disabled={disabled}
            required
            onChange={(e) => onChange(i, e.target.value)}
          />
        </FormField>
      ))}
    </div>
  );
}
export function Schedule({ schedule }: { schedule: MatchSchedule }) {
  const format = new Intl.DateTimeFormat("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: schedule.timeZone,
  });
  return (
    <p className="text-sm text-muted-foreground">
      赛程：{format.format(schedule.startAt)} 至 {format.format(schedule.endAt)}（
      {schedule.timeZone}）
    </p>
  );
}
