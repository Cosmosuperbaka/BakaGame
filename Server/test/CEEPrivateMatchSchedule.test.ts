import { expect, test } from "bun:test";
import { createCEEPrivateMatchScheduleReader } from "../src/application/CEEPrivateMatchSchedule";
import { createCEEMatchLifecycle, openCEEMatchQuestion } from "../src/domain/CEEMatchLifecycle";

test("admission retains the match identity and exposes a read-only archive past the cutoff", async () => {
  const initial = createCEEMatchLifecycle({
    matchId: "tournament-match",
    roomId: "private-room",
    startAt: 10,
    endAt: 20,
    drainGraceMs: 5,
  });
  const lifecycle = openCEEMatchQuestion(initial, { questionId: "private-question", now: 15 });
  let time = 19;
  const read = createCEEPrivateMatchScheduleReader(
    () => lifecycle,
    () => time
  );

  expect(await read("tournament-match")).toEqual({
    matchId: "tournament-match",
    roomId: "private-room",
    phase: "open",
  });
  time = 20;
  expect((await read("tournament-match"))?.phase).toBe("draining");
  time = 25;
  const archive = await read("tournament-match");
  expect(archive).toEqual({
    matchId: "tournament-match",
    roomId: "private-room",
    phase: "archive",
  });
  expect(Object.isFrozen(archive)).toBe(true);
  expect(lifecycle.active?.id).toBe("private-question");
  expect(lifecycle.bpResetEpoch).toBe(0);
  expect(await read("private-room")).toBeNull();
});
