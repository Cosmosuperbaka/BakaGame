import { useCallback, useEffect, useRef, useState } from "react";
import type { GameReplay, GameReplayRound } from "@bakagame/shared";
import { HTTP_JSON_TIMEOUT_MS } from "@/config/Constants";
import { api, apiErrorMessage } from "@/lib/Api";

/** 一回合的取数结果；还在取的回合不在表里。 */
export type ReplayRoundEntry<Built> =
  { kind: "ready"; replay: Built } | { kind: "error"; message: string };

/**
 * 按回合取详情：一间房可能打几十回合，看到哪一回合才取哪一回合，前后各多取一回合，换过去不用等。
 * `build` 要是稳定的引用；取到就排好步骤存下来，同一回合不排第二遍。
 */
export function useReplayRounds<Built>(
  { id, rounds }: GameReplay,
  build: (round: GameReplayRound) => Built
) {
  const [entries, setEntries] = useState<
    Readonly<Record<number, ReplayRoundEntry<Built> | undefined>>
  >({});
  const requests = useRef(new Map<number, AbortController>());
  useEffect(() => {
    const running = requests.current;
    return () => {
      for (const controller of running.values()) controller.abort();
      running.clear();
    };
  }, []);

  const load = useCallback(
    (number: number) => {
      if (requests.current.has(number)) return;
      const controller = new AbortController();
      requests.current.set(number, controller);
      const settle = (entry?: ReplayRoundEntry<Built>) =>
        setEntries((current) => ({ ...current, [number]: entry }));
      settle();
      const signal = AbortSignal.any([
        controller.signal,
        AbortSignal.timeout(HTTP_JSON_TIMEOUT_MS),
      ]);
      void api.replays.round({ id, number }, { signal }).then(
        (round) => {
          if (!controller.signal.aborted) settle({ kind: "ready", replay: build(round) });
        },
        (cause: unknown) => {
          if (controller.signal.aborted) return;
          requests.current.delete(number);
          settle({ kind: "error", message: apiErrorMessage(cause, "这一段没有读出来") });
        }
      );
    },
    [id, build]
  );

  const visit = useCallback(
    (index: number) => {
      for (const near of [index, index + 1, index - 1]) if (rounds[near]) load(rounds[near].number);
    },
    [rounds, load]
  );
  return { entries, visit, reload: load };
}
