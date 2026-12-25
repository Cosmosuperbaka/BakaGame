import type { CEEGuess, CEERankedGameSummary } from "@bakagame/shared";
import { rankedGameHeadline } from "./CEERankedFormat";
import { RankedGameMark } from "./CEERankedMarks";
import { CEEAnswerCard } from "../CEEAnswerCard";
import { CEEGuessNameList } from "../CEEGuessNameList";

/** 一方的猜测清单：结束后双方完整公开，猜中、命中共同作品、未命中用图标区分。 */
function GuessList({ title, guesses }: { title: string; guesses: CEEGuess[] }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <h4 className="text-xs font-semibold text-muted-foreground">
        {title} · {guesses.length} 次
      </h4>
      {guesses.length ? (
        <CEEGuessNameList
          guesses={guesses.map(({ id, character, correct, partial }) => ({
            id,
            name: character.nameCn || character.name,
            correct,
            partial,
          }))}
        />
      ) : (
        <p className="rounded-md border border-dashed px-2 py-3 text-center text-xs text-muted-foreground">
          没有出手
        </p>
      )}
    </div>
  );
}

/**
 * 一局的复盘：答案揭晓卡加双方完整猜测。局间展示刚结束的那一局（答案卡按揭晓动效亮相），
 * 结算页逐局回看时不再重播揭晓。
 */
export function CEERankedGameRecap({
  game,
  reveal = false,
}: {
  game: CEERankedGameSummary;
  reveal?: boolean;
}) {
  return (
    <section aria-label={`第 ${game.number} 局复盘`} className="space-y-3">
      <div className="flex items-center gap-2">
        <RankedGameMark winner={game.winner} size="sm" />
        <h3 className="font-serif text-lg font-semibold">{rankedGameHeadline(game)}</h3>
      </div>
      <CEEAnswerCard answer={game.answer} sealed={reveal} />
      <div className="grid gap-3 sm:grid-cols-2">
        <GuessList title="你的猜测" guesses={game.guesses} />
        <GuessList title="对手的猜测" guesses={game.opponentGuesses} />
      </div>
    </section>
  );
}
