import { admin, alice, openDetail, renderPanel } from "@/test/AdminKit";
import { act, screen, waitFor, within } from "@testing-library/react";
import { ORPCError } from "@orpc/client";
import { beforeEach, describe, expect, it } from "vitest";
import type { AdminTournament, AdminTournamentDetail } from "@bakagame/shared";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { deferred } from "@/test/Deferred";
import { TournamentsPanel } from "./TournamentsPanel";

const owner = { id: "u-9", name: "主办方", qqNumber: "20001", image: null };
const cup: AdminTournament = {
  id: "t1",
  title: "冬日杯",
  official: false,
  chronicle: null,
  visibility: "link",
  registration: "invite",
  phase: "running",
  players: 17,
  champions: [],
  owner,
  startAt: "2026-12-20T06:00:00.000Z",
  endAt: "2026-12-30T06:00:00.000Z",
  createdAt: "2026-12-10T06:00:00.000Z",
};
const detail: AdminTournamentDetail = {
  ...cup,
  revision: 3,
  matches: 12,
  finishedMatches: 5,
  info: {
    title: cup.title,
    notice: "",
    startAt: Date.parse(cup.startAt),
    endAt: Date.parse(cup.endAt),
    visibility: "link",
    registration: { mode: "invite", until: null, approval: true },
  },
};

beforeEach(() => {
  admin.tournaments.list.mockResolvedValue({ items: [cup], total: 1 });
  admin.tournaments.get.mockResolvedValue(detail);
});

const open = (url?: string) =>
  renderPanel(
    <TooltipProvider>
      <TournamentsPanel />
    </TooltipProvider>,
    url
  );
const editor = async () => {
  const events = open();
  const dialog = within(await openDetail(events, "冬日杯"));
  await dialog.findByLabelText("标题");
  return { events, dialog };
};

describe("列表", () => {
  it("一个都没有时能直接新建；筛没了的给清除筛选", async () => {
    admin.tournaments.list.mockResolvedValue({ items: [], total: 0 });
    const events = open();
    const empty = (await screen.findByText("还没有办过赛事。")).parentElement!;
    expect(within(empty).getByRole("button", { name: "新建赛事" })).toBeEnabled();
    await events.type(screen.getByLabelText("赛事名称或编号"), "春");
    expect(await screen.findByText("没有找到这样的赛事。")).toBeInTheDocument();
    await events.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(await screen.findByText("还没有办过赛事。")).toBeInTheDocument();
  });

  it("没公开的也列出来并标明，筛选交给服务端", async () => {
    const events = open("/admin?tab=tournaments&group=finished");
    expect(await screen.findByRole("button", { name: "冬日杯" })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "凭链接观看" })).toBeInTheDocument();
    expect(admin.tournaments.list).toHaveBeenLastCalledWith({
      finished: true,
      limit: 20,
      offset: 0,
    });
    await events.click(screen.getByRole("radio", { name: "官方" }));
    await waitFor(() =>
      expect(admin.tournaments.list).toHaveBeenLastCalledWith({
        official: true,
        limit: 20,
        offset: 0,
      })
    );
  });
});

describe("修改", () => {
  it("等待保存时不再接收改名和换人，失败后保留原稿并恢复编辑", async () => {
    const pending = deferred<AdminTournamentDetail>();
    admin.tournaments.update.mockReturnValueOnce(pending.promise);
    const { events, dialog } = await editor();
    const title = dialog.getByLabelText("标题");
    await events.type(title, "决赛");
    await events.click(dialog.getByRole("button", { name: "保存" }));
    expect(title).toBeDisabled();
    expect(dialog.getByRole("button", { name: "换人" })).toBeDisabled();
    expect(dialog.getByRole("switch", { name: "官方赛事" })).toBeDisabled();
    await events.type(title, "不会交上去的字");
    await act(async () => pending.reject(new Error("timeout")));
    expect(title).toBeEnabled();
    expect(title).toHaveValue("冬日杯决赛");
    expect(dialog.getByRole("button", { name: "换人" })).toBeEnabled();
  });

  it("没动过不能存；改了官方标记，带着读到的版本整份交上去", async () => {
    admin.tournaments.update.mockResolvedValue({ ...detail, revision: 4, official: true });
    const { events, dialog } = await editor();
    expect(dialog.getByText(/12 场对局打完 5 场/)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "保存" })).toBeDisabled();
    await events.click(dialog.getByRole("switch", { name: "官方赛事" }));
    await events.click(dialog.getByRole("button", { name: "保存" }));
    expect(admin.tournaments.update).toHaveBeenCalledWith({
      tournamentId: "t1",
      revision: 3,
      info: detail.info,
      official: true,
      ownerUserId: owner.id,
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("换创建者：搜到人点一下就换上", async () => {
    admin.tournaments.update.mockResolvedValue(detail);
    const { events, dialog } = await editor();
    await events.click(dialog.getByRole("button", { name: "换人" }));
    await events.type(await dialog.findByRole("combobox", { name: "换一位创建者" }), "ali");
    await screen.findByRole("option", { name: /Alice/ });
    await events.keyboard("{ArrowDown}{Enter}");
    await waitFor(() => expect(dialog.getByText(alice.name)).toBeInTheDocument());
    await events.click(dialog.getByRole("button", { name: "保存" }));
    expect(admin.tournaments.update.mock.lastCall![0]).toMatchObject({ ownerUserId: alice.id });
  });

  it("别处刚改过：留着自己填的并说明，换成最新的以后才能接着存", async () => {
    admin.tournaments.update
      .mockRejectedValueOnce(
        new ORPCError("CONFLICT", { message: "这部分内容刚在别处改过，请核对后重新保存" })
      )
      .mockResolvedValue(detail);
    const { events, dialog } = await editor();
    const title = dialog.getByLabelText("标题");
    await events.type(title, "改");
    admin.tournaments.get.mockResolvedValue({
      ...detail,
      revision: 4,
      info: { ...detail.info, title: "冬日杯决赛圈" },
    });
    await events.click(dialog.getByRole("button", { name: "保存" }));
    await events.click(await dialog.findByRole("button", { name: "换成最新的" }));
    expect(title).toHaveValue("冬日杯决赛圈");
    expect(dialog.queryByRole("alert")).toBeNull();
    await events.type(title, "！");
    await events.click(dialog.getByRole("button", { name: "保存" }));
    expect(admin.tournaments.update.mock.lastCall![0]).toMatchObject({
      revision: 4,
      info: { title: "冬日杯决赛圈！" },
    });
  });

  it("原来的创建者注销了，另选一位才能存", async () => {
    admin.tournaments.get.mockResolvedValue({ ...detail, owner: null });
    const { events, dialog } = await editor();
    await events.click(dialog.getByRole("switch", { name: "官方赛事" }));
    expect(dialog.getByRole("button", { name: "保存" })).toBeDisabled();
    expect(dialog.getByRole("combobox", { name: "换一位创建者" })).toBeInTheDocument();
  });
});

it("往届赛事的记录没有报名与赛制可改；只知道年份的只写年份", async () => {
  const past = {
    ...cup,
    chronicle: { precision: "year" as const },
    players: null,
    phase: "finished" as const,
    // 占位的日子：北京时间那一年的第一天。
    startAt: "2018-12-31T16:00:00.000Z",
  };
  admin.tournaments.list.mockResolvedValue({ items: [past], total: 1 });
  admin.tournaments.get.mockResolvedValue({ ...detail, ...past, matches: 0, finishedMatches: 0 });
  const { dialog } = await editor();
  expect(screen.getByText("2019年")).toBeInTheDocument();
  expect(dialog.getByText(/只知道是哪一年/)).toBeInTheDocument();
  expect(dialog.getByText(/^往届赛事的记录，/)).toBeInTheDocument();
  expect(dialog.queryByText(/名选手|还没排对局/)).toBeNull();
  expect(dialog.queryByRole("radio", { name: /公开报名/ })).toBeNull();
  expect(dialog.getByRole("link", { name: /看赛事页/ })).toBeInTheDocument();
  expect(dialog.queryByRole("link", { name: /改名单、赛制和对局/ })).toBeNull();
});

it("删除要再问一遍，删完关上", async () => {
  admin.tournaments.remove.mockResolvedValue({ ok: true });
  const { events, dialog } = await editor();
  await events.click(dialog.getByRole("button", { name: "删除这个赛事" }));
  const confirm = await screen.findByRole("dialog", { name: "删除这个赛事？" });
  expect(admin.tournaments.remove).not.toHaveBeenCalled();
  await events.click(within(confirm).getByRole("button", { name: "删除" }));
  expect(admin.tournaments.remove).toHaveBeenCalledWith({ tournamentId: "t1" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
});

it("新建的缺省是官方、自己主办，建好接着停在它的详情上", async () => {
  const pending = deferred<AdminTournamentDetail>();
  admin.tournaments.create.mockReturnValueOnce(pending.promise);
  const events = open();
  await events.click(await screen.findByRole("button", { name: "新建赛事" }));
  const dialog = within(await screen.findByRole("dialog", { name: "新建赛事" }));
  expect(dialog.getByRole("button", { name: "新建" })).toBeDisabled();
  await events.type(dialog.getByLabelText("标题"), "春季赛");
  await events.click(dialog.getByRole("button", { name: "新建" }));
  expect(dialog.getByLabelText("标题")).toBeDisabled();
  expect(dialog.getByRole("button", { name: "换人" })).toBeDisabled();
  await act(async () => pending.resolve({ ...detail, title: "春季赛" }));
  const [sent] = admin.tournaments.create.mock.lastCall!;
  expect(sent).toMatchObject({
    official: true,
    ownerUserId: "u-admin",
    info: { title: "春季赛", visibility: "public" },
  });
  const created = within(await screen.findByRole("dialog", { name: "春季赛" }));
  expect(created.getByRole("link", { name: /改名单、赛制和对局/ })).toHaveAttribute(
    "href",
    "/cee/tournament/t1/manage/format"
  );
});
