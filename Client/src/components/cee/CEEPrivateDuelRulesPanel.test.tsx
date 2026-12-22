import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CEEPrivateDuelRulesPanel } from "./CEEPrivateDuelRulesPanel";
import { CEEPrivateDuelScoreboard } from "./CEEPrivateDuelScoreboard";

const fixture = {
  editable: true,
  revision: 5,
  rules: {
    seriesPoints: 1,
    exactPoints: 3,
    matchPoint: 30,
    resetBPOnOvertime: true,
    overtime: { mode: "race" as const, target: 4 },
  },
};

afterEach(() => vi.unstubAllGlobals());

test("only accepts authoritative rule save and retains draft after a revision conflict", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () => Response.json(fixture))
    .mockImplementationOnce(async () => Response.json({ error: "stale_revision" }, { status: 409 }))
    .mockImplementationOnce(async () => Response.json({ ...fixture, revision: 6 }))
    .mockImplementationOnce(async () =>
      Response.json({
        ...fixture,
        revision: 7,
        rules: { ...fixture.rules, matchPoint: 4 },
      })
    );
  vi.stubGlobal("fetch", fetch);
  const onBlocked = vi.fn();
  render(<CEEPrivateDuelRulesPanel matchId="fixed" locked={false} onBlocked={onBlocked} />);
  const threshold = await screen.findByRole("spinbutton", { name: "赛点门槛" });
  expect(threshold).toHaveValue(30);
  fireEvent.change(threshold, { target: { value: "4" } });
  expect(onBlocked).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole("button", { name: "保存比赛规则" }));
  expect(await screen.findByText(/你的草稿仍在/u)).toBeInTheDocument();
  expect(threshold).toHaveValue(4);
  expect(fetch.mock.calls[1][1]).toMatchObject({
    method: "POST",
    body: JSON.stringify({ expectedRevision: 5, rules: { ...fixture.rules, matchPoint: 4 } }),
    credentials: "same-origin",
  });
  fireEvent.click(screen.getByRole("button", { name: "重新读取并保留草稿" }));
  await waitFor(() => expect(screen.getByRole("button", { name: "保存比赛规则" })).toBeEnabled());
  expect(threshold).toHaveValue(4);
  fireEvent.click(screen.getByRole("button", { name: "保存比赛规则" }));
  expect(await screen.findByText("比赛规则已保存。")).toBeInTheDocument();
  expect(fetch.mock.calls[3][1]).toMatchObject({
    body: JSON.stringify({ expectedRevision: 6, rules: { ...fixture.rules, matchPoint: 4 } }),
  });
  expect(onBlocked).toHaveBeenLastCalledWith(false);
});

test("locked server rule document renders read-only fields without a save control", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => Response.json({ ...fixture, editable: false }))
  );
  render(<CEEPrivateDuelRulesPanel matchId="fixed" locked onBlocked={() => undefined} />);
  expect(await screen.findByText("比赛规则已锁定。")).toBeInTheDocument();
  expect(screen.getByRole("spinbutton", { name: "赛点门槛" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "保存比赛规则" })).toBeNull();
});

test("CS overtime stays in authoritative main score; exact race displays separate hits", () => {
  const duel = {
    phase: "overtime" as const,
    scores: [36, 34] as const,
    overtimeTotal: [6, 4] as const,
    overtimeMode: "cs" as const,
    overtimeBlock: 2,
    ownSide: 1 as const,
    winner: null,
  };
  const { rerender } = render(<CEEPrivateDuelScoreboard duel={duel} />);
  const panel = screen.getByRole("region", { name: "比赛比分" });
  expect(within(panel).getByText("36")).toBeInTheDocument();
  expect(within(panel).getByText("34")).toBeInTheDocument();
  expect(within(panel).getByText("B 队（你的队伍）")).toBeInTheDocument();
  expect(within(panel).getByText("加时第 2 轮")).toBeInTheDocument();
  expect(within(panel).queryByText(/加时命中/u)).toBeNull();

  rerender(
    <CEEPrivateDuelScoreboard
      duel={{
        ...duel,
        phase: "finished",
        winner: 0,
        scores: [30, 30],
        overtimeMode: "race",
        overtimeTotal: [4, 1],
      }}
    />
  );
  expect(within(panel).getAllByText("30")).toHaveLength(2);
  expect(within(panel).getByText("加时命中：4 : 1")).toBeInTheDocument();
  expect(within(panel).getByText("A 队获胜")).toBeInTheDocument();
});

test.each(["race", "cs"] as const)(
  "defaults legacy %s to checked and freezes the committed false value",
  async (mode) => {
    const legacyRules = {
      seriesPoints: 1,
      exactPoints: 3,
      matchPoint: 30,
      overtime: mode === "race" ? { mode, target: 4 } : { mode },
    };
    const savedRules = { ...legacyRules, resetBPOnOvertime: false };
    const fetch = vi
      .fn()
      .mockImplementationOnce(async () => Response.json({ ...fixture, rules: legacyRules }))
      .mockImplementationOnce(async () =>
        Response.json({ ...fixture, revision: 6, rules: savedRules })
      )
      .mockImplementationOnce(async () =>
        Response.json({ ...fixture, revision: 6, rules: savedRules, editable: false })
      );
    vi.stubGlobal("fetch", fetch);
    const props = { matchId: "fixed", onBlocked: vi.fn() };
    const { rerender } = render(<CEEPrivateDuelRulesPanel {...props} locked={false} />);
    const toggle = await screen.findByRole("switch", { name: "进入加时时清空作品 BP" });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(props.onBlocked).toHaveBeenLastCalledWith(true);
    fireEvent.click(screen.getByRole("button", { name: "保存比赛规则" }));
    expect(await screen.findByText("比赛规则已保存。")).toBeInTheDocument();
    const posted = JSON.parse(fetch.mock.calls[1][1].body);
    expect(posted.expectedRevision).toBe(5);
    expect(posted.rules).toEqual(savedRules);
    expect(props.onBlocked).toHaveBeenLastCalledWith(false);
    rerender(<CEEPrivateDuelRulesPanel {...props} locked />);
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(toggle).toBeDisabled();
    expect(toggle).not.toBeChecked();
    expect(screen.queryByRole("button", { name: "保存比赛规则" })).toBeNull();
  }
);

test("does not confirm saving false if an older server response drops the field", async () => {
  const { resetBPOnOvertime, ...legacyRules } = fixture.rules;
  expect(resetBPOnOvertime).toBe(true);
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockImplementationOnce(async () => Response.json(fixture))
      .mockImplementationOnce(async () =>
        Response.json({ ...fixture, revision: 6, rules: legacyRules })
      )
  );
  render(<CEEPrivateDuelRulesPanel matchId="fixed" locked={false} onBlocked={() => undefined} />);
  const toggle = await screen.findByRole("switch", { name: "进入加时时清空作品 BP" });
  fireEvent.click(toggle);
  fireEvent.click(screen.getByRole("button", { name: "保存比赛规则" }));
  expect(await screen.findByText(/你的草稿仍在/u)).toBeInTheDocument();
  expect(toggle).not.toBeChecked();
  expect(screen.queryByText("比赛规则已保存。")).toBeNull();
});

test("unknown save GET confirms exact committed rules without resending", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(fixture))
    .mockResolvedValueOnce(Response.json({ error: "outcome_unknown" }, { status: 503 }))
    .mockResolvedValueOnce(
      Response.json({
        ...fixture,
        revision: 6,
        rules: { ...fixture.rules, matchPoint: 42 },
      })
    );
  vi.stubGlobal("fetch", fetch);
  render(<CEEPrivateDuelRulesPanel matchId="fixed" locked={false} onBlocked={() => undefined} />);
  const threshold = await screen.findByRole("spinbutton", { name: "赛点门槛" });
  fireEvent.change(threshold, { target: { value: "42" } });
  fireEvent.click(screen.getByRole("button", { name: "保存比赛规则" }));
  expect(await screen.findByText("已向服务器核对，双队规则确已保存。")).toBeInTheDocument();
  expect(fetch.mock.calls.filter(([, request]) => request?.method === "POST")).toHaveLength(1);
  expect(threshold).toHaveValue(42);
});

test("same BP flag with different official points cannot confirm save and draft remains", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json(fixture))
    .mockResolvedValueOnce(
      Response.json({
        ...fixture,
        revision: 6,
        rules: { ...fixture.rules, matchPoint: 99 },
      })
    )
    .mockResolvedValueOnce(
      Response.json({
        ...fixture,
        revision: 6,
        rules: { ...fixture.rules, matchPoint: 99 },
      })
    );
  vi.stubGlobal("fetch", fetch);
  render(<CEEPrivateDuelRulesPanel matchId="fixed" locked={false} onBlocked={() => undefined} />);
  const threshold = await screen.findByRole("spinbutton", { name: "赛点门槛" });
  fireEvent.change(threshold, { target: { value: "42" } });
  fireEvent.click(screen.getByRole("button", { name: "保存比赛规则" }));
  expect(await screen.findByText(/未能确认本次保存/u)).toBeInTheDocument();
  expect(threshold).toHaveValue(42);
  expect(screen.queryByText("比赛规则已保存。")).toBeNull();
});
