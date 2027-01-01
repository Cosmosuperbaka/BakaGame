import { CirclePlus, Layers } from "lucide-react";
import { useNavigate } from "react-router";
import type { RuleException } from "@/lib/tournament/RuleExceptions";
import { CEETournamentRuleNote, CEETournamentRuleVariant } from "../CEETournamentRuleMarks";
import { useCEETournamentScope } from "../CEETournamentScope";

const LINK = "cursor-pointer text-left underline-offset-4 hover:underline";

/** 与通用规则不同的阶段与对局，每处只写变了的几句。点阶段名去 `stagePath`，点对局打开它。 */
export function CEETournamentRuleExceptions({
  exceptions,
  stagePath,
}: {
  exceptions: readonly RuleException[];
  stagePath: (stageId: string) => string | null;
}) {
  const { openMatch } = useCEETournamentScope();
  const navigate = useNavigate();
  return (
    <ul className="divide-y">
      {exceptions.map((exception) => {
        const { bestOf, variants, notes } = exception;
        const match = exception.kind === "match" ? exception : null;
        const stages = exception.kind === "stages" ? exception.stages : [];
        return (
          <li
            key={match?.matchId ?? `${stages.map(({ id }) => id).join()} ${variants.length}`}
            className="space-y-1.5 py-3"
          >
            <p className="flex flex-wrap gap-x-2 font-serif text-sm font-semibold">
              {match ? (
                <button
                  type="button"
                  className={LINK}
                  onClick={(event) => openMatch({ nodeId: null, matchId: match.matchId }, event)}
                >
                  {match.title}
                </button>
              ) : null}
              {stages.map(({ id, name }) => {
                const path = stagePath(id);
                return path ? (
                  <button
                    key={id}
                    type="button"
                    className={LINK}
                    onClick={() => void navigate(path, { replace: true })}
                  >
                    {name}
                  </button>
                ) : (
                  <span key={id}>{name}</span>
                );
              })}
            </p>
            <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
              {bestOf ? <CEETournamentRuleNote icon={Layers} text={`改打 ${bestOf}`} /> : null}
              {variants.map((variant) => (
                <CEETournamentRuleVariant key={variant.section} variant={variant} />
              ))}
              {notes.map((note) => (
                <CEETournamentRuleNote key={note} icon={CirclePlus} text={note} />
              ))}
            </ul>
          </li>
        );
      })}
    </ul>
  );
}
