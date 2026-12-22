import { expect, test } from "bun:test";
import { startCEEPrivateMatchBrowserFixture } from "./support/CEEPrivateMatchBrowserFixture";

test.skipIf(process.env.CEE_PRIVATE_BROWSER !== "1")(
  "browser fixture proxies the real native account-scoped HTTP route",
  async () => {
    const fixture = await startCEEPrivateMatchBrowserFixture();
    try {
      const url = `${fixture.origin}/api/cee/private-matches/${fixture.matchId}`;
      const owner = await fetch(url, { headers: { cookie: fixture.cookies.owner } });
      expect(owner.status).toBe(200);
      expect(await owner.json()).toMatchObject({ role: "owner", roomId: fixture.roomId });
      expect(
        (await fetch(`${url}/adjudication`, { headers: { cookie: fixture.cookies.owner } })).status
      ).toBe(404);
      const denied = await fetch(url, { headers: { cookie: fixture.cookies.outsider } });
      expect(denied.status).toBe(404);
      expect(await denied.json()).toEqual({ error: "not_found" });
      const page = await fetch(fixture.urls.broadcast);
      expect(page.status).toBe(200);
      expect(await page.text()).toContain("cee-private-browser-fixture");
    } finally {
      await fixture.close();
    }
  },
  15_000
);

for (const qualification of ["solo", "teams"] as const) {
  test.skipIf(process.env.CEE_PRIVATE_BROWSER !== "1")(
    `private browser qualification fixture starts three entrant groups in ${qualification} mode`,
    async () => {
      const fixture = await startCEEPrivateMatchBrowserFixture({ qualification, answers: [2, 1] });
      try {
        const base = `${fixture.origin}/api/cee/private-matches/${fixture.matchId}`;
        const green = fixture.cookies.green;
        if (!green) throw new Error("Expected qualifying entrant account");
        const entry = await (await fetch(base, { headers: { cookie: green } })).json();
        expect(entry).toMatchObject({ role: "player", seatId: "green-seat" });
        expect(entry.teamId).toBe(qualification === "teams" ? "green" : undefined);
        if (qualification === "teams") {
          const partner = fixture.cookies.partner;
          if (!partner) throw new Error("Expected teammate account");
          expect(await (await fetch(base, { headers: { cookie: partner } })).json()).toMatchObject({
            role: "player",
            seatId: "red-partner-seat",
            teamId: "red",
          });
        } else {
          expect(fixture.cookies.partner).toBeUndefined();
        }
        const owner = { cookie: fixture.cookies.owner };
        const config = await fetch(`${base}/competition-config`, { headers: owner });
        expect(config.status).toBe(200);
        expect(await config.json()).toMatchObject({
          config: { mode: qualification === "teams" ? "teamQualifier" : "individualQualifier" },
          editable: true,
          availableModes:
            qualification === "teams"
              ? ["teamQualifier", "individualQualifier"]
              : ["individualQualifier"],
        });
        expect(
          (await fetch(`${base}/competition-config`, { headers: { cookie: green } })).status
        ).toBe(404);
        expect((await fetch(`${base}/duel-rules`, { headers: owner })).status).toBe(404);
        expect(
          (
            await fetch(`${base}/duel-rules`, {
              method: "POST",
              headers: { ...owner, origin: fixture.origin, "content-type": "application/json" },
              body: JSON.stringify({
                expectedRevision: 1,
                rules: {
                  seriesPoints: 1,
                  exactPoints: 3,
                  matchPoint: 18,
                  overtime: { mode: "cs" },
                },
              }),
            })
          ).status
        ).toBe(404);
        const scoreboard = await fetch(`${base}/broadcast-readout`, {
          headers: { cookie: fixture.cookies.owner },
        });
        expect(scoreboard.status).toBe(200);
        expect((await scoreboard.json()).scores.map((row: { score: number }) => row.score)).toEqual(
          [0, 0, 0]
        );
      } finally {
        await fixture.close();
      }
    },
    15_000
  );
}

test.skipIf(process.env.CEE_PRIVATE_BROWSER !== "1")(
  "browser fixture exposes official actions only in opt-in fixed durable mode",
  async () => {
    const fixture = await startCEEPrivateMatchBrowserFixture({ durable: true });
    try {
      const base = `${fixture.origin}/api/cee/private-matches/${fixture.matchId}`;
      const owner = { cookie: fixture.cookies.owner };
      const authority = await fetch(`${base}/adjudication`, { headers: owner });
      expect(authority.status).toBe(200);
      const untouched = await authority.json();
      expect(untouched).toMatchObject({
        roundId: null,
        revision: 1,
        bpResetEpoch: 0,
        canReset: false,
        canReveal: false,
      });
      expect(
        (await fetch(`${base}/adjudication`, { headers: { cookie: fixture.cookies.red } })).status
      ).toBe(404);
      for (const action of ["bp-reset", "broadcast-release"]) {
        const result = await fetch(`${base}/${action}`, {
          method: "POST",
          headers: { ...owner, origin: fixture.origin, "content-type": "application/json" },
          body: JSON.stringify({ roundId: "none", operationId: "smoke", expectedRevision: 1 }),
        });
        expect(result.status).toBe(404);
      }
      expect(await (await fetch(`${base}/adjudication`, { headers: owner })).json()).toEqual(
        untouched
      );
    } finally {
      await fixture.close();
    }
  },
  15_000
);

test.skipIf(process.env.CEE_PRIVATE_BROWSER !== "1")(
  "durable browser qualifier swaps only the trusted fixture writer and keeps mode read-only",
  async () => {
    const fixture = await startCEEPrivateMatchBrowserFixture({
      durable: true,
      qualification: "teams",
      qualifierQuestions: 2,
      matchPoint: 7,
      answers: [3, 1],
    });
    try {
      const base = `${fixture.origin}/api/cee/private-matches/${fixture.matchId}`;
      const owner = { cookie: fixture.cookies.owner };
      const config = {
        mode: "teamQualifier",
        qualifierQuestions: 2,
        matchPoint: 7,
      };
      const before = await (await fetch(`${base}/competition-config`, { headers: owner })).json();
      expect(before).toMatchObject({ editable: false, config });
      const view = () =>
        fetch(`${base}/broadcast-readout`, { headers: owner }).then((r) => r.json());
      const first = (await view()) as { revision: number; scores: unknown[] };
      fixture.restartDurableQualifier();
      expect(
        await (await fetch(`${base}/competition-config`, { headers: owner })).json()
      ).toMatchObject({ editable: false, config });
      const second = (await view()) as { revision: number; scores: unknown[] };
      expect(second.revision).toBeGreaterThan(first.revision);
      expect(second.scores).toEqual(first.scores);
      const partner = fixture.cookies.partner;
      if (!partner) throw new Error("Expected fixed teammate");
      expect(await (await fetch(base, { headers: { cookie: partner } })).json()).toMatchObject({
        role: "player",
        seatId: "red-partner-seat",
        teamId: "red",
      });
      expect(
        (
          await fetch(`${base}/broadcast-readout`, {
            headers: { cookie: fixture.cookies.outsider },
          })
        ).status
      ).toBe(404);
      expect(
        (
          await fetch(`${base}/competition-config`, {
            headers: { ...owner, origin: fixture.origin, "content-type": "application/json" },
            method: "POST",
            body: JSON.stringify({
              config: { ...config, matchPoint: 99 },
              expectedRevision: before.revision,
            }),
          })
        ).status
      ).toBe(404);
    } finally {
      await fixture.close();
    }
  },
  15_000
);
