import { useId } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/Utils";

/** 几选一，每项一张小卡片写明选了会怎样；选中的描主色边并打勾。 */
export function CEETournamentChoiceCards<T extends string>({
  label,
  headed = false,
  value,
  options,
  onChange,
}: {
  label: string;
  /** 旁边没有别的标题说明这一组管什么时，把 `label` 写在上面。 */
  headed?: boolean;
  /** 还没选时为 null。 */
  value: T | null;
  options: readonly { value: T; title: string; note: string }[];
  onChange: (value: T) => void;
}) {
  const group = useId();
  return (
    <fieldset>
      <legend className={headed ? "mb-2 font-serif text-sm leading-snug" : "sr-only"}>
        {label}
      </legend>
      <div className={cn("grid gap-2", options.length > 2 ? "sm:grid-cols-3" : "grid-cols-2")}>
        {options.map((option) => {
          const checked = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                "flex cursor-pointer flex-col gap-1 rounded-md border p-3 transition-colors has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ring",
                checked ? "border-primary bg-primary/5" : "hover:border-primary/40"
              )}
            >
              <input
                type="radio"
                name={group}
                checked={checked}
                onChange={() => onChange(option.value)}
                className="sr-only"
              />
              <span className="flex items-center justify-between gap-2 text-sm font-semibold">
                {option.title}
                {checked ? (
                  <Check aria-hidden="true" className="size-4 shrink-0 text-primary" />
                ) : null}
              </span>
              {option.note ? (
                <span className="text-xs leading-relaxed text-muted-foreground">{option.note}</span>
              ) : null}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
