import { useEffect, useRef, useState } from "react";

export type CEEPrivateAdjudicationKind = "bp-reset" | "answer-publish";
export interface CEEPrivateAdjudicationCursor {
  readonly roundId: string | null;
  readonly revision: number;
  readonly bpResetEpoch: number;
  readonly canReset: boolean;
  readonly canReveal: boolean;
}
interface Pending {
  readonly kind: CEEPrivateAdjudicationKind;
  readonly operationId: string;
  readonly roundId: string;
  readonly expectedRevision: number;
}
interface State {
  status: "loading" | "ready" | "unsupported" | "unavailable";
  cursor: CEEPrivateAdjudicationCursor | null;
  pending: Pending | null;
  busy: boolean;
  outcome: "idle" | "success" | "denied" | "unknown";
  outcomeKind?: CEEPrivateAdjudicationKind;
  outcomeRoundId?: string;
}
interface Scope {
  readonly matchId: string;
  readonly controller: AbortController;
  durable: boolean;
  cursorRequest: number;
  state: State;
}

const initial = (): State => ({
  status: "loading",
  cursor: null,
  pending: null,
  busy: false,
  outcome: "idle",
});
const ordinal = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const opaque = (v: unknown): v is string =>
  typeof v === "string" && v.length > 0 && v.length <= 128 && v.trim() === v;
const kindOf = (v: unknown): v is CEEPrivateAdjudicationKind =>
  v === "bp-reset" || v === "answer-publish";
const operationIdOf = (v: unknown): v is string =>
  typeof v === "string" && /^[a-zA-Z0-9_-]{1,128}$/u.test(v);
const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

function cursorOf(value: unknown): CEEPrivateAdjudicationCursor | null {
  const data = record(value);
  if (!data) return null;
  const { roundId, revision, bpResetEpoch, canReset, canReveal } = data;
  return (roundId === null || opaque(roundId)) &&
    ordinal(revision) &&
    ordinal(bpResetEpoch) &&
    typeof canReset === "boolean" &&
    typeof canReveal === "boolean"
    ? { roundId, revision, bpResetEpoch, canReset, canReveal }
    : null;
}

function pendingOf(value: unknown): Pending | null {
  const data = record(value);
  if (!data) return null;
  const { kind, operationId, roundId, expectedRevision } = data;
  return kindOf(kind) && operationIdOf(operationId) && opaque(roundId) && ordinal(expectedRevision)
    ? { kind, operationId, roundId, expectedRevision }
    : null;
}

const storageKey = (matchId: string) =>
  `cee.private-adjudication.pending:${encodeURIComponent(matchId)}`;
const path = (matchId: string) => `/api/cee/private-matches/${encodeURIComponent(matchId)}`;

function stillEligible(cursor: CEEPrivateAdjudicationCursor, pending: Pending): boolean {
  return (
    cursor.roundId === pending.roundId &&
    cursor.revision === pending.expectedRevision &&
    (pending.kind === "bp-reset" ? cursor.canReset : cursor.canReveal)
  );
}

function matchesReceipt(value: unknown, pending: Pending): boolean {
  const data = record(value);
  return (
    !!data &&
    data.kind === pending.kind &&
    data.operationId === pending.operationId &&
    (data.roundId === undefined || data.roundId === pending.roundId) &&
    ordinal(data.revision) &&
    data.revision === pending.expectedRevision + 1 &&
    ordinal(data.bpResetEpoch)
  );
}

/** Owner adjudications have explicit retries; no gameplay command, credential or answer is stored. */
export function useCEEPrivateMatchAdjudication(matchId: string) {
  const active = useRef<Scope | null>(null);
  const [view, setView] = useState<{ matchId: string; state: State }>({
    matchId,
    state: initial(),
  });
  const valid = (scope: Scope) => active.current === scope && !scope.controller.signal.aborted;
  const publish = (scope: Scope, next: Partial<State>) => {
    if (!valid(scope)) return;
    scope.state = { ...scope.state, ...next };
    setView({ matchId: scope.matchId, state: scope.state });
  };

  const runFetch = (scope: Scope, suffix: string, init?: RequestInit) =>
    fetch(path(scope.matchId) + suffix, {
      ...init,
      credentials: "same-origin",
      cache: "no-store",
      signal: AbortSignal.any([scope.controller.signal, AbortSignal.timeout(10_000)]),
    });

  const authority = async (scope: Scope): Promise<CEEPrivateAdjudicationCursor | null> => {
    const requestNumber = ++scope.cursorRequest;
    const current = () => valid(scope) && scope.cursorRequest === requestNumber;
    try {
      const response = await runFetch(scope, "/adjudication");
      if (!current()) return null;
      if (response.status === 404 && !scope.durable && !scope.state.pending) {
        publish(scope, { status: "unsupported", cursor: null });
        return null;
      }
      if (response.ok) {
        const cursor = cursorOf(await response.json());
        if (!current()) return null;
        if (cursor) {
          scope.durable = true;
          publish(scope, { status: "ready", cursor });
          return cursor;
        }
      }
    } catch {
      // Transient failure or lost authorization, never treat this as legacy support.
    }
    if (current()) publish(scope, { status: "unavailable", cursor: null });
    return null;
  };

  const closePending = (scope: Scope, outcome: "success" | "denied") => {
    if (!valid(scope)) return;
    try {
      sessionStorage.removeItem(storageKey(scope.matchId));
    } catch {
      // A retained entry is safe: later lookup uses the same opaque operation ID.
    }
    publish(scope, {
      pending: null,
      outcome,
      outcomeKind: scope.state.pending?.kind,
      outcomeRoundId: scope.state.pending?.roundId,
    });
  };

  const findReceipt = async (scope: Scope, pending: Pending) => {
    try {
      const response = await runFetch(
        scope,
        `/adjudication/receipts/${encodeURIComponent(pending.operationId)}`
      );
      if (response.status === 404) return "missing";
      if (response.ok && matchesReceipt(await response.json(), pending)) return "found";
    } catch {
      // Corrupt, unavailable, or ambiguous receipt: don't transmit another mutation.
    }
    return "unknown";
  };

  const post = async (scope: Scope, pending: Pending) => {
    if (!valid(scope)) return;
    const { kind, operationId, roundId, expectedRevision } = pending;
    const suffix = kind === "bp-reset" ? "/bp-reset" : "/broadcast-release";
    try {
      const response = await runFetch(scope, suffix, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ operationId, roundId, expectedRevision }),
      });
      if (!valid(scope)) return;
      if (response.ok && matchesReceipt(await response.json(), pending)) {
        closePending(scope, "success");
        await authority(scope);
        return;
      }
      if (response.status === 404) {
        const found = await findReceipt(scope, pending);
        if (found === "found" || (found === "missing" && (await authority(scope)))) {
          closePending(scope, found === "found" ? "success" : "denied");
          await authority(scope);
          return;
        }
      }
    } catch {
      // A timeout or connection loss may have happened after the commit.
    }
    publish(scope, {
      outcome: "unknown",
      outcomeKind: scope.state.pending?.kind,
      outcomeRoundId: scope.state.pending?.roundId,
    });
  };

  const submit = async (kind: CEEPrivateAdjudicationKind) => {
    const scope = active.current;
    if (
      !scope ||
      scope.matchId !== matchId ||
      scope.state.busy ||
      scope.state.pending ||
      !scope.state.cursor?.roundId ||
      !kindOf(kind)
    )
      return;
    const displayed = scope.state.cursor;
    publish(scope, {
      busy: true,
      outcome: "idle",
      outcomeKind: kind,
      outcomeRoundId: displayed.roundId ?? undefined,
    });
    try {
      const latest = await authority(scope);
      if (!valid(scope) || !latest) return;
      const pending = {
        kind,
        operationId: crypto.randomUUID?.() ?? "",
        roundId: displayed.roundId!,
        expectedRevision: displayed.revision,
      };
      if (!operationIdOf(pending.operationId) || !stillEligible(latest, pending)) {
        publish(scope, { outcome: "denied" });
        return;
      }
      try {
        sessionStorage.setItem(storageKey(matchId), JSON.stringify(pending));
      } catch {
        publish(scope, { outcome: "denied" });
        return;
      }
      publish(scope, { pending });
      await post(scope, pending);
    } finally {
      publish(scope, { busy: false });
    }
  };

  const retry = async () => {
    const scope = active.current;
    const pending = scope?.state.pending;
    if (!scope || scope.matchId !== matchId || !pending || scope.state.busy) return;
    publish(scope, { busy: true });
    try {
      const cursor = await authority(scope);
      if (!cursor || !valid(scope)) return;
      const found = await findReceipt(scope, pending);
      if (!valid(scope)) return;
      if (found === "found") {
        closePending(scope, "success");
      } else if (found === "missing") {
        if (stillEligible(cursor, pending)) await post(scope, pending);
        else closePending(scope, "denied");
      } else {
        publish(scope, {
          outcome: "unknown",
          outcomeKind: scope.state.pending?.kind,
          outcomeRoundId: scope.state.pending?.roundId,
        });
      }
    } finally {
      publish(scope, { busy: false });
    }
  };

  useEffect(() => {
    const scope: Scope = {
      matchId,
      controller: new AbortController(),
      durable: false,
      cursorRequest: 0,
      state: initial(),
    };
    active.current = scope;
    try {
      const saved = sessionStorage.getItem(storageKey(matchId));
      const pending = saved ? pendingOf(JSON.parse(saved)) : null;
      if (pending)
        scope.state = {
          ...scope.state,
          pending,
          outcome: "unknown",
          outcomeKind: pending.kind,
          outcomeRoundId: pending.roundId,
        };
    } catch {
      // A corrupt or unavailable session store must not authorize a mutation.
    }

    let polling = true;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      if (!scope.state.busy) await authority(scope);
      if (polling && scope.state.status !== "unsupported")
        timer = setTimeout(() => void check(), 1500);
    };
    void check();
    return () => {
      polling = false;
      clearTimeout(timer);
      scope.controller.abort();
    };
    // Each mounted scope has its own AbortController and serialized explicit action.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [matchId]);

  return {
    ...(view.matchId === matchId ? view.state : initial()),
    submit,
    retry,
    refresh: async () => {
      const scope = active.current;
      if (scope?.matchId === matchId && !scope.state.busy) await authority(scope);
    },
  };
}
