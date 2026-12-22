import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CEEPrivateCompetitionModePanel } from "./CEEPrivateCompetitionModePanel";

const config = {
  config: { mode: "individualQualifier", qualifierQuestions: 5, matchPoint: 9 },
  availableModes: ["individualQualifier"],
  editable: true,
  revision: 2,
};

afterEach(() => vi.unstubAllGlobals());

test("publishes a single revision-pinned config, retains drafts on rejection, and explains unavailable modes", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () => Response.json(config))
    .mockImplementationOnce(async () => Response.json({ error: "not_found" }, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  const onBlocked = vi.fn();
  render(
    <CEEPrivateCompetitionModePanel
      matchId="fixed"
      locked={false}
      starting={false}
      onBlocked={onBlocked}
    />
  );
  const questions = await screen.findByRole("spinbutton", { name: "预选赛题数" });
  expect(screen.getByText("多队晋级赛：须至少三队，所有选手都需分队。")).toBeInTheDocument();
  fireEvent.change(questions, { target: { value: "7" } });
  expect(onBlocked).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole("button", { name: "保存比赛模式" }));
  expect(await screen.findByText(/你的草稿仍在/u)).toBeInTheDocument();
  expect(questions).toHaveValue(7);
  expect(questions).toBeDisabled();
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    "/api/cee/private-matches/fixed/competition-config",
    expect.objectContaining({
      method: "POST",
      body: JSON.stringify({
        config: { mode: "individualQualifier", qualifierQuestions: 7, matchPoint: 9 },
        expectedRevision: 2,
      }),
      credentials: "same-origin",
    })
  );
});

test("already-running qualifier loads official settings in a locked form", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(async () => Response.json({ ...config, editable: false }))
  );
  render(
    <CEEPrivateCompetitionModePanel
      matchId="fixed"
      locked
      starting={false}
      onBlocked={() => undefined}
    />
  );
  expect(await screen.findByText("比赛模式已锁定。")).toBeInTheDocument();
  const questions = screen.getByRole("spinbutton", { name: "预选赛题数" });
  expect(questions).toHaveValue(5);
  expect(questions).toBeDisabled();
  expect(screen.queryByRole("button", { name: "保存比赛模式" })).toBeNull();
});

test("explicit durable qualifier provides fixed read-only rules before and after opening", async () => {
  const fetch = vi
    .fn()
    .mockImplementation(async () =>
      Response.json({ ...config, editable: false, fixedForRecovery: true })
    );
  vi.stubGlobal("fetch", fetch);
  const props = { matchId: "fixed", starting: false, onBlocked: vi.fn() };
  const { rerender } = render(<CEEPrivateCompetitionModePanel {...props} locked={false} />);
  expect(await screen.findByText("固定赛制")).toBeInTheDocument();
  expect(screen.getByText("5 题")).toBeInTheDocument();
  expect(screen.getByText("9 分")).toBeInTheDocument();
  expect(screen.getByText("恢复比赛时沿用建赛时的赛制和名单。此处仅供查看。")).toBeInTheDocument();
  expect(screen.queryByRole("combobox", { name: "比赛模式" })).toBeNull();
  expect(screen.queryByRole("button", { name: "保存比赛模式" })).toBeNull();
  rerender(<CEEPrivateCompetitionModePanel {...props} locked />);
  expect(screen.getByText("固定赛制")).toBeInTheDocument();
  expect(fetch.mock.calls.every(([, options]) => !options.method || options.method === "GET")).toBe(
    true
  );
});
