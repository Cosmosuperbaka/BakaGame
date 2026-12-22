import { expect, test } from "bun:test";
import { expandRoom } from "../src/application/CEERoomSnapshots";
import { readCEEPrivateMatchNativeClosure } from "../src/application/CEEPrivateMatchNativeClosure";
import { ceeTestHarness } from "./CEENativeFixtures";

test("a native nonstop winner does not close the round while another seat can still guess", async () => {
  const h = ceeTestHarness();
  try {
    const a = await h.create();
    const b = await h.join("B");
    await h.configure(a, { nonstopMode: true });
    await h.ready(b);
    await h.send(a, "cee.game.start", {});
    await h.guess(a, 1);
    const room = () => {
      const snapshot = h.service.exportSnapshots()[0];
      if (!snapshot) throw new Error("Expected a native snapshot");
      const current = expandRoom(snapshot, h.now(), 0);
      if (!current?.round) throw new Error("Expected a native round");
      return current;
    };
    const active = room();
    const { id: roomId } = active;
    const roundId = active.round!.id;
    expect(active.round!.winners).toHaveLength(1);
    expect(readCEEPrivateMatchNativeClosure(active, roomId, roundId)).toBeNull();
    await h.guess(b, 1);
    const closed = room();
    expect(readCEEPrivateMatchNativeClosure(closed, roomId, roundId)).toEqual({ roomId, roundId });
    expect(readCEEPrivateMatchNativeClosure(closed, roomId, "stale")).toBeNull();
    expect(readCEEPrivateMatchNativeClosure(closed, "another", roundId)).toBeNull();
  } finally {
    h.service.close();
  }
});
