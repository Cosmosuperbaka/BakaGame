import { ChevronLeft } from "lucide-react";
import { Button } from "@/components/ui/Button";
import type { useCEEEarlierRounds } from "./UseCEEEarlierRounds";

/** 手机上收起来的前几轮：点开从第 1 轮看起，再点一下收回去。 */
export function CEETournamentEarlierRounds({
  count,
  open,
  onToggle,
}: Pick<ReturnType<typeof useCEEEarlierRounds>, "count" | "open" | "onToggle">) {
  if (!count) return null;
  return (
    <Button variant="outline" size="sm" aria-expanded={open} onClick={onToggle}>
      <ChevronLeft aria-hidden="true" />
      {open ? "收起" : "看"}前面 {count} 轮
    </Button>
  );
}
