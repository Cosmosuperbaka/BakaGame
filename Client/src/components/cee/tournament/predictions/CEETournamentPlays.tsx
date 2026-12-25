import { useState, type ReactNode } from "react";
import { HandCoins } from "lucide-react";
import type { CEETournamentCoin as Coin } from "@bakagame/shared";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { CEETournamentCoin } from "./CEETournamentCoin";

/** 赛事通行证挑谁出线，Bakabet 猜赛果，各玩各的。 */
export type Play = "coin" | "bet";
const PLAY_TEXT: Record<Play, string> = { coin: "赛事通行证", bet: "Bakabet" };
export interface PlayPage {
  /** 名字下面的一句：眼下有什么可做。 */
  note: string;
  /** 有修改还没保存。 */
  unsaved?: boolean;
  content: ReactNode;
}

/** 赛事通行证没开时没有切换，Bakabet 的名字单独写在页面开头。 */
export const CEETournamentBetTitle = () => (
  <h2 className="mb-4 flex items-center gap-2 font-serif text-xl font-semibold">
    <HandCoins aria-hidden="true" className="size-6 text-primary" />
    {PLAY_TEXT.bet}
  </h2>
);

/** 两种玩法分两页，玩家看的与主办方管的是同一个切法；看的是哪一页写进地址。 */
export function CEETournamentPlays({
  label,
  first,
  coin = "gold",
  pages,
}: {
  label: string;
  /** 地址里没写时先看哪一页；看着的时候不跟着变。 */
  first: Play;
  /** 赛事通行证前面画哪一枚。 */
  coin?: Coin;
  pages: Record<Play, PlayPage>;
}) {
  const [params, setParams] = useTabSearchParams();
  const [initial] = useState(first);
  const asked = params.get("play");
  const play = asked === "coin" || asked === "bet" ? asked : initial;
  const show = (next: string) =>
    setParams(
      (current) => {
        current.set("play", next);
        return current;
      },
      { replace: true }
    );
  const entry = (value: Play, icon: ReactNode) => (
    <TabsTrigger value={value} className="cee-way">
      <span
        aria-hidden="true"
        className="flex size-6 shrink-0 items-center justify-center sm:size-9"
      >
        {icon}
      </span>
      <span className="min-w-0 text-left">
        <span className="flex items-center gap-1.5">
          <span className="font-serif text-base leading-tight font-semibold sm:text-lg">
            {PLAY_TEXT[value]}
          </span>
          {pages[value].unsaved ? (
            <span className="size-1.5 rounded-full bg-primary">
              <span className="sr-only">有修改还没保存</span>
            </span>
          ) : null}
        </span>
        <span className="block truncate text-xs text-muted-foreground tabular-nums">
          {pages[value].note}
        </span>
      </span>
    </TabsTrigger>
  );
  return (
    <Tabs value={play} onValueChange={show}>
      <TabsList indicator="tint" aria-label={label} className="cee-ways mb-6">
        {entry("coin", <CEETournamentCoin coin={coin} decorative className="size-full" />)}
        {entry("bet", <HandCoins className="size-5 text-primary sm:size-7" />)}
      </TabsList>
      <TabsContent value="coin">{pages.coin.content}</TabsContent>
      <TabsContent value="bet">{pages.bet.content}</TabsContent>
    </Tabs>
  );
}
