import {
  decodePrivateMatchPause,
  type CEEPrivateMatchPauseView,
} from "@/lib/CEEPrivateMatchPauseView";
import {
  decodePrivateQualifierView,
  type CEEPrivateQualifierView,
} from "@/lib/CEEPrivateQualifierView";
import { useEffect, useRef, useState } from "react";
import { decodePrivateDuelView, type CEEPrivateDuelView } from "@/lib/CEEPrivateDuelView";

type Scope = "gender" | "year" | "rating" | "popularity";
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
  qualifier?: CEEPrivateQualifierView;
  pause?: CEEPrivateMatchPauseView;
  attempts?: number;
  canGuess?: boolean;
  history?: readonly {
    label: string;
    correct: boolean;
    feedback: Partial<Record<Scope, string>>;
  }[];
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
  const qualifier = decodePrivateQualifierView(state.qualifier);
  const pause = decodePrivateMatchPause(state.pause);
  if ((state.qualifier !== undefined && !qualifier) || (state.pause !== undefined && !pause))
    return null;
  const readOnly =
    qualifier && (qualifier.ownStatus !== "competing" || qualifier.phase === "finished");
  return {
    ...state,
    duel: decodePrivateDuelView(state.duel),
    qualifier,
    pause,
    ...(pause ? { canGuess: false } : {}),
    ...(readOnly ? { canGuess: false, history: undefined, attempts: undefined } : {}),
  };
}

export function useCEEPrivateMatchPlayer(matchId: string) {
  const [view, setView] = useState<PrivateMatchPlayerView | null>(null);
  const [results, setResults] = useState<readonly PrivateMatchCharacter[]>([]);
  const [status, setStatus] = useState<"connecting" | "ready" | "offline">("connecting");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [reconnect, reset] = useState(0);
  const connection = useRef<WebSocket | null>(null);
  const busy = useRef(false);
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
    if (!ready.current || busy.current || connection.current?.readyState !== WebSocket.OPEN) return;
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
    }
  }

  useEffect(() => {
    ready.current = false;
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
      ready.current = false;
      busy.current = false;
      pollPending.current = false;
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
          const next = sanitizePlayerView(packet.state);
          if (!next) {
            offline();
            socket.close();
            return;
          }
          authoritative = next;
          ready.current = true;
          setStatus("ready");
          setView(next);
          if (next.pause || !next.canGuess || packet.operation !== "entry") setResults([]);
        } else if (packet.operation === "search" && Array.isArray(packet.results)) {
          if (!authoritative || !authoritative.canGuess || authoritative.pause) {
            setResults([]);
            clearTimeout(responseTimer);
            busy.current = false;
            pollPending.current = false;
            setPending(false);
            return;
          }
          setResults(
            packet.results.filter(
              ({ id, label }) => Number.isSafeInteger(id) && id > 0 && typeof label === "string"
            )
          );
        } else if (packet.operation === "denied") {
          if (!pollPending.current) setNotice("本次操作未受理。请检查当前题目或比赛规则。");
        } else {
          offline(unconfirmed);
          return;
        }
        clearTimeout(responseTimer);
        busy.current = false;
        pollPending.current = false;
        setPending(false);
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
      connection.current = null;
      socket.close();
    };
  }, [matchId, reconnect]);

  return {
    view: view?.matchId === matchId ? view : null,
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
