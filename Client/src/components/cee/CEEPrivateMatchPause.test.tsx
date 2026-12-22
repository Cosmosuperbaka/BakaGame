import { fireEvent, render, screen, within } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { decodePrivateMatchPause } from "@/lib/CEEPrivateMatchPauseView";
import { CEEPrivateMatchPause } from "./CEEPrivateMatchPause";

test("reveals only approved aliases and offers continue only after everyone is synchronized", () => {
  const resume = vi.fn();
  const pause = decodePrivateMatchPause({
    state: "paused",
    serverNow: 500,
    missingCount: 1,
    canResume: true,
    missingLabels: ["公开队名"],
    missingSeatIds: ["private-seat"],
  });
  expect(pause?.canResume).toBe(false);
  const { rerender } = render(<CEEPrivateMatchPause pause={pause!} resume={resume} />);
  const notice = screen.getByRole("status", { name: "比赛暂停" });
  expect(within(notice).getByText("等待：公开队名")).toBeInTheDocument();
  expect(within(notice).queryByText(/private-seat/u)).toBeNull();
  expect(within(notice).queryByRole("button", { name: "继续比赛" })).toBeNull();

  rerender(
    <CEEPrivateMatchPause
      pause={{ state: "paused", serverNow: 510, missingCount: 0, canResume: true }}
      resume={resume}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "继续比赛" }));
  expect(resume).toHaveBeenCalledOnce();
  rerender(
    <CEEPrivateMatchPause
      pause={{
        state: "resuming",
        serverNow: 520,
        resumeAt: 3520,
        remainingMs: 8_000,
        missingCount: 0,
        canResume: false,
      }}
      resume={resume}
    />
  );
  expect(screen.getByText("3 秒后继续")).toBeInTheDocument();
  expect(screen.getByText("本题剩余 8 秒（已冻结）")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "继续比赛" })).toBeNull();
});
