import { admin, renderPanel } from "@/test/AdminKit";
import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { GameRecordDetail } from "@bakagame/shared";
import { ADMIN_GAME_RECORDS, LONGEST_NAME } from "@/stories/fixtures/AdminGameRecords";
import { GameRecordDialog } from "./GameRecordDialog";

const open = async (record: GameRecordDetail) => {
  admin.games.get.mockResolvedValue(record);
  const events = renderPanel(<GameRecordDialog id={record.id} onClose={vi.fn()} />);
  const dialog = within(await screen.findByRole("dialog"));
  await dialog.findByRole("button", { name: /第 1 回合/ });
  return { events, dialog };
};

describe("对局笔录", () => {
  it.each(Object.values(ADMIN_GAME_RECORDS))(
    "$game：全部展开后读得到的都是人话，没有字段名、编号和括号",
    async (record) => {
      const { events, dialog } = await open(record);
      await events.click(dialog.getByRole("button", { name: "全部展开" }));
      expect(screen.getByRole("dialog")).not.toHaveTextContent(
        /[{}[\]"]|player_|undefined|null|NaN|true|false|undercover|abstain|gaveUp|partial/
      );
    }
  );

  it("名次先给前五名，其余的人点开再看", async () => {
    const { events, dialog } = await open(ADMIN_GAME_RECORDS.song);
    const top = within(dialog.getByRole("list", { name: "名次" })).getAllByRole("listitem");
    expect(top).toHaveLength(5);
    expect(top[0]).toHaveTextContent(`1，${LONGEST_NAME}44 分`);
    // 同分的人名次相同。
    expect(top[2]).toHaveTextContent(/^3，/);
    expect(top[3]).toHaveTextContent(/^3，/);
    expect(dialog.queryByText("月见")).not.toBeNull();
    expect(dialog.queryByRole("list", { name: "其余名次" })).toBeNull();
    await events.click(dialog.getByRole("button", { name: "展开其余 2 人" }));
    expect(
      within(dialog.getByRole("list", { name: "其余名次" })).getAllByRole("listitem")
    ).toHaveLength(2);
  });

  it("第一回合直接摊开，其余的点了才渲染经过；看不出更多内容的回合不给展开", async () => {
    const { events, dialog } = await open(ADMIN_GAME_RECORDS.song);
    expect(dialog.getByRole("button", { name: /第 1 回合/ })).toHaveAttribute(
      "aria-expanded",
      "true"
    );
    expect(dialog.getByText("钢之炼金术师")).toBeInTheDocument();

    expect(dialog.queryByText("晴天 - 周杰伦")).toBeNull();
    await events.click(dialog.getByRole("button", { name: /第 2 回合/ }));
    expect(dialog.getByText("晴天 - 周杰伦")).toBeInTheDocument();

    expect(dialog.getByText("第 3 回合")).toBeInTheDocument();
    expect(dialog.getByText("跳过了")).toBeInTheDocument();
    expect(dialog.queryByRole("button", { name: /第 3 回合/ })).toBeNull();
  });

  it("读不出来时说一声并能重试", async () => {
    admin.games.get.mockRejectedValueOnce(new Error("断网"));
    const events = renderPanel(<GameRecordDialog id="record-song" onClose={vi.fn()} />);
    expect(await screen.findByText("这一局没有读出来")).toBeInTheDocument();
    admin.games.get.mockResolvedValue(ADMIN_GAME_RECORDS.song);
    await events.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByRole("button", { name: /第 1 回合/ })).toBeInTheDocument();
  });
});
