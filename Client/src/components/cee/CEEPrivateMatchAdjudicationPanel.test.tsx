import { fireEvent, render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CEEPrivateMatchAdjudicationPanel } from "./CEEPrivateMatchAdjudicationPanel";
import { useCEEPrivateMatchAdjudication } from "@/hooks/UseCEEPrivateMatchAdjudication";

vi.mock("@/hooks/UseCEEPrivateMatchAdjudication", () => ({
  useCEEPrivateMatchAdjudication: vi.fn(),
}));

const hook = vi.mocked(useCEEPrivateMatchAdjudication);
const cursor = {
  roundId: "round-a",
  revision: 14,
  bpResetEpoch: 2,
  canReset: true,
  canReveal: true,
};
const props = {
  matchId: "protected",
  roundId: "round-a",
  roundNumber: 2,
  settled: true,
  opening: false,
  legacyPublish: <p>legacy-release</p>,
  onBlocked: vi.fn(),
};

function state(override: Partial<ReturnType<typeof useCEEPrivateMatchAdjudication>> = {}) {
  return {
    status: "ready",
    cursor,
    pending: null,
    busy: false,
    outcome: "idle",
    submit: vi.fn().mockResolvedValue(undefined),
    retry: vi.fn().mockResolvedValue(undefined),
    refresh: vi.fn().mockResolvedValue(undefined),
    ...override,
  } satisfies ReturnType<typeof useCEEPrivateMatchAdjudication>;
}

test("only a settled, matching native round can use the official cursor", () => {
  const next = state();
  hook.mockReturnValue(next);
  const { rerender } = render(<CEEPrivateMatchAdjudicationPanel {...props} roundId="round-b" />);
  const reset = screen.getByRole("button", { name: "重置作品 BP" });
  const publish = screen.getByRole("button", { name: "发布本题答案" });
  expect(reset).toBeDisabled();
  expect(publish).toBeDisabled();
  expect(screen.queryByText("legacy-release")).toBeNull();

  rerender(<CEEPrivateMatchAdjudicationPanel {...props} settled={false} />);
  expect(reset).toBeDisabled();
  rerender(<CEEPrivateMatchAdjudicationPanel {...props} />);
  expect(reset).toBeEnabled();
  expect(publish).toBeEnabled();
  fireEvent.click(reset);
  expect(next.submit).toHaveBeenCalledWith("bp-reset");
});

test("unknown durable outcomes block new actions and only offer the original operation check", () => {
  const next = state({
    outcome: "unknown",
    pending: {
      kind: "answer-publish",
      operationId: "original-op",
      roundId: "round-a",
      expectedRevision: 14,
    },
  });
  hook.mockReturnValue(next);
  render(<CEEPrivateMatchAdjudicationPanel {...props} />);
  expect(screen.getByText(/操作结果尚未确认/u)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "重置作品 BP" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "发布本题答案" })).toBeDisabled();
  expect(props.onBlocked).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole("button", { name: "核对并重试原操作" }));
  expect(next.retry).toHaveBeenCalledOnce();
  expect(next.submit).not.toHaveBeenCalled();
  expect(screen.queryByText("legacy-release")).toBeNull();
});

test("only explicit unsupported result retains legacy release, not unavailable state", () => {
  hook.mockReturnValue(state({ status: "unsupported", cursor: null }));
  const { rerender } = render(<CEEPrivateMatchAdjudicationPanel {...props} />);
  expect(screen.getByText("legacy-release")).toBeInTheDocument();
  hook.mockReturnValue(state({ status: "unavailable", cursor: null }));
  rerender(<CEEPrivateMatchAdjudicationPanel {...props} />);
  expect(screen.queryByText("legacy-release")).toBeNull();
  expect(screen.getByRole("button", { name: "发布本题答案" })).toBeDisabled();
});

test("confirmed receipt notices are scoped to the original settled round", () => {
  const success = state({ outcome: "success", outcomeKind: "bp-reset", outcomeRoundId: "round-a" });
  hook.mockReturnValue(success);
  const { rerender } = render(<CEEPrivateMatchAdjudicationPanel {...props} />);
  expect(screen.getByText("作品 BP 已重置。")).toBeInTheDocument();
  hook.mockReturnValue({ ...success, cursor: { ...cursor, roundId: "round-b", revision: 16 } });
  rerender(<CEEPrivateMatchAdjudicationPanel {...props} roundId="round-b" roundNumber={3} />);
  expect(screen.queryByText("作品 BP 已重置。")).toBeNull();
});
