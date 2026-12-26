import { Button } from "@/components/ui/Button";
import { useCreatePractice } from "@/hooks/UseCEEPracticeCreate";
import { practiceSourceOf } from "@/lib/tournament/Practice";
import type { ProgramRound } from "@/lib/tournament/Program";
import { CEETournamentProgramRow } from "./CEETournamentProgramRow";
import { useCEETournamentScope } from "../CEETournamentScope";

function CheckBox({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center cee-program-check pl-3">
      <span className="sr-only">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="cee-check size-4 cursor-pointer"
      />
    </label>
  );
}

/** 对局列表里的一组：同一轮里情形相同的几场。待安排的能逐场勾，也能整组勾上。 */
export function CEETournamentProgramGroup({
  group: { title, rows },
  chosen,
  onChoose,
}: {
  group: ProgramRound;
  chosen: ReadonlySet<string>;
  onChoose: (keys: readonly string[], on: boolean) => void;
}) {
  const { view, self, openMatch } = useCEETournamentScope();
  const practice = useCreatePractice(view.id);
  const canPractice = self?.canCreatePractice ?? false;
  const ready = rows.filter(({ state }) => state === "ready").map(({ key }) => key);
  const all = ready.length > 0 && ready.every((key) => chosen.has(key));
  return (
    <section aria-label={title} className="rounded-md border bg-card">
      <div className="flex min-h-10 items-center gap-2 border-b pl-3 pr-1">
        <h3 className="min-w-0 truncate text-sm text-muted-foreground">{title}</h3>
        {ready.length > 1 ? (
          <Button
            variant="ghost"
            size="xs"
            aria-label={`${all ? "不选" : "选上"}「${title}」的 ${ready.length} 场`}
            className="ml-auto text-muted-foreground"
            onClick={() => onChoose(ready, !all)}
          >
            {all ? "都不选" : "全选"}
          </Button>
        ) : null}
      </div>
      <ul>
        {rows.map((row) => {
          const source = canPractice ? practiceSourceOf(row) : null;
          return (
            <CEETournamentProgramRow
              key={row.key}
              row={row}
              check={
                row.state === "ready" ? (
                  <CheckBox
                    label={`选上「${row.title}」`}
                    checked={chosen.has(row.key)}
                    onChange={(on) => onChoose([row.key], on)}
                  />
                ) : null
              }
              onOpen={(event) =>
                openMatch({ nodeId: row.nodeId, matchId: row.match?.id ?? null }, event)
              }
              onPractice={source ? () => void practice.create(source) : undefined}
              practicing={source ? practice.isPending(source) : false}
            />
          );
        })}
      </ul>
    </section>
  );
}
