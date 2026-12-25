import { useState } from "react";
import { EyeOff, Hourglass } from "lucide-react";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { clueColumns, guessEntry, noGuessText } from "@/lib/tournament/Live";
import { CEEFeedbackTable } from "@/components/cee/CEEFeedbackTable";
import { CEETournamentEmpty } from "../CEETournamentShell";
import "../CEETournamentLive.css";

/** 下拉不接受空值，用它代表看全部。 */
const EVERYONE = "all";

/** 本题的一张作答表，最新的在最上面；`entrantId` 只看某一方，缺省看全部。 */
export function CEETournamentGuessTable({
  match,
  entrantId,
  screen = false,
  paired = false,
  emptyText = "还没有人猜",
}: {
  match: CEETournamentMatchView;
  entrantId?: string;
  /** 直播画面用：一次只写最要紧的，首列的表头写是哪一方的。 */
  screen?: boolean;
  /** 和另一方的那张对着看。 */
  paired?: boolean;
  /** 答题中还没人猜时写什么；题目结束后仍是空的，按是谁的作答说清楚。 */
  emptyText?: string;
}) {
  const { question, rules, entrants } = match;
  const mixed = entrantId === undefined;
  const nameOf = (id: string) => entrants.find((entrant) => entrant.id === id)?.name;
  const guesses = (question?.guesses ?? []).filter(
    (guess) => mixed || guess.entrantId === entrantId
  );
  return (
    // 换题即换表：上一题的行不参与新一题的推入。
    <CEEFeedbackTable
      key={question?.number ?? 0}
      guesses={guesses.map((guess) =>
        guessEntry(guess, mixed ? nameOf(guess.entrantId) : undefined)
      )}
      columns={clueColumns(rules.clues)}
      showRound={rules.settings.syncMode}
      brief={screen}
      aligned={paired}
      heading={screen && !mixed ? nameOf(entrantId) : undefined}
      emptyText={noGuessText(match, entrantId) ?? emptyText}
    />
  );
}

/** 一对一：两边并排；窄屏放不下两张表，切着看。回放里没选过时，跟着最近出手的那一方。 */
function DuelGuesses({ match, following }: { match: CEETournamentMatchView; following: boolean }) {
  const wide = useMinWidth("lg");
  const [chosen, setChosen] = useState<string | null>(null);
  const { entrants, question } = match;
  if (wide)
    return (
      <div className="cee-guesses">
        {entrants.map(({ id, name }) => (
          <section key={id} aria-label={`${name}的作答`} className="min-w-0 space-y-2">
            <h3 className="truncate font-serif text-base font-semibold">{name}</h3>
            <CEETournamentGuessTable match={match} entrantId={id} paired emptyText="还没有猜" />
          </section>
        ))}
      </div>
    );
  const latest = following ? question?.guesses.at(-1)?.entrantId : undefined;
  const shown = entrants.find(({ id }) => id === (chosen ?? latest)) ?? entrants[0]!;
  return (
    <section aria-label="作答" className="space-y-3">
      <SegmentedControl
        aria-label="看哪一方的作答"
        value={shown.id}
        options={entrants.map(({ id, name }) => ({ value: id, label: name }))}
        onValueChange={setChosen}
      />
      <CEETournamentGuessTable
        key={shown.id}
        match={match}
        entrantId={shown.id}
        paired
        emptyText="还没有猜"
      />
    </section>
  );
}

/** 混战：按先后混在一张表里，也可以只看一方。 */
function BrawlGuesses({ match }: { match: CEETournamentMatchView }) {
  const [chosen, setChosen] = useState(EVERYONE);
  const { entrants } = match;
  const entrantId = chosen === EVERYONE ? undefined : chosen;
  return (
    <section aria-label="作答" className="min-w-0 space-y-3">
      <div className="flex items-center gap-3">
        <h3 className="min-w-0 truncate text-base font-semibold">各方的作答</h3>
        <Select value={chosen} onValueChange={setChosen}>
          <SelectTrigger aria-label="看谁的作答" className="ml-auto w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={EVERYONE}>全部</SelectItem>
            {entrants.map(({ id, name }) => (
              <SelectItem key={id} value={id}>
                {name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <CEETournamentGuessTable key={chosen} match={match} entrantId={entrantId} />
    </section>
  );
}

/** 本题各方的作答；约好答题时不公开的，先说明原因。 */
export function CEETournamentGuesses({
  match,
  following = false,
}: {
  match: CEETournamentMatchView;
  following?: boolean;
}) {
  const { question, entrants } = match;
  if (!question) return null;
  if (question.hidden)
    return (
      <CEETournamentEmpty icon={EyeOff}>
        这场约好答题时不公开作答，这一题结束后会一起显示在这里。
      </CEETournamentEmpty>
    );
  if (question.phase !== "guessing" && !question.guesses.length)
    return <CEETournamentEmpty icon={Hourglass}>{noGuessText(match)}。</CEETournamentEmpty>;
  return entrants.length > 2 ? (
    <BrawlGuesses match={match} />
  ) : (
    <DuelGuesses match={match} following={following} />
  );
}
