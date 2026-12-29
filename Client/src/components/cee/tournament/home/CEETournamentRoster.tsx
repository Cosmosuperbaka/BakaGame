import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import { cn } from "@/lib/Utils";
import { CEETournamentOwnMark } from "../CEETournamentOwnMark";
import { CEETournamentSection } from "../CEETournamentShell";
import { CEETournamentSubstitutionList } from "../CEETournamentSubstitutionList";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 先列这么多，其余收起来；两列、三列、四列都排得满。 */
const SHOWN = 12;
const GRID = "grid grid-cols-2 gap-x-6 sm:grid-cols-3 lg:grid-cols-4";

/** 一份名单，多的折起来。 */
function Names<T>({
  items,
  unit,
  children,
}: {
  items: readonly T[];
  unit: string;
  children: (item: T) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const rest = items.slice(SHOWN);
  return (
    <div>
      <ul className={GRID}>{items.slice(0, SHOWN).map(children)}</ul>
      {rest.length ? (
        <>
          <CollapsibleRegion open={open} id={id}>
            <ul className={GRID}>{rest.map(children)}</ul>
          </CollapsibleRegion>
          <Button
            variant="ghost"
            size="sm"
            className="mt-1 -ml-3 text-muted-foreground"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => setOpen((current) => !current)}
          >
            {open ? "收起" : `全部 ${items.length} ${unit}`}
            <DisclosureChevron open={open} />
          </Button>
        </>
      ) : null}
    </div>
  );
}

const OwnMark = () => <CEETournamentOwnMark className="cee-own-mark inset-y-2" />;

/** 参赛名单：队伍带着队员，没分队的选手另列。`hint` 写在标题旁，说明名单全不全。 */
export function CEETournamentRoster({ hint }: { hint?: string | null }) {
  const { view, own } = useCEETournamentScope();
  const { teams, players } = view;
  const solo = players.filter(({ teamId }) => teamId === null);
  const teamMembers = (teamId: string) =>
    players
      .filter((player) => player.teamId === teamId)
      .map((player) =>
        player.successor ? `${player.successor.label}（接替 ${player.label}）` : player.label
      );
  if (!players.length && !teams.length && !view.substitutions?.length) return null;
  return (
    <div className="space-y-8">
      {players.length || teams.length ? (
        <CEETournamentSection title="参赛名单" hint={hint}>
          {teams.length ? (
            <Names items={teams} unit="支队伍">
              {({ id, name }) => (
                <li key={id} className="relative min-w-0 border-t py-2.5">
                  {own.has(id) ? <OwnMark /> : null}
                  <p className="truncate font-serif text-base font-semibold">{name}</p>
                  <p className="text-sm leading-relaxed text-muted-foreground">
                    {teamMembers(id).join("、") || "还没有队员"}
                  </p>
                </li>
              )}
            </Names>
          ) : null}
          {solo.length ? (
            <div className={cn(teams.length > 0 && "pt-3")}>
              {teams.length ? (
                <h3 className="pb-2 text-sm font-semibold text-muted-foreground">个人选手</h3>
              ) : null}
              <Names items={solo} unit="名选手">
                {({ id, label, successor }) => (
                  <li key={id} className="relative min-w-0 border-t py-2">
                    {own.has(id) ? <OwnMark /> : null}
                    <span className="block truncate font-serif text-base">
                      {successor ? successor.label : label}
                    </span>
                    {successor ? (
                      <span className="block truncate text-xs text-muted-foreground">
                        接替 {label}
                      </span>
                    ) : null}
                  </li>
                )}
              </Names>
            </div>
          ) : null}
        </CEETournamentSection>
      ) : null}
      <CEETournamentSubstitutionList />
    </div>
  );
}
