import { tournamentSpan } from "@/lib/tournament/Time";

/** 一段时间。放不下时在「–」后面换行，日期与钟点不从中间断开。 */
export function CEETournamentSpan({ startAt, endAt }: { startAt: number; endAt: number }) {
  const [from, until] = tournamentSpan(startAt, endAt);
  return (
    <>
      <span className="whitespace-nowrap">{from} –</span>{" "}
      <span className="whitespace-nowrap">{until}</span>
    </>
  );
}
