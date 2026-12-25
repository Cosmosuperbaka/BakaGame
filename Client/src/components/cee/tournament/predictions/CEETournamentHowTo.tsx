import { useId, useState } from "react";
import { CircleQuestionMark } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";

/** 一句话说清这一栏怎么办，细则展开看。 */
export function CEETournamentHowTo({
  rules,
  children,
}: {
  rules: readonly string[];
  children: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="font-ui">
      <div className="flex items-center gap-3">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">{children}</p>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={id}
          className="-mr-2 shrink-0 text-muted-foreground aria-expanded:text-foreground"
          onClick={() => setOpen(!open)}
        >
          <CircleQuestionMark aria-hidden="true" />
          怎么玩
          <DisclosureChevron open={open} />
        </Button>
      </div>
      <CollapsibleRegion open={open} id={id}>
        <ul className="space-y-2 border-l py-1 pl-4 text-sm text-muted-foreground">
          {rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </CollapsibleRegion>
    </div>
  );
}
