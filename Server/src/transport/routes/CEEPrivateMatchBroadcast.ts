import { Elysia } from "elysia";

import { projectCEEMatchBroadcastPause } from "../../application/CEEPrivateMatchBroadcastProjection";
import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";
import type { CEEMatchBroadcastSnapshot } from "../../shared/CEEMatchBroadcast";

const noStore = { "cache-control": "private, no-store" };

function isComparison(value: unknown) {
  return (
    value === "=" ||
    value === "+" ||
    value === "++" ||
    value === "-" ||
    value === "--" ||
    value === "?" ||
    value === "yes" ||
    value === "no"
  );
}

function notFound() {
  return Response.json({ error: "not_found" }, { status: 404, headers: noStore });
}

function projectReadout(
  snapshot: CEEMatchBroadcastSnapshot | null,
  requestedId: string,
  showReleaseReadiness: boolean
) {
  if (!snapshot || snapshot.matchId !== requestedId) return null;
  const {
    matchId,
    revision,
    phase,
    scores,
    liveGuesses,
    releasedQuestion,
    revealableQuestionNumber,
  } = snapshot;
  const pause =
    phase === "open" || phase === "draining"
      ? projectCEEMatchBroadcastPause(snapshot.pause)
      : undefined;
  return {
    matchId,
    revision,
    phase,
    ...(pause ? { pause } : {}),
    scores: scores.map(({ label, score, matchPoint }) => ({ label, score, matchPoint })),
    ...(liveGuesses && (phase === "open" || phase === "draining")
      ? {
          liveGuesses: liveGuesses.map((guess) => {
            const { entrantLabel, kind } = guess;
            if (typeof entrantLabel !== "string") throw new TypeError("Unexpected entrant label");
            if (kind === "complete") return { entrantLabel, kind };
            if (kind !== "wrong") throw new TypeError("Unexpected broadcast guess");
            const { characterLabel, feedback } = guess;
            if (typeof characterLabel !== "string")
              throw new TypeError("Unexpected character label");
            return {
              entrantLabel,
              kind,
              characterLabel,
              ...(feedback
                ? {
                    feedback: {
                      ...(isComparison(feedback.gender) ? { gender: feedback.gender } : {}),
                      ...(isComparison(feedback.year) ? { year: feedback.year } : {}),
                      ...(isComparison(feedback.rating) ? { rating: feedback.rating } : {}),
                      ...(isComparison(feedback.popularity)
                        ? { popularity: feedback.popularity }
                        : {}),
                    },
                  }
                : {}),
            };
          }),
        }
      : {}),
    ...(showReleaseReadiness &&
    phase === "open" &&
    typeof revealableQuestionNumber === "number" &&
    Number.isSafeInteger(revealableQuestionNumber) &&
    revealableQuestionNumber > 0 &&
    !releasedQuestion &&
    !pause &&
    !liveGuesses?.length
      ? { revealableQuestionNumber }
      : {}),
    ...(releasedQuestion && !pause && !liveGuesses?.length
      ? {
          releasedQuestion: {
            number: releasedQuestion.number,
            answerLabel: releasedQuestion.answerLabel,
          },
        }
      : {}),
  };
}

/** Private owner preview; designated capture has a separate, read-only authorization lane. */
export function ceePrivateMatchBroadcastRoutes(
  access: Pick<CEEPrivateMatchAccess, "withAccess">,
  readSnapshot: (
    matchId: string
  ) => CEEMatchBroadcastSnapshot | null | Promise<CEEMatchBroadcastSnapshot | null>,
  canReadCapture?: (headers: Headers, matchId: string) => boolean | Promise<boolean>
) {
  const read = new Elysia({ name: "cee-private-match-broadcast" }).get(
    "/api/cee/private-matches/:matchId/broadcast-readout",
    async ({ request, params }) => {
      try {
        const result = await access.withAccess(
          request.headers,
          params.matchId,
          "manage",
          async (_grant, userId) => ({
            userId,
            snapshot: await readSnapshot(params.matchId),
          })
        );
        if (!result.ok || !result.value.snapshot) return notFound();
        const current = await access.withAccess(
          request.headers,
          params.matchId,
          "manage",
          (_grant, userId) => userId
        );
        if (!current.ok || current.value !== result.value.userId) return notFound();
        const value = projectReadout(result.value.snapshot, params.matchId, true);
        return value ? Response.json(value, { headers: noStore }) : notFound();
      } catch {
        return notFound();
      }
    }
  );

  return canReadCapture
    ? read.get("/api/cee/private-matches/:matchId/capture-readout", async ({ request, params }) => {
        try {
          if (!(await canReadCapture(request.headers, params.matchId))) return notFound();
          const snapshot = await readSnapshot(params.matchId);
          if (!(await canReadCapture(request.headers, params.matchId))) return notFound();
          const value = projectReadout(snapshot, params.matchId, false);
          return value ? Response.json(value, { headers: noStore }) : notFound();
        } catch {
          return notFound();
        }
      })
    : read;
}
