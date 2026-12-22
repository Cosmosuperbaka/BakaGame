import { admin, alice, renderPanel } from "@/test/AdminKit";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { IDLE_SEARCH_MS } from "@/hooks/UseIdleSearch";
import { UsersPanel } from "./UsersPanel";

const lastInput = () => admin.users.list.mock.calls.at(-1)![0] as Record<string, unknown>;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe("用户列表", () => {
  it("列出 QQ 号以核对身份，并展示徽章", async () => {
    renderPanel(<UsersPanel />);
    const table = await screen.findByRole("table", { name: "用户列表" });
    expect(within(table).getByText("10001")).toBeInTheDocument();
    expect(within(table).getByText("先行者·№42")).toBeInTheDocument();
  });
});

describe("用户列表翻页", () => {
  beforeEach(() => {
    admin.users.list.mockResolvedValue({ items: [alice], total: 57 });
  });

  it("挂载后的搜索防抖计时不会把刚翻到的页弹回第一页", async () => {
    const events = renderPanel(<UsersPanel />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("21–40 / 57")).toBeInTheDocument();
    await wait(IDLE_SEARCH_MS + 250);
    expect(screen.getByText("21–40 / 57")).toBeInTheDocument();
    expect(lastInput()).toMatchObject({ offset: 20 });
  });

  it("搜索词变化后回到第一页，停止输入前不逐字请求", async () => {
    const events = renderPanel(<UsersPanel />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("21–40 / 57")).toBeInTheDocument();
    const calls = admin.users.list.mock.calls.length;

    await events.type(screen.getByLabelText("搜索"), "ali");
    expect(admin.users.list.mock.calls.length).toBe(calls);
    await waitFor(() => expect(lastInput()).toMatchObject({ query: "ali", offset: 0 }));
    expect(admin.users.list.mock.calls.length).toBe(calls + 1);
  });

  it("筛选变化回到第一页", async () => {
    const events = renderPanel(<UsersPanel />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("21–40 / 57")).toBeInTheDocument();
    await events.click(screen.getByRole("combobox", { name: "角色" }));
    await events.click(await screen.findByRole("option", { name: "管理员" }));
    await waitFor(() => expect(lastInput()).toMatchObject({ role: "admin", offset: 0 }));
  });
});
