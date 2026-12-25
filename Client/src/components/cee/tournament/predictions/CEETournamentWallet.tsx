import { useRef, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import { HandCoins } from "lucide-react";
import type { CEETournamentWalletView } from "@bakagame/shared";
import { CEE_TOURNAMENT_PURSE as PURSE } from "@bakagame/shared/values";
import { AnimatedNumber } from "@/components/ui/AnimatedNumber";
import { Button } from "@/components/ui/Button";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import { coinToss } from "@/lib/motion/NamedMoves";
import { cn } from "@/lib/Utils";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";
import "../CEETournament.css";

interface Toss {
  serial: number;
  /** 起点在钱包这一条里的位置，与到余额的距离。 */
  left: number;
  top: number;
  dx: number;
  dy: number;
}

/** 从按钮抛进余额的一把硬币，纯装饰。 */
function Coins({ toss, onDone }: { toss: Toss; onDone: () => void }) {
  return (
    <span aria-hidden="true" className="cee-coins" style={{ left: toss.left, top: toss.top }}>
      {Array.from({ length: coinToss.count }, (_, index) => (
        <motion.span
          key={index}
          className="cee-coin"
          initial={coinToss.initial}
          animate={coinToss.to(toss.dx, toss.dy, index)}
          onAnimationComplete={index === coinToss.count - 1 ? onDone : undefined}
        />
      ))}
    </span>
  );
}

function useToss() {
  const strip = useRef<HTMLElement>(null);
  const balance = useRef<HTMLSpanElement>(null);
  const reduced = useReducedMotion();
  const [toss, setToss] = useState<Toss | null>(null);
  const start = (from: DOMRect) => {
    const base = strip.current?.getBoundingClientRect();
    const target = balance.current?.getBoundingClientRect();
    if (!base || !target || reduced) return;
    const x = from.left + from.width / 2;
    const y = from.top + from.height / 2;
    setToss((last) => ({
      serial: (last?.serial ?? 0) + 1,
      left: x - base.left,
      top: y - base.top,
      dx: target.left + target.width / 2 - x,
      dy: target.top + target.height / 2 - y,
    }));
  };
  return { strip, balance, toss, start, stop: () => setToss(null) };
}

/** 我的钱包：手上还有多少、押着多少、排第几、离斩杀线多远，每天能来捡一次。 */
export function CEETournamentWallet({
  wallet,
  gamblers,
  killLine,
}: {
  wallet: CEETournamentWalletView | null;
  gamblers: number;
  killLine: number;
}) {
  const { view } = useCEETournamentScope();
  const { run, isPending } = useCEETournamentAction();
  const { strip, balance, toss, start, stop } = useToss();
  if (!wallet)
    return (
      <section aria-label="我的钱包" className="cee-wallet border-b pb-5">
        <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">
          登录就有 {PURSE.start} 积分，押中了拿回押的积分 ×
          倍率。只在这个赛事里有用，充不了也提不出来。
        </p>
        <Button onClick={() => useCEEStore.getState().promptLogin()}>登录参加</Button>
      </section>
    );
  const margin = wallet.balance + wallet.staked - killLine;
  const killed = margin < 0;
  const facts: Array<{ term: string; value: string; note?: string; killed?: boolean }> = [
    { term: "押着", value: String(wallet.staked) },
    {
      term: "财富榜",
      value: wallet.rank === null ? "还没上榜" : `第 ${wallet.rank} 名`,
      note: `共 ${gamblers} 人`,
    },
    {
      term: "斩杀线",
      value: String(killLine),
      note: killed ? `已被斩杀，差 ${-margin}` : margin ? `高出 ${margin}` : "踩在线上",
      killed,
    },
  ];
  return (
    <section ref={strip} aria-label="我的钱包" className="cee-wallet border-b pb-5 font-ui">
      <div>
        <p className="text-sm text-muted-foreground">积分余额</p>
        <span ref={balance} className="font-serif text-5xl leading-none font-semibold tabular-nums">
          <AnimatedNumber value={wallet.balance} gain="above" />
        </span>
      </div>
      <dl className="flex flex-wrap gap-x-6 gap-y-3">
        {facts.map(({ term, value, note, killed: dead }) => (
          <div key={term}>
            <dt className="text-sm text-muted-foreground">{term}</dt>
            <dd className="font-serif text-xl font-semibold tabular-nums">
              {value}
              {note ? (
                <span
                  className={cn(
                    "pl-2 font-ui text-xs font-normal",
                    dead ? "text-destructive" : "text-muted-foreground"
                  )}
                >
                  {note}
                </span>
              ) : null}
            </dd>
          </div>
        ))}
      </dl>
      {view.phase === "finished" ? null : (
        <div className="cee-wallet-claim">
          {wallet.claimable ? (
            <Button
              loading={isPending("claim")}
              onClick={(event) => {
                const from = event.currentTarget.getBoundingClientRect();
                void run(
                  "cee.tournament.claim",
                  { tournamentId: view.id },
                  { key: "claim", onSuccess: () => start(from) }
                );
              }}
            >
              <HandCoins aria-hidden="true" />
              捡今天的 {PURSE.daily}
            </Button>
          ) : (
            <p className="text-sm text-muted-foreground">
              {view.phase === "upcoming"
                ? `开赛之后，每天能来捡 ${PURSE.daily}`
                : "今天捡过了，明天再来"}
            </p>
          )}
        </div>
      )}
      {toss ? <Coins key={toss.serial} toss={toss} onDone={stop} /> : null}
    </section>
  );
}
