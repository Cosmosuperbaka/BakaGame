import { Search } from "lucide-react";
import { Input } from "@/components/ui/Input";

/** 按名字找人。 */
export function CEETournamentSearchInput({
  label,
  value,
  onChange,
}: {
  /** 找的是什么，给读屏。 */
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="relative min-w-0 flex-1">
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-label={label}
        placeholder="按名字找"
        className="pl-8"
      />
    </div>
  );
}
