import { expect, test } from "bun:test";
import { CEEPrivateMatchSocketClock } from "../src/application/CEEPrivateMatchSocketClock";

test("no eligible seat creates no timer, and a stale delayed callback cannot tick a later round", async () => {
  const scheduler = new CEEPrivateMatchSocketClock();
  const verifying = Promise.withResolvers<void>();
  const releaseAuth = Promise.withResolvers<boolean>();
  const didWake = Promise.withResolvers<void>();
  let eligible = false;
  let roundId = "round-1";
  let at = Date.now();
  let verified = 0;
  const calls: string[] = [];
  const leave = scheduler.attach(
    "match",
    {
      seatId: "seat",
      authorized: async () => {
        if (++verified === 1) {
          verifying.resolve();
          return releaseAuth.promise;
        }
        return true;
      },
    },
    {
      readWake: (seats) =>
        eligible && seats.includes("seat")
          ? { roundId, at, delayMs: Math.max(0, at - Date.now()) }
          : null,
      runWake: (round) => {
        calls.push(round);
        didWake.resolve();
      },
    }
  );
  try {
    await Bun.sleep(15);
    expect(verified).toBe(0);
    eligible = true;
    scheduler.refresh("match");
    await verifying.promise;
    roundId = "round-2";
    at = Date.now();
    releaseAuth.resolve(true);
    await didWake.promise;
    expect(calls).toEqual(["round-2"]);
    await Bun.sleep(15);
    expect(calls).toEqual(["round-2"]);
  } finally {
    leave();
  }
});

test("last leave and revoked roster avoid firing even if a clock was queued", async () => {
  const scheduler = new CEEPrivateMatchSocketClock();
  let calls = 0;
  let asserted = 0;
  const at = Date.now() + 20;
  const source = {
    readWake: () => ({ roundId: "active", at, delayMs: Math.max(0, at - Date.now()) }),
    runWake: () => {
      calls++;
    },
  };
  const leave = scheduler.attach(
    "match-a",
    {
      seatId: "one",
      authorized: async () => {
        asserted++;
        return true;
      },
    },
    source
  );
  const detach = scheduler.attach(
    "match-b",
    {
      seatId: "two",
      authorized: async () => {
        asserted++;
        return false;
      },
    },
    source
  );
  leave();
  try {
    await Bun.sleep(75);
    expect(calls).toBe(0);
    expect(asserted).toBe(1);
  } finally {
    detach();
  }
});

test("same match and round in a replacement generation never inherit the old callback or roster lease", async () => {
  const scheduler = new CEEPrivateMatchSocketClock();
  const checkingOld = Promise.withResolvers<void>();
  const resumeOldCheck = Promise.withResolvers<boolean>();
  const at = Date.now();
  const wake = () => ({ roundId: "same-round", at, delayMs: 0 });
  const calls: string[] = [];
  const detachOld = scheduler.attach(
    "same-match",
    {
      seatId: "seat",
      authorized: () => {
        checkingOld.resolve();
        return resumeOldCheck.promise;
      },
    },
    {
      readWake: wake,
      runWake: () => {
        calls.push("old");
      },
    }
  );
  await checkingOld.promise;
  const detachNew = scheduler.attach(
    "same-match",
    {
      seatId: "seat",
      authorized: async () => true,
    },
    {
      readWake: wake,
      runWake: () => {
        calls.push("new");
      },
    }
  );
  try {
    resumeOldCheck.resolve(true);
    await Bun.sleep(15);
    expect(calls).toEqual(["new"]);
  } finally {
    detachOld();
    detachNew();
  }
});
