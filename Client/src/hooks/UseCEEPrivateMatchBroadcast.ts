import { decodeDuelSeries } from "@/lib/CEEPrivateDuelView";
import { useEffect, useState } from "react";

import type { CEEMatchBroadcastSnapshot } from "@bakagame/shared";
import {
  copyPublicDuelBoard,
  readCEETournamentGuessValues,
  readCEETournamentTags,
} from "@bakagame/shared/values";

export type CEEPrivateMatchBroadcastView = CEEMatchBroadcastSnapshot;

const record = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
const isCount = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;

const comparisons = ["=", "+", "++", "-", "--", "?", "yes", "no"] as const;
const isComparison = (v: unknown): v is (typeof comparisons)[number] =>
  comparisons.some((value) => value === v);

function decodeFeedback(input: unknown) {
  const raw = record(input);
  if (!raw) return null;
  const feedback: Partial<
    Record<
      "gender" | "year" | "rating" | "popularity" | "latestYear" | "appearancesCount" | "franchise",
      (typeof comparisons)[number]
    >
  > = {};
  for (const key of [
    "gender",
    "year",
    "rating",
    "popularity",
    "latestYear",
    "appearancesCount",
    "franchise",
  ] as const) {
    const clue = raw[key];
    if (clue === undefined) continue;
    if (
      !isComparison(clue) ||
      (key === "franchise" && clue !== "yes" && clue !== "no" && clue !== "?")
    )
      return null;
    feedback[key] = clue;
  }
  return feedback;
}

function decodeGuessLabels(
  row: Record<string, unknown>
): { teamLabel?: string; side?: 0 | 1 } | null {
  if (row.side !== undefined && row.side !== 0 && row.side !== 1) return null;
  const teamLabel = row.teamLabel;
  return {
    ...(typeof teamLabel === "string" &&
    teamLabel.trim() === teamLabel &&
    teamLabel.length > 0 &&
    teamLabel.length <= 120
      ? { teamLabel }
      : {}),
    ...(row.side === 0 || row.side === 1 ? { side: row.side } : {}),
  };
}
function decodeGuesses(raw: unknown): CEEPrivateMatchBroadcastView["liveGuesses"] | null {
  if (raw === undefined) return undefined;
  if (!Array.isArray(raw)) return null;
  const guesses: NonNullable<CEEPrivateMatchBroadcastView["liveGuesses"]>[number][] = [];
  for (const candidate of raw) {
    const row = record(candidate);
    if (!row || typeof row.entrantLabel !== "string") return null;
    const { entrantLabel, kind } = row;
    const labels = decodeGuessLabels(row);
    if (!labels) return null;
    if (kind === "complete") {
      guesses.push({ entrantLabel, ...labels, kind });
      continue;
    }
    if (kind !== "wrong" || typeof row.characterLabel !== "string") return null;
    const { characterLabel } = row;
    if (row.feedback === undefined) {
      guesses.push({
        entrantLabel,
        ...labels,
        kind,
        characterLabel,
        ...readCEETournamentTags(row),
      });
      continue;
    }
    const feedback = decodeFeedback(row.feedback);
    if (!feedback) return null;
    guesses.push({
      entrantLabel,
      ...labels,
      kind,
      characterLabel,
      feedback,
      ...readCEETournamentGuessValues(row.values, feedback),
      ...readCEETournamentTags(row),
    });
  }
  return guesses;
}

function decodeDuelBoard(
  raw: unknown,
  scores: CEEPrivateMatchBroadcastView["scores"],
  guesses: CEEPrivateMatchBroadcastView["liveGuesses"]
): CEEPrivateMatchBroadcastView["duelBoard"] | null {
  if (raw === undefined) return undefined;
  if (!record(raw) || scores.length !== 2) return null;
  try {
    const { duelBoard } = copyPublicDuelBoard(raw as CEEPrivateMatchBroadcastView["duelBoard"]);
    if (!duelBoard || duelBoard.sides.some((side, index) => side.label !== scores[index]?.label))
      return null;
    if (guesses?.some((guess) => guess.side === undefined)) return null;
    return duelBoard;
  } catch {
    return null;
  }
}
function decodePause(raw: unknown): CEEPrivateMatchBroadcastView["pause"] | null {
  if (raw === undefined) return undefined;
  const row = record(raw);
  if (!row) return null;
  const { state, missingCount, remainingMs, missingLabels } = row;
  if (
    (state !== "paused" && state !== "resuming") ||
    !isCount(missingCount) ||
    (remainingMs !== null && !isCount(remainingMs))
  )
    return null;
  const labels =
    Array.isArray(missingLabels) && missingLabels.length <= missingCount
      ? missingLabels.filter(
          (label): label is string =>
            typeof label === "string" &&
            label.length > 0 &&
            label.length <= 120 &&
            label.trim() === label
        )
      : [];
  return { state, missingCount, remainingMs, ...(labels.length ? { missingLabels: labels } : {}) };
}

function decodeScores(raw: unknown[]) {
  const scores: { label: string; score: number; matchPoint: boolean }[] = [];
  for (const candidate of raw) {
    const score = record(candidate);
    if (
      !score ||
      typeof score.label !== "string" ||
      !isCount(score.score) ||
      typeof score.matchPoint !== "boolean"
    )
      return null;
    scores.push({ label: score.label, score: score.score, matchPoint: score.matchPoint });
  }
  return scores;
}

function decode(
  raw: unknown,
  id: string,
  access: "owner" | "capture"
): CEEPrivateMatchBroadcastView | null {
  const value = record(raw);
  if (!value || value.matchId !== id || !isCount(value.revision) || !Array.isArray(value.scores))
    return null;
  const { phase, revision } = value;
  if (phase !== "before" && phase !== "open" && phase !== "draining" && phase !== "archive")
    return null;
  const scores = decodeScores(value.scores);
  if (!scores) return null;
  const liveGuesses = decodeGuesses(value.liveGuesses);
  if (liveGuesses === null) return null;
  const duelBoard = decodeDuelBoard(value.duelBoard, scores, liveGuesses);
  if (duelBoard === null) return null;
  const revealable = value.revealableQuestionNumber;
  const pause = decodePause(value.pause);
  if (pause === null) return null;
  const duelSeries = decodeDuelSeries(value.duelSeries);
  if (value.duelSeries !== undefined && !duelSeries) return null;
  const base: CEEPrivateMatchBroadcastView = {
    ...(duelSeries ? { duelSeries } : {}),
    ...(duelBoard ? { duelBoard } : {}),
    matchId: id,
    revision,
    phase,
    scores,
    ...(pause && (phase === "open" || phase === "draining") ? { pause } : {}),
    ...(liveGuesses && (phase === "open" || phase === "draining") ? { liveGuesses } : {}),
    ...(access === "owner" &&
    phase === "open" &&
    isCount(revealable) &&
    revealable > 0 &&
    value.releasedQuestion === undefined &&
    !pause &&
    !liveGuesses?.length
      ? { revealableQuestionNumber: revealable }
      : {}),
  };
  if (value.releasedQuestion === undefined || pause || liveGuesses?.length) return base;
  const question = record(value.releasedQuestion);
  if (
    !question ||
    !isCount(question.number) ||
    question.number < 1 ||
    typeof question.answerLabel !== "string"
  )
    return null;
  return {
    ...base,
    releasedQuestion: {
      number: question.number,
      answerLabel: question.answerLabel,
    },
  };
}

/** During a poll, retain only the authoritative non-secret summary. */
function pendingBroadcastSnapshot(
  latest: CEEPrivateMatchBroadcastView
): CEEPrivateMatchBroadcastView {
  const {
    matchId,
    revision,
    phase,
    scores,
    pause,
    revealableQuestionNumber,
    duelSeries,
    duelBoard,
  } = latest;
  return {
    matchId,
    ...(duelSeries ? { duelSeries } : {}),
    ...(duelBoard
      ? {
          duelBoard: {
            sides: duelBoard.sides.map(({ side, label, bpCount }) => ({
              side,
              label,
              bpCount,
              bpLabels: [],
            })),
          },
        }
      : {}),
    revision,
    phase,
    scores,
    ...(pause ? { pause } : {}),
    ...(revealableQuestionNumber === undefined ? {} : { revealableQuestionNumber }),
  };
}
/** Local operator preview, with no persistent/session-storage copy of private data. */
export function useCEEPrivateMatchBroadcast(
  matchId: string | null,
  intervalMs = 2000,
  access: "owner" | "capture" = "owner"
) {
  const [observed, setObserved] = useState<{
    access: "owner" | "capture";
    snapshot: CEEPrivateMatchBroadcastView;
  } | null>(null);
  useEffect(() => {
    if (!matchId) return;
    const setSnapshot = (snapshot: CEEPrivateMatchBroadcastView | null) =>
      setObserved(snapshot ? { access, snapshot } : null);
    let stopped = false;
    let hiddenByNavigation = false;
    let timer: ReturnType<typeof setTimeout>;
    let controller: AbortController;
    let highestRevision = -1;
    let latest: CEEPrivateMatchBroadcastView | null = null;

    const clearOffline = () => {
      controller?.abort();
      latest = null;
      setSnapshot(null);
    };
    const refresh = async () => {
      if (stopped || hiddenByNavigation) return;
      if (!navigator.onLine) {
        clearOffline();
        timer = setTimeout(() => void refresh(), Math.max(250, intervalMs));
        return;
      }
      const active = new AbortController();
      controller = active;
      const deadline = setTimeout(() => active.abort(), 10_000);
      if (latest) setSnapshot(pendingBroadcastSnapshot(latest));
      try {
        const result = await fetch(
          `/api/cee/private-matches/${encodeURIComponent(matchId)}/${access === "capture" ? "capture-readout" : "broadcast-readout"}`,
          { credentials: "same-origin", cache: "no-store", signal: active.signal }
        );
        const decoded = result.ok ? decode(await result.json(), matchId, access) : null;
        if (stopped || hiddenByNavigation || controller !== active) return;
        latest =
          decoded && decoded.revision >= highestRevision && !active.signal.aborted ? decoded : null;
        if (latest) highestRevision = latest.revision;
        setSnapshot(latest);
      } catch {
        if (!stopped && !hiddenByNavigation && controller === active) {
          latest = null;
          setSnapshot(null);
        }
      } finally {
        clearTimeout(deadline);
        if (!stopped && !hiddenByNavigation && controller === active)
          timer = setTimeout(() => void refresh(), Math.max(250, intervalMs));
      }
    };
    const hide = () => {
      hiddenByNavigation = true;
      clearTimeout(timer);
      clearOffline();
    };
    const show = () => {
      if (!hiddenByNavigation) return;
      hiddenByNavigation = false;
      void refresh();
    };
    window.addEventListener("offline", clearOffline);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    void refresh();
    return () => {
      stopped = true;
      window.removeEventListener("offline", clearOffline);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      controller?.abort();
      clearTimeout(timer);
    };
  }, [matchId, intervalMs, access]);
  return observed?.access === access && observed.snapshot.matchId === matchId
    ? observed.snapshot
    : null;
}
