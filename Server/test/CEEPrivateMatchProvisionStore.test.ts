import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCEEPrivateMatchProvisionStore,
  type CEEPrivateMatchApplication,
  type CEEPrivateMatchProvisionRecord,
} from "../src/infrastructure/CEEPrivateMatchProvisionStore";

const seed: CEEPrivateMatchProvisionRecord = {
  matchId: "synthetic-match",
  roomId: "synthetic-room",
  ownerUserId: "host",
  title: "Fixture match",
  timeZone: "Asia/Shanghai",
  startAt: Date.UTC(2027, 0, 1, 10),
  endAt: Date.UTC(2027, 0, 1, 12),
  mode: "duel",
  teamCount: 2,
  seatLimit: 2,
  revision: 0,
  sealed: false,
  applications: [],
};
const al: CEEPrivateMatchApplication = {
  applicationId: "app-a",
  userId: "a",
  label: "A",
  status: "pending",
};
const bl: CEEPrivateMatchApplication = {
  applicationId: "app-b",
  userId: "b",
  label: "B",
  status: "pending",
};
const approved = { ...al, status: "approved", seatId: "seat-a", teamId: "team-1" } as const;

test("private provision survives reopen and competing approvals cannot overwrite or steal seats", () => {
  const directory = mkdtempSync(join(tmpdir(), "cee-private-provision-"));
  const path = join(directory, "provision.db");
  const a = createCEEPrivateMatchProvisionStore(path);
  const b = createCEEPrivateMatchProvisionStore(path);
  try {
    expect(a.create(seed)).toBe(true);
    expect(b.create(seed)).toBe(false);
    const pending = { ...seed, revision: 1, applications: [al, bl] };
    expect(a.compareReplace(seed.matchId, 0, pending)).toBe(true);
    expect(b.read(seed.matchId)).toEqual(pending);
    const first = { ...seed, revision: 2, applications: [approved, bl] };
    expect(a.compareReplace(seed.matchId, 1, first)).toBe(true);
    expect(
      b.compareReplace(seed.matchId, 1, {
        ...first,
        applications: [al, { ...approved, ...bl, status: "approved" }],
      })
    ).toBe(false);
    expect(
      b.compareReplace(seed.matchId, 2, {
        ...first,
        revision: 3,
        applications: [approved, { ...approved, ...bl, status: "approved" }],
      })
    ).toBe(false);
    expect(
      b.compareReplace(seed.matchId, 2, {
        ...first,
        revision: 3,
        applications: [{ ...approved, teamId: "team-2" }, bl],
      })
    ).toBe(false);
    expect(b.compareReplace(seed.matchId, 2, { ...first, revision: 3, ownerUserId: "b" })).toBe(
      false
    );
    const sealed = { ...first, revision: 3, sealed: true };
    expect(b.compareReplace(seed.matchId, 2, sealed)).toBe(true);
    expect(a.compareReplace(seed.matchId, 3, { ...sealed, revision: 4, sealed: false })).toBe(
      false
    );
    a.close();
    b.close();
    const result = createCEEPrivateMatchProvisionStore(path);
    try {
      expect(result.read(seed.matchId)).toEqual(sealed);
      expect(result.read("other-match")).toBeNull();
    } finally {
      result.close();
    }
  } finally {
    a.close();
    b.close();
    rmSync(directory, { recursive: true });
  }
});

test("invalid absolute date and time zone or application metadata do not enter the store", () => {
  const directory = mkdtempSync(join(tmpdir(), "cee-private-provision-"));
  const store = createCEEPrivateMatchProvisionStore(join(directory, "provision.db"));
  try {
    expect(store.create({ ...seed, timeZone: "fiction/not-a-zone" })).toBe(false);
    expect(store.create({ ...seed, startAt: seed.endAt })).toBe(false);
    expect(store.create(seed)).toBe(true);
    const next = { ...seed, revision: 1 };
    expect(
      store.compareReplace(seed.matchId, 0, {
        ...next,
        applications: [{ ...al, seatId: "seat-a" }],
      })
    ).toBe(false);
    expect(store.compareReplace(seed.matchId, 0, { ...next, applications: [approved] })).toBe(
      false
    );
    expect(
      store.compareReplace(seed.matchId, 0, {
        ...next,
        applications: [{ ...al, token: "fixture-extra" } as CEEPrivateMatchApplication],
      })
    ).toBe(false);
    expect(
      store.compareReplace(seed.matchId, 0, {
        ...next,
        applications: [al, { ...bl, userId: al.userId }],
      })
    ).toBe(false);
    expect(store.read(seed.matchId)).toEqual(seed);
  } finally {
    store.close();
    rmSync(directory, { recursive: true });
  }
});
test("staff roles are exclusive, one approved capture and append-only revocation survive reopen", () => {
  const directory = mkdtempSync(join(tmpdir(), "cee-private-roles-"));
  const path = join(directory, "provision.db");
  const a = createCEEPrivateMatchProvisionStore(path);
  const b = createCEEPrivateMatchProvisionStore(path);
  const ref = { ...al, requestedRole: "referee" } as const;
  const ref2 = { ...ref, applicationId: "other-referee", userId: "second-referee" };
  const capture = { ...bl, requestedRole: "capture" } as const;
  const nextCapture = { ...capture, applicationId: "other-capture", userId: "replacement" };
  try {
    expect(a.create(seed)).toBe(true);
    expect(
      a.compareReplace(seed.matchId, 0, {
        ...seed,
        revision: 1,
        applications: [ref, { ...capture, userId: ref.userId }],
      })
    ).toBe(false);
    const pending = { ...seed, revision: 1, applications: [ref, ref2, capture, nextCapture] };
    expect(a.compareReplace(seed.matchId, 0, pending)).toBe(true);
    const [assignedRef, assignedRef2, assignedCapture] = [ref, ref2, capture].map((entry) => ({
      ...entry,
      status: "approved" as const,
    }));
    if (!assignedRef || !assignedRef2 || !assignedCapture) throw new Error("Missing fixture");
    expect(
      a.compareReplace(seed.matchId, 1, {
        ...pending,
        revision: 2,
        applications: [{ ...assignedRef, seatId: "not-a-player" }, ref2, capture, nextCapture],
      })
    ).toBe(false);
    expect(
      a.compareReplace(seed.matchId, 1, {
        ...pending,
        revision: 2,
        applications: [
          assignedRef,
          assignedRef2,
          assignedCapture,
          { ...nextCapture, status: "approved" },
        ],
      })
    ).toBe(false);
    const assigned = {
      ...pending,
      revision: 2,
      applications: [assignedRef, assignedRef2, assignedCapture, nextCapture],
    };
    expect(a.compareReplace(seed.matchId, 1, assigned)).toBe(true);
    const migrated = {
      ...assigned,
      revision: 3,
      applications: [
        assignedRef,
        assignedRef2,
        { ...assignedCapture, status: "revoked" as const },
        { ...nextCapture, status: "approved" as const },
      ],
    };
    expect(b.compareReplace(seed.matchId, 1, migrated)).toBe(false);
    expect(b.compareReplace(seed.matchId, 2, migrated)).toBe(true);
    const sealed = { ...migrated, revision: 4, sealed: true };
    expect(a.compareReplace(seed.matchId, 3, sealed)).toBe(true);
    const reopened = createCEEPrivateMatchProvisionStore(path);
    try {
      expect(reopened.read(seed.matchId)).toEqual(sealed);
      expect(
        reopened.compareReplace(seed.matchId, 4, { ...sealed, revision: 5, applications: [] })
      ).toBe(false);
    } finally {
      reopened.close();
    }
  } finally {
    a.close();
    b.close();
    rmSync(directory, { recursive: true });
  }
});
