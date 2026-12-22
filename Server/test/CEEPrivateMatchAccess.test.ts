import { CEEPrivateMatchRoom } from "../src/application/CEEPrivateMatchRoom";
import { describe, expect, test } from "bun:test";
import {
  CEEPrivateMatchAccess,
  type CEEPrivateMatchAction,
} from "../src/application/CEEPrivateMatchAccess";
import { createCEEMatchRoster } from "../src/domain/CEEMatchRoster";
import { createAccountTestApp } from "./AccountFixtures";

const matchId = "match-a";
const rosterFor = (player = "player") =>
  createCEEMatchRoster({
    matchId,
    ownerUserId: "owner",
    refereeUserIds: ["referee"],
    entrants: [{ userId: player, seatId: "seat-a", teamId: "red" }],
  });

describe("private tournament entry", () => {
  test("native account login, new session and connection keep the original seat", async () => {
    let clock = Date.now();
    const { service, signIn } = createAccountTestApp({ now: () => clock });
    const connect = async (qq: string, name: string) => {
      const { cookie, response } = await signIn(qq, name);
      expect(response.status).toBe(200);
      return new Headers({ cookie });
    };
    const first = await connect("100000001", "PlayerOne");
    const userId = await service.currentUserId(first);
    if (!userId) throw new Error("fixture login did not create an account");
    const roster = rosterFor(userId);
    const access = new CEEPrivateMatchAccess(service, () => roster);
    const seat = (session: Headers) =>
      access.withAccess(session, matchId, "play", (grant) => grant);
    const grant = { ok: true, value: { role: "player", seatId: "seat-a", teamId: "red" } } as const;
    expect(await seat(first)).toEqual(grant);
    clock += 61_000; // A fresh sign-in after the normal OTP cooldown.
    expect(await seat(await connect("100000001", "AnotherName"))).toEqual(grant);
    expect(await seat(await connect("100000002", "PlayerTwo"))).toEqual({ ok: false });
  });

  test("only match-scoped participants can read, play, officiate or manage", async () => {
    const roster = rosterFor();
    const actions: CEEPrivateMatchAction[] = ["view", "play", "officiate", "manage"];
    const matrix: Record<string, boolean[]> = {
      owner: [true, false, true, true],
      referee: [true, false, true, false],
      player: [true, true, false, false],
      spectator: [false, false, false, false],
    };
    for (const [userId, expected] of Object.entries(matrix)) {
      const access = new CEEPrivateMatchAccess({ currentUserId: async () => userId }, () => roster);
      for (const [i, action] of actions.entries()) {
        let reads = 0;
        const result = await access.withAccess(new Headers(), matchId, action, () => ++reads);
        expect(result).toEqual(expected[i] ? { ok: true, value: 1 } : { ok: false });
        expect(reads).toBe(Number(expected[i]));
      }
    }
  });

  test("denial never opens a room; an anonymous request does not read its roster", async () => {
    let reads = 0;
    let user: string | null = null;
    let roster = rosterFor();
    const headers = new Headers();
    const access = new CEEPrivateMatchAccess({ currentUserId: async () => user }, () => {
      reads++;
      return roster;
    });
    const open = () => {
      throw new Error("private room opened");
    };
    expect(await access.withAccess(headers, matchId, "view", open)).toEqual({ ok: false });
    expect(reads).toBe(0);
    user = "player";
    expect((await access.withAccess(headers, matchId, "play", () => true)).ok).toBe(true);
    expect(await access.withAccess(headers, "another-match", "view", open)).toEqual({ ok: false });
    roster = rosterFor("replacement");
    expect(await access.withAccess(headers, matchId, "view", open)).toEqual({ ok: false });
  });
});

test("fixed room entry projects only the player's seat; nonparticipants never load its schedule", async () => {
  let current = "spectator";
  const roster = rosterFor();
  const access = new CEEPrivateMatchAccess({ currentUserId: async () => current }, () => roster);
  let reads = 0;
  const room = new CEEPrivateMatchRoom(access, () => {
    reads++;
    return { matchId, roomId: "room-42", phase: "open", hiddenQuestion: "fixture" };
  });
  expect(await room.enter(new Headers(), matchId)).toBeNull();
  expect(reads).toBe(0);
  current = "player";
  expect(await room.enter(new Headers(), matchId)).toEqual({
    matchId,
    roomId: "room-42",
    phase: "open",
    role: "player",
    seatId: "seat-a",
    teamId: "red",
  });
  expect(reads).toBe(1);
});
