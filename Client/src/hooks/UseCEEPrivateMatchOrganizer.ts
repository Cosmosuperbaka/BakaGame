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

const ownerRefreshMs = 1250;
const responseBudgetMs = 10_000;

type OwnerRoom = Readonly<{
  phase: "waiting" | "guessing" | "settled";
  matchPhase: "before" | "open" | "draining" | "archive";
  roundNumber: number;
  roundId: string | null;
  duel?: CEEPrivateDuelView;
  qualifier?: CEEPrivateQualifierView;
  pause?: CEEPrivateMatchPauseView;
}>;

type ConnectionView =
  | { kind: "loading" }
  | { kind: "unavailable"; unknownOutcome?: boolean }
  | {
      kind: "ready";
      room: OwnerRoom;
      opening: boolean;
      denied: boolean;
      resuming: boolean;
      resumeDenied: boolean;
    };

function record(input: unknown): Record<string, unknown> | null {
  return input && typeof input === "object" && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : null;
}

function readOwnerRoom(value: unknown, matchId: string, roomId: string): OwnerRoom | null {
  const state = record(value);
  if (!state || state.matchId !== matchId || state.roomId !== roomId || state.role !== "owner") {
    return null;
  }
  const { phase, matchPhase, roundNumber, roundId } = state;
  if (phase !== "waiting" && phase !== "guessing" && phase !== "settled") return null;
  if (
    matchPhase !== "before" &&
    matchPhase !== "open" &&
    matchPhase !== "draining" &&
    matchPhase !== "archive"
  ) {
    return null;
  }
  if (typeof roundNumber !== "number" || !Number.isSafeInteger(roundNumber) || roundNumber < 0) {
    return null;
  }
  if (
    roundId !== null &&
    roundId !== undefined &&
    (typeof roundId !== "string" ||
      roundId.length < 1 ||
      roundId.length > 128 ||
      roundId.trim() !== roundId)
  ) {
    return null;
  }
  const series = decodeDuelSeries(state.duelSeries);
  const duel = decodePrivateDuelView(state.duel);
  if (state.duelSeries !== undefined && (!series || !duel)) return null;
  const qualifier = decodePrivateQualifierView(state.qualifier);
  if (state.qualifier !== undefined && !qualifier) return null;
  const pause = decodePrivateMatchPause(state.pause);
  if (state.pause !== undefined && !pause) return null;
  return {
    phase,
    matchPhase,
    roundNumber,
    roundId: roundId ?? null,
    duel: duel ? { ...duel, series } : undefined,
    qualifier,
    pause,
  };
}

type RoomOperation = "entry" | "open" | "resume";
type OwnerCommand = Exclude<RoomOperation, "entry">;

function canSend(command: OwnerCommand, room: OwnerRoom | null): boolean {
  if (!room) return false;
  if (command === "resume") return room.pause?.canResume === true;
  return (
    room.matchPhase === "open" &&
    room.phase !== "guessing" &&
    !room.pause &&
    room.duel?.phase !== "finished" &&
    room.qualifier?.phase !== "finished"
  );
}
const unavailable: ConnectionView = { kind: "unavailable" };

/** Authenticate the fixed room before connecting. Only the narrow native owner DTO is consumed. */
export function useCEEPrivateMatchOrganizer(matchId: string, attempt: number) {
  const [observed, setObserved] = useState<{
    matchId: string;
    attempt: number;
    view: ConnectionView;
    advancingGame: boolean;
    advanceNotice: string;
  }>({
    matchId,
    attempt,
    view: { kind: "loading" },
    advancingGame: false,
    advanceNotice: "",
  });
  const currentScope = observed.matchId === matchId && observed.attempt === attempt;
  const advance = useRef<() => void>(() => undefined);
  const sendCommand = useRef<(command: OwnerCommand) => void>(() => undefined);

  useEffect(() => {
    const controller = new AbortController();
    const api = `/api/cee/private-matches/${encodeURIComponent(matchId)}`;
    let socket: WebSocket | undefined;
    let responseTimer: ReturnType<typeof setTimeout>;
    let pollTimer: ReturnType<typeof setTimeout>;
    let pending: RoomOperation | null = "entry";
    let current: OwnerRoom | null = null;
    let blockedGame: string | null = null;
    let advancing = false;
    const update = (
      patch: Partial<Pick<typeof observed, "view" | "advancingGame" | "advanceNotice">>
    ) => {
      if (controller.signal.aborted) return;
      setObserved((previous) => ({
        ...(previous.matchId === matchId && previous.attempt === attempt
          ? previous
          : {
              matchId,
              attempt,
              view: { kind: "loading" } as ConnectionView,
              advancingGame: false,
              advanceNotice: "",
            }),
        ...patch,
      }));
    };
    const setView = (view: ConnectionView) => update({ view });
    const setAdvancingGame = (advancingGame: boolean) => update({ advancingGame });
    const setAdvanceNotice = (advanceNotice: string) => update({ advanceNotice });
    let denied = false;
    let resumeDenied = false;
    let queued: OwnerCommand | null = null;

    const fail = (unknownOutcome = false) => {
      if (controller.signal.aborted) return;
      setView(unknownOutcome ? { kind: "unavailable", unknownOutcome: true } : unavailable);
      controller.abort();
      clearTimeout(responseTimer);
      clearTimeout(pollTimer);
      socket?.close();
      current = null;
    };
    const live = () => {
      if (!controller.signal.aborted && current) {
        setView({
          kind: "ready",
          room: current,
          opening: pending === "open",
          denied,
          resuming: pending === "resume",
          resumeDenied,
        });
      }
    };
    const armTimeout = () => {
      clearTimeout(responseTimer);
      responseTimer = setTimeout(fail, responseBudgetMs);
    };
    const send = (operation: RoomOperation) => {
      if (!socket || socket.readyState !== WebSocket.OPEN || pending) return;
      pending = operation;
      if (operation === "open") denied = false;
      if (operation === "resume") resumeDenied = false;
      armTimeout();
      try {
        socket.send(JSON.stringify({ operation }));
      } catch {
        fail();
      }
      live();
    };
    const schedule = () => {
      clearTimeout(pollTimer);
      pollTimer = setTimeout(() => send("entry"), ownerRefreshMs);
    };
    const connect = async () => {
      try {
        const response = await fetch(api, {
          signal: controller.signal,
          credentials: "same-origin",
          cache: "no-store",
        });
        const entry = response.ok ? record(await response.json()) : null;
        if (controller.signal.aborted) return;
        if (
          entry?.matchId !== matchId ||
          entry.role !== "owner" ||
          typeof entry.roomId !== "string"
        ) {
          fail();
          return;
        }
        const roomId = entry.roomId;
        const address = new URL(`${api}/socket`, window.location.href);
        address.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
        socket = new WebSocket(address);
        socket.onclose = (event) => fail(event.code === 1011);
        socket.onerror = () => fail();
        socket.onmessage = (event) => {
          if (controller.signal.aborted || !pending || typeof event.data !== "string") return;
          try {
            const packet = record(JSON.parse(event.data));
            if (packet?.operation === "denied" && pending !== "entry" && current) {
              denied = pending === "open";
              resumeDenied = pending === "resume";
            } else {
              if (packet?.operation !== pending) throw new Error("Unexpected room response");
              const received = readOwnerRoom(packet.state, matchId, roomId);
              if (!received) throw new Error("Unexpected room view");
              current = received;
            }
            clearTimeout(responseTimer);
            pending = null;
            live();
            const next = queued;
            queued = null;
            if (next && canSend(next, current)) send(next);
            else schedule();
          } catch {
            fail();
          }
        };
        armTimeout();
      } catch {
        fail();
      }
    };
    const advanceGame = async () => {
      const series = current?.duel?.series;
      if (controller.signal.aborted || advancing || !series || series.phase !== "between-games")
        return;
      const token = series.game + ":" + series.revision;
      if (token === blockedGame) return;
      blockedGame = token;
      advancing = true;
      setAdvancingGame(true);
      setAdvanceNotice("");
      try {
        const response = await fetch(api + "/next-duel-game", {
          method: "POST",
          credentials: "same-origin",
          cache: "no-store",
          signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ game: series.game, expectedRevision: series.revision }),
        });
        if (controller.signal.aborted) return;
        const ok = response.ok && record(await response.json())?.ok === true;
        if (!controller.signal.aborted)
          setAdvanceNotice(
            ok
              ? "已进入下一局，正在同步比分。"
              : response.status === 409
                ? "局次已改变或尚未解锁，请核对最新比分。"
                : "未确认操作结果。请刷新核对，不会自动重试。"
          );
      } catch {
        if (!controller.signal.aborted)
          setAdvanceNotice("未确认操作结果。请刷新核对，不会自动重试。");
      } finally {
        advancing = false;
        if (!controller.signal.aborted) {
          setAdvancingGame(false);
          if (!pending) send("entry");
        }
      }
    };
    advance.current = () => void advanceGame();
    sendCommand.current = (command) => {
      if (!canSend(command, current)) return;
      if (pending === "entry") queued = command;
      else send(command);
    };
    armTimeout();
    void connect();
    return () => {
      controller.abort();
      clearTimeout(responseTimer);
      clearTimeout(pollTimer);
      socket?.close();
      sendCommand.current = () => undefined;
      advance.current = () => undefined;
    };
  }, [matchId, attempt]);

  return {
    view: currentScope ? observed.view : ({ kind: "loading" } as const),
    nextDuelGame: () => advance.current(),
    advancingGame: currentScope && observed.advancingGame,
    advanceNotice: currentScope ? observed.advanceNotice : "",
    open: () => sendCommand.current("open"),
    resume: () => sendCommand.current("resume"),
  };
}
