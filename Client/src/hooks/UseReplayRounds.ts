import { useCallback, useEffect, useRef, useState } from "react";
import { HTTP_JSON_TIMEOUT_MS } from "@/config/Constants";

/** 一回合的取数结果；还在取的回合不在表里。 */
export type ReplayRoundEntry<Data> =
  { kind: "ready"; data: Data } | { kind: "error"; message: string };

/**
 * 按回合取东西：一场可能打几十回合，看到哪一回合才取哪一回合，前后各多取一回合，换过去不用等。
 * `read` 要是稳定的引用；取到就存下来，同一回合不取第二遍。`again` 为真是上次取到的那份不能用了。
 */
export function useReplayRounds<Data>(
  rounds: readonly { readonly number: number }[],
  read: (number: number, signal: AbortSignal, again: boolean) => Promise<Data>,
  errorText: (cause: unknown) => string,
  timeoutMs = HTTP_JSON_TIMEOUT_MS
) {
  const [entries, setEntries] = useState<
    Readonly<Record<number, ReplayRoundEntry<Data> | undefined>>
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
    (number: number, again = false) => {
      if (requests.current.has(number)) return;
      const controller = new AbortController();
      requests.current.set(number, controller);
      const settle = (entry?: ReplayRoundEntry<Data>) =>
        setEntries((current) => ({ ...current, [number]: entry }));
      settle();
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeoutMs)]);
      void read(number, signal, again).then(
        (data) => {
          if (!controller.signal.aborted) settle({ kind: "ready", data });
        },
        (cause: unknown) => {
          if (controller.signal.aborted) return;
          requests.current.delete(number);
          settle({ kind: "error", message: errorText(cause) });
        }
      );
    },
    [read, errorText, timeoutMs]
  );

  const visit = useCallback(
    (index: number) => {
      for (const near of [index, index + 1, index - 1]) if (rounds[near]) load(rounds[near].number);
    },
    [rounds, load]
  );
  /** 没取到，或取到了却不能用：重新取。 */
  const reload = useCallback(
    (number: number) => {
      const held = requests.current.get(number);
      held?.abort();
      requests.current.delete(number);
      load(number, held !== undefined);
    },
    [load]
  );
  return { entries, load, visit, reload };
}

/** 这一回合还没取到时舞台上写什么；取到了就没有。 */
export const replayLoadOf = <Data>(
  entry: ReplayRoundEntry<Data> | undefined,
  onRetry: () => void
) => {
  if (!entry) return { kind: "loading" } as const;
  return entry.kind === "error"
    ? ({ kind: "error", message: entry.message, onRetry } as const)
    : undefined;
};
