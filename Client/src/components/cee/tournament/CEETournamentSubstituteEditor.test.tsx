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
    expect(screen.getByRole("radio", { name: "作废退款" })).toBeChecked();
    expect(screen.getByText(/涉及「原甲」的单场个人预测整项作废/)).toBeInTheDocument();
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

  it("切换到填 QQ 号可指派未报名站内账号，并明确保留本席预测", async () => {
    renderEditor({ reduced: "always" });
    await userEvent.click(screen.getByRole("button", { name: "指定替补" }));
    await userEvent.click(screen.getByRole("radio", { name: "保留预测" }));
    await userEvent.click(screen.getByRole("radio", { name: "填 QQ 号" }));
    expect(screen.getByText(/押「原甲」的注由新替补承接/)).toBeInTheDocument();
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
          keepPredictions: true,
        },
        undefined
      )
    );
  });

  it("改派按当前替补说明，改为撤销时重新选择，确认前不发命令", async () => {
    renderEditor({ replacement: { memberId: "m2", label: "候补乙" } });
    await userEvent.click(screen.getByRole("button", { name: "改派" }));
    await userEvent.click(screen.getByRole("radio", { name: "保留预测" }));
    expect(screen.getByText(/押「候补乙」的注由新替补承接/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole("radio", { name: "作废退款" })).toBeChecked();
    await userEvent.click(screen.getByRole("radio", { name: "保留预测" }));
    expect(screen.getByText(/押「候补乙」的注由「原甲」承接/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "确认撤销" }));
    await waitFor(() =>
      expect(send).toHaveBeenCalledWith(
        "cee.tournament.substitute",
        {
          tournamentId: "T1",
          matchId: "M1",
          originalId: "m1",
          replacement: null,
          keepPredictions: true,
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
    await userEvent.click(side.getByRole("button", { name: "确认撤销" }));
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

  it("展开态同步 aria-expanded，填写 QQ 模式展示临时指派说明，减弱动效下可正常筛选与撤销", async () => {
    const manyMembers: CEETournamentMemberView[] = Array.from({ length: 8 }, (_, index) => ({
      id: `cand-${index}`,
      label: index === 0 ? "特邀小岚" : `候补${index}`,
      awaiting: null,
      player: "approved",
      staff: [],
      teamId: null,
      teamWish: null,
      seated: false,
      creator: false,
    }));
    render(
      <MotionConfig reducedMotion="always">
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
                      replacement: null,
                      online: true,
                    },
                  ],
                },
              ]}
              members={manyMembers}
              teams={[]}
              locked={false}
              onBack={vi.fn()}
            />
          </DialogContent>
        </Dialog>
      </MotionConfig>
    );
    const trigger = screen.getByRole("button", { name: "指定替补" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("已到场")).toBeInTheDocument();

    const search = screen.getByRole("textbox", { name: "搜索名单" });
    await userEvent.type(search, "不存在");
    expect(await screen.findByText("没有匹配的成员。")).toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.type(search, "小岚");
    expect(await screen.findByRole("button", { name: "特邀小岚" })).toBeInTheDocument();

    await userEvent.click(screen.getByRole("radio", { name: "填 QQ 号" }));
    expect(await screen.findByText(/临时指派不会替他报名或授予工作人员身份/)).toBeInTheDocument();
  });
});
