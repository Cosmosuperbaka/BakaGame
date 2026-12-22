import { expect, test } from "bun:test";
import { createCEEPrivateMatchFixtureDrain } from "./support/CEEPrivateMatchFixtureDrain";

test("fixture drain gates synchronously and lets every existing lease finish exactly once", async () => {
  const gate = createCEEPrivateMatchFixtureDrain();
  const first = gate.tryAcquire();
  const second = gate.tryAcquire();
  expect(first).not.toBeNull();
  expect(second).not.toBeNull();
  const drained = gate.drain();
  expect(gate.drain()).toBe(drained);
  expect(gate.isAccepting()).toBe(false);
  expect(gate.tryAcquire()).toBeNull();

  let complete = false;
  const completion = drained.then(() => {
    complete = true;
  });
  first?.();
  first?.();
  await Promise.resolve();
  expect(complete).toBe(false);
  second?.();
  await completion;
  expect(complete).toBe(true);
  expect(gate.tryAcquire()).toBeNull();
});

test("fixture drain with no admitted work is already quiescent", async () => {
  const gate = createCEEPrivateMatchFixtureDrain();
  await gate.drain();
  expect(gate.tryAcquire()).toBeNull();
});
