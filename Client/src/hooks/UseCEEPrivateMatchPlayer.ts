import type { CEETournamentGuessTags, CEETournamentGuessValues } from "@bakagame/shared";
import {
  decodePrivateMatchPause,
  type CEEPrivateMatchPauseView,
} from "@/lib/CEEPrivateMatchPauseView";
import {
  decodePrivateQualifierView,
  type CEEPrivateQualifierView,
} from "@/lib/CEEPrivateQualifierView";
import { useEffect, useRef, useState } from "react";
import {
  decodeDuelSeries,
  decodePrivateDuelView,
  type CEEPrivateDuelView,
} from "@/lib/CEEPrivateDuelView";

type Scope =
  "gender" | "year" | "latestYear" | "appearancesCount" | "franchise" | "rating" | "popularity";
export interface PrivateMatchPlayerView {
  matchId: string;
  role: "player" | "owner" | "referee";
  seatId?: string;
  teamId?: string;
  phase: string;
  matchPhase: "before" | "open" | "draining" | "archive";
  roundId: string | null;
  roundNumber: number;
  duel?: CEEPrivateDuelView;
  duelSeries?: unknown;
  qualifier?: CEEPrivateQualifierView;
  pause?: CEEPrivateMatchPauseView;
  roundDeadlineAt?: number;
  serverNow?: number;
  attempts?: number;
  canGuess?: boolean;
  history?: readonly (CEETournamentGuessTags & {
    label: string;
    correct: boolean;
    feedback: Partial<Record<Scope, string>>;
    values?: CEETournamentGuessValues;
  })[];
}
export interface PrivateMatchCharacter {
  id: number;
  label: string;
}

type Command =
  | { operation: "entry" | "open" }
  | { operation: "search"; keyword: string }
  | { operation: "guess"; roundId: string; characterId: number };

function sanitizePlayerView(state: PrivateMatchPlayerView): PrivateMatchPlayerView | null {
  if (
    (state.role !== "player" && state.role !== "owner" && state.role !== "referee") ||
    (state.phase !== "waiting" && state.phase !== "guessing" && state.phase !== "settled") ||
    !["before", "open", "draining", "archive"].includes(state.matchPhase) ||
    !Number.isSafeInteger(state.roundNumber) ||
    state.roundNumber < 0 ||
    (state.roundId !== null && typeof state.roundId !== "string")
  )
    return null;
  const series = decodeDuelSeries(state.duelSeries);
  const duel = decodePrivateDuelView(state.duel);
  if (state.duelSeries !== undefined && (!series || !duel)) return null;
  const qualifier = decodePrivateQualifierView(state.qualifier);
  const pause = decodePrivateMatchPause(state.pause);
  if ((state.qualifier !== undefined && !qualifier) || (state.pause !== undefined && !pause))
    return null;
  const readOnly =
    qualifier && (qualifier.ownStatus !== "competing" || qualifier.phase === "finished");
  return {
    ...state,
    duel: duel ? { ...duel, series } : undefined,
    qualifier,
    pause,
    ...(pause ? { canGuess: false } : {}),
    ...(readOnly ? { canGuess: false, history: undefined, attempts: undefined } : {}),
  };
}

function stalePlayerView(
  previous: PrivateMatchPlayerView | null,
  next: PrivateMatchPlayerView
): boolean {
  if (!previous) return false;
  const oldSeries = previous.duel?.series;
  const newSeries = next.duel?.series;
  if (
    oldSeries &&
    (!newSeries || newSeries.game < oldSeries.game || newSeries.revision < oldSeries.revision)
  )
    return true;
  return (
    oldSeries?.game === newSeries?.game &&
    (next.roundNumber < previous.roundNumber ||
      (next.roundNumber === previous.roundNumber &&
        next.roundId === previous.roundId &&
        previous.phase === "settled" &&
        next.phase === "guessing"))
  );
}
export function useCEEPrivateMatchPlayer(matchId: string) {
  const [view, setView] = useState<PrivateMatchPlayerView | null>(null);
  const [results, setResults] = useState<readonly PrivateMatchCharacter[]>([]);
  const [status, setStatus] = useState<"connecting" | "ready" | "offline">("connecting");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [reconnect, reset] = useState(0);
  const searchReply = useRef<((rows: readonly PrivateMatchCharacter[]) => void) | null>(null);
  const finishSearch = (rows: readonly PrivateMatchCharacter[] = []) => {
    const settle = searchReply.current;
    searchReply.current = null;
    settle?.(rows);
  };
  const guessReply = useRef<((accepted: boolean) => void) | null>(null);
  const finishGuess = (accepted: boolean) => {
    const settle = guessReply.current;
    guessReply.current = null;
    settle?.(accepted);
  };
  const connection = useRef<WebSocket | null>(null);
  const busy = useRef(false);
  const foreground = useRef<Command["operation"] | null>(null);
  const queued = useRef<{ roundId: string; game?: number; command: Command } | null>(null);
  const ready = useRef(false);
  const pollPending = useRef(false);
  const armResponse = useRef<() => void>(() => undefined);
  const failCurrent = useRef<() => void>(() => undefined);

  function send(command: Command) {
    if (
      (command.operation === "guess" || command.operation === "search") &&
      (view?.pause ||
        (view?.qualifier &&
          (view.qualifier.ownStatus !== "competing" || view.qualifier.phase === "finished")))
    )
      return;
    if (!ready.current || connection.current?.readyState !== WebSocket.OPEN) return false;
    if (busy.current) {
      if (
        !pollPending.current ||
        queued.current ||
        !view?.roundId ||
        (command.operation !== "guess" && command.operation !== "search")
      )
        return false;
      queued.current = { roundId: view.roundId, game: view.duel?.series?.game, command };
      setPending(true);
      setNotice("");
      return true;
    }
    foreground.current = command.operation;
    busy.current = true;
    pollPending.current = false;
    setPending(true);
    setNotice("");
    if (command.operation === "search") setResults([]);
    armResponse.current();
    try {
      connection.current.send(JSON.stringify(command));
    } catch {
      failCurrent.current();
      return false;
    }
    return true;
  }

  useEffect(() => {
    ready.current = false;
    foreground.current = null;
    queued.current = null;
    busy.current = false;
    pollPending.current = false;
    const url = new URL(
      "/api/cee/private-matches/" + encodeURIComponent(matchId) + "/socket",
      window.location.href
    );
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const socket = new WebSocket(url);
    connection.current = socket;
    let live = true;
    let authoritative: PrivateMatchPlayerView | null = null;
    let responseTimer: ReturnType<typeof setTimeout>;
    function offline(message = "") {
      if (!live) return;
      live = false;
      clearTimeout(responseTimer);
      authoritative = null;
      foreground.current = null;
      queued.current = null;
      ready.current = false;
      busy.current = false;
      pollPending.current = false;
      finishGuess(false);
      finishSearch();
      setStatus("offline");
      setPending(false);
      setView(null);
      setResults([]);
      setNotice(message);
      socket.close();
    }
    const unconfirmed = "连接已无法确认最新比赛状态。请重新连接，不会自动重发上一次操作。";
    const arm = () => {
      clearTimeout(responseTimer);
      responseTimer = setTimeout(() => offline(unconfirmed), 10_000);
    };
    armResponse.current = arm;
    failCurrent.current = () => offline(unconfirmed);
    arm();
    socket.addEventListener("close", (event) => {
      offline(
        event.code === 1011
          ? "上一次操作结果未能确认。请重新连接查看服务器记录，不要直接重试。"
          : ""
      );
    });
    socket.addEventListener("error", () => offline(unconfirmed));
    function acceptView(state: PrivateMatchPlayerView, operation: string): boolean {
      const next = sanitizePlayerView(state);
      if (!next) {
        offline();
        socket.close();
        return false;
      }
      if (stalePlayerView(authoritative, next)) return false;
      authoritative = next;
      ready.current = true;
      setStatus("ready");
      setView(next);
      if (operation === "guess" && foreground.current === "guess") finishGuess(true);
      if (next.pause || !next.canGuess || operation !== "entry") setResults([]);
      return true;
    }

    function acceptSearch(results: PrivateMatchCharacter[]): boolean {
      if (!authoritative?.canGuess || authoritative.pause) {
        finishSearch();
        setResults([]);
        clearTimeout(responseTimer);
        busy.current = false;
        pollPending.current = false;
        setPending(false);
        return false;
      }
      const valid = results.filter(
        ({ id, label }) => Number.isSafeInteger(id) && id > 0 && typeof label === "string"
      );
      setResults(valid);
      finishSearch(valid);
      return true;
    }

    function finishReceipt(operation: string | undefined) {
      // Entry pushes (e.g. another player disconnects) are not command receipts.
      if (foreground.current && operation !== foreground.current && operation !== "denied") return;
      foreground.current = null;
      const intent = queued.current;
      queued.current = null;
      clearTimeout(responseTimer);
      if (
        intent &&
        operation === "entry" &&
        authoritative?.roundId === intent.roundId &&
        authoritative.duel?.series?.game === intent.game &&
        authoritative.canGuess &&
        !authoritative.pause
      ) {
        pollPending.current = false;
        foreground.current = intent.command.operation;
        arm();
        try {
          socket.send(JSON.stringify(intent.command));
        } catch {
          offline(unconfirmed);
        }
        return;
      }
      if (intent) {
        finishGuess(false);
        finishSearch();
        setNotice("题目或席位状态已改变，本次操作没有提交。");
      }
      busy.current = false;
      pollPending.current = false;
      setPending(false);
    }

    socket.addEventListener("message", (event: MessageEvent<string>) => {
      if (!live || typeof event.data !== "string") return;
      try {
        const packet = JSON.parse(event.data) as {
          operation?: string;
          state?: PrivateMatchPlayerView;
          results?: PrivateMatchCharacter[];
        };
        if (
          (packet.operation === "entry" ||
            packet.operation === "guess" ||
            packet.operation === "open") &&
          packet.state?.matchId === matchId
        ) {
          if (!acceptView(packet.state, packet.operation)) return;
        } else if (packet.operation === "search" && Array.isArray(packet.results)) {
          if (!acceptSearch(packet.results)) return;
        } else if (packet.operation === "denied") {
          finishGuess(false);
          finishSearch();
          if (!pollPending.current) setNotice("本次操作未受理。请检查当前题目或比赛规则。");
        } else {
          offline(unconfirmed);
          return;
        }
        finishReceipt(packet.operation);
      } catch {
        offline(unconfirmed);
      }
    });
    const timer = window.setInterval(() => {
      if (
        !live ||
        document.hidden ||
        !ready.current ||
        busy.current ||
        socket.readyState !== WebSocket.OPEN
      )
        return;
      busy.current = true;
      pollPending.current = true;
      arm();
      try {
        socket.send(JSON.stringify({ operation: "entry" }));
      } catch {
        offline(unconfirmed);
      }
    }, 2_000);
    return () => {
      live = false;
      window.clearInterval(timer);
      clearTimeout(responseTimer);
      finishGuess(false);
      finishSearch();
      connection.current = null;
      socket.close();
    };
  }, [matchId, reconnect]);

  return {
    view: view?.matchId === matchId ? view : null,
    submitCharacter: (id: number): Promise<boolean> => {
      if (
        !view?.roundId ||
        !view.canGuess ||
        guessReply.current ||
        (busy.current && !pollPending.current)
      )
        return Promise.resolve(false);
      return new Promise((resolve) => {
        guessReply.current = resolve;
        if (!send({ operation: "guess", roundId: view.roundId!, characterId: id }))
          finishGuess(false);
      });
    },
    searchCharacters: (keyword: string): Promise<readonly PrivateMatchCharacter[]> => {
      if (searchReply.current || (busy.current && !pollPending.current) || !view?.canGuess)
        return Promise.resolve([]);
      return new Promise((resolve) => {
        searchReply.current = resolve;
        if (!send({ operation: "search", keyword })) finishSearch();
      });
    },
    results: view?.matchId === matchId ? results : [],
    status,
    pending,
    notice,
    send,
    reconnect: () => {
      setStatus("connecting");
      setView(null);
      setResults([]);
      setNotice("");
      setPending(false);
      reset((n) => n + 1);
    },
  };
}
