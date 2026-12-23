import { admin, renderPanel } from "@/test/AdminKit";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AntiCheatPanel } from "@/components/admin/AntiCheatPanel";
import { AuditPanel } from "@/components/admin/AuditPanel";
import { FeedbackPanel } from "@/components/admin/FeedbackPanel";
import { GamesPanel } from "@/components/admin/GamesPanel";
import { RoomsPanel } from "@/components/admin/RoomsPanel";
import { StatusEventsPanel } from "@/components/admin/StatusEventsPanel";
import { UsersPanel } from "@/components/admin/UsersPanel";
import type { AdminTab } from "@/lib/AdminQueries";

const page = { limit: 20, offset: 0 };

/** 每个能筛选的面板：地址里怎么写、该按什么去查、没选时按什么查。 */
const PANELS = [
  {
    tab: "rooms",
    Panel: RoomsPanel,
    list: admin.rooms.list,
    search: "game=song",
    picked: { game: "song" },
    unpicked: {},
  },
  {
    tab: "games",
    Panel: GamesPanel,
    list: admin.games.list,
    search: "game=cee",
    picked: { game: "cee", ...page },
    unpicked: page,
  },
  {
    tab: "users",
    Panel: UsersPanel,
    list: admin.users.list,
    search: "group=banned",
    picked: { banned: true, ...page },
    unpicked: page,
  },
  {
    tab: "feedback",
    Panel: FeedbackPanel,
    list: admin.feedback.list,
    search: "status=resolved&kind=bug",
    picked: { status: "resolved", kind: "bug", ...page },
    unpicked: { status: "open", ...page },
  },
  {
    tab: "anticheat",
    Panel: AntiCheatPanel,
    list: admin.antiCheat.list,
    search: "status=cleared",
    picked: { status: "cleared", ...page },
    unpicked: { status: "open", ...page },
  },
  {
    tab: "statusEvents",
    Panel: StatusEventsPanel,
    list: admin.statusEvents.list,
    search: "kind=maintenance",
    picked: { kind: "maintenance", ...page },
    unpicked: page,
  },
  {
    tab: "audit",
    Panel: AuditPanel,
    list: admin.audit.list,
    search: "action=user.ban",
    picked: { action: "user.ban", limit: 30, offset: 0 },
    unpicked: { limit: 30, offset: 0 },
  },
] satisfies Array<{ tab: AdminTab } & Record<string, unknown>>;

describe.each(PANELS)("$tab 的筛选", ({ tab, Panel, list, search, picked, unpicked }) => {
  it("写在地址里就直接按它查，不先查一遍全部", async () => {
    renderPanel(<Panel />, `/admin?tab=${tab}&${search}`);
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(list.mock.calls).toEqual([[picked]]);
  });

  it("认不出的取值、别的标签的参数都当没选", async () => {
    renderPanel(<Panel />, `/admin?tab=${tab}&${search.replaceAll(/=[^&]+/g, "=没有这项")}`);
    await waitFor(() => expect(list).toHaveBeenCalled());
    expect(list.mock.calls).toEqual([[unpicked]]);

    renderPanel(<Panel />, `/admin?tab=overview&${search}`);
    expect(list.mock.calls).toEqual([[unpicked]]);
  });
});

it("选中的写进地址，选回缺省就从地址里去掉", async () => {
  const events = renderPanel(<UsersPanel />, "/admin?tab=users");
  await screen.findByRole("list", { name: "用户" });
  await events.click(screen.getByRole("radio", { name: "管理员" }));
  expect(screen.getByLabelText("地址")).toHaveTextContent("?tab=users&group=admin");
  await events.click(screen.getByRole("radio", { name: "全部" }));
  expect(screen.getByLabelText("地址")).toHaveTextContent(/^\?tab=users$/);
});
