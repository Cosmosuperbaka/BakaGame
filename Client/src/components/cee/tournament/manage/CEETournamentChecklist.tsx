import { useId, useState } from "react";
import { ChevronRight, TriangleAlert } from "lucide-react";
import { Link } from "react-router";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import { useCEETournamentChecklist } from "@/hooks/UseCEETournamentChecklist";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 还差什么：每件点一下就到能做它的地方；都做完了整条不出现。 */
export function CEETournamentChecklist() {
  const { view } = useCEETournamentScope();
  const items = useCEETournamentChecklist(view);
  const [open, setOpen] = useState(true);
  const region = useId();
  if (!items.length) return null;
  return (
    <section
      aria-label="还差什么"
      className="mb-3 flex flex-wrap items-center gap-x-3 rounded-md bg-muted/60 px-3"
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={region}
        onClick={() => setOpen(!open)}
        className="flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-md font-serif text-sm font-semibold"
      >
        还差 {items.length} 件事
        <DisclosureChevron open={open} />
      </button>
      <CollapsibleRegion id={region} open={open} className="min-w-0">
        <ul className="flex flex-wrap gap-x-4">
          {items.map(({ key, text, late, path }) => (
            <li key={key}>
              <Link
                to={path}
                className="flex min-h-10 items-center gap-1 text-sm hover:text-primary"
              >
                {late ? (
                  <TriangleAlert aria-label="已经过时间" className="size-4 text-destructive" />
                ) : null}
                {text}
                <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
              </Link>
            </li>
          ))}
        </ul>
      </CollapsibleRegion>
    </section>
  );
}
