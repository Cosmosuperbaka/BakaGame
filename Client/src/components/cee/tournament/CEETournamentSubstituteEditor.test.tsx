import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MotionConfig } from "framer-motion";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentMemberView } from "@bakagame/shared";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { CEETournamentSubstituteEditor } from "./CEETournamentSubstituteEditor";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

const MEMBERS: CEETournamentMemberView[] = [
  {
    id: "m1",
    label: "原甲",
    awaiting: null,
    player: "approved",
    staff: [],
    teamId: null,
    teamWish: null,
    seated: false,
    creator: false,
  },
  {
    id: "m2",
    label: "候补乙",
    awaiting: null,
    player: "approved",
    staff: [],
    teamId: null,
    teamWish: null,
    seated: false,
    creator: false,
  },
];

beforeEach(() => {
  send.mockReset();
  send.mockResolvedValue({});
});

function renderEditor({
  replacement = null,
  locked = false,
  reduced = "user",
}: {
  replacement?: { memberId: string; label: string } | null;
  locked?: boolean;
  reduced?: "always" | "never" | "user";
} = {}) {
  return render(
    <MotionConfig reducedMotion={reduced}>
      <Dialog open>
        <DialogContent framed>
          <CEETournamentSubstituteEditor
            tournamentId="T1"
            matchId="M1"
            title="决赛"
            sides={[
              {
                entrantId: "m1",
                entrantName: "原甲",
                seats: [
                  {
                    originalId: "m1",
                    originalLabel: "原甲",
                    entrantId: "m1",
                    replacement,
                    online: false,
                  },
                ],
              },
            ]}
            members={MEMBERS}
            teams={[]}
            locked={locked}
            onBack={vi.fn()}
          />
        </DialogContent>
      </Dialog>
    </MotionConfig>
  );
}

describe("CEETournamentSubstituteEditor", () => {
  it("从名单指定替补并发送 cee.tournament.substitute", async () => {
    renderEditor();
    await userEvent.click(screen.getByRole("button", { name: "指定替补" }));
    await userEvent.click(screen.getByRole("button", { name: "候补乙" }));
    await userEvent.click(screen.getByRole("button", { name: "确认指定" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.tournament.substitute",
        {
          tournamentId: "T1",
          matchId: "M1",
          originalId: "m1",
          replacement: { memberId: "m2" },
        },
        undefined
      )
    );
  });

  it("切换到填 QQ 号可指派未报名站内账号", async () => {
    renderEditor({ reduced: "always" });
    await userEvent.click(screen.getByRole("button", { name: "指定替补" }));
    await userEvent.click(screen.getByRole("radio", { name: "填 QQ 号" }));
    await userEvent.type(screen.getByRole("textbox", { name: "QQ 号" }), "88990011");
    await userEvent.type(screen.getByRole("textbox", { name: "本场显示名（可选）" }), "外援小岚");
    await userEvent.click(screen.getByRole("button", { name: "确认指定" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.tournament.substitute",
        {
          tournamentId: "T1",
          matchId: "M1",
          originalId: "m1",
          replacement: { qqNumber: "88990011", label: "外援小岚" },
        },
        undefined
      )
    );
  });

  it("已指定替补时可撤销，锁定后禁用全部修改按钮", async () => {
    const { rerender } = renderEditor({ replacement: { memberId: "m2", label: "候补乙" } });
    const side = within(screen.getByRole("region", { name: "原甲" }));
    expect(side.getByText("代 原甲")).toBeInTheDocument();
    await userEvent.click(side.getByRole("button", { name: "撤销" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.tournament.substitute",
        {
          tournamentId: "T1",
          matchId: "M1",
          originalId: "m1",
          replacement: null,
        },
        undefined
      )
    );

    rerender(
      <Dialog open>
        <DialogContent framed>
          <CEETournamentSubstituteEditor
            tournamentId="T1"
            matchId="M1"
            title="决赛"
            sides={[
              {
                entrantId: "m1",
                entrantName: "原甲",
                seats: [
                  {
                    originalId: "m1",
                    originalLabel: "原甲",
                    entrantId: "m1",
                    replacement: { memberId: "m2", label: "候补乙" },
                  },
                ],
              },
            ]}
            members={MEMBERS}
            teams={[]}
            locked
            onBack={vi.fn()}
          />
        </DialogContent>
      </Dialog>
    );
    expect(screen.getByText(/第一题已开出或本场已结束，替补已锁定/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "改派" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "撤销" })).toBeDisabled();
  });
});
