import type { CEETournamentMatchView } from "@bakagame/shared";
import { rulingEntryText, signersText } from "@/lib/tournament/Live";
import { formatMatchTime } from "@/lib/tournament/Time";
import "../CEETournamentLive.css";

/** 这一场裁过什么、为什么，按先后排；主持与转播的人还看得到是谁裁的。 */
export function CEETournamentRulingLog({ match }: { match: CEETournamentMatchView }) {
  return (
    <ol aria-label="裁判记录" className="cee-rulings divide-y text-sm">
      {match.rulings.map((entry, index) => {
        const signers = signersText(entry.by);
        return (
          <li key={index}>
            <time
              dateTime={new Date(entry.at).toISOString()}
              className="text-muted-foreground tabular-nums"
            >
              {formatMatchTime(entry.at)}
            </time>
            <div className="min-w-0 space-y-0.5">
              <p className="font-semibold">{rulingEntryText(match, entry)}</p>
              {entry.note ? (
                <p className="break-words text-muted-foreground">{entry.note}</p>
              ) : null}
            </div>
            {signers ? <p className="text-right text-muted-foreground">{signers}</p> : null}
          </li>
        );
      })}
    </ol>
  );
}
