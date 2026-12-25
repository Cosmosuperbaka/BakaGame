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
    const list = await screen.findByRole("list", { name: "用户" });
    expect(within(list).getByText("10001")).toBeInTheDocument();
    expect(within(list).getByText("先行者·№42")).toBeInTheDocument();
  });

  it("名字后面只标例外：管理员与封禁中，普通用户什么都不标", async () => {
    admin.users.list.mockResolvedValue({
      items: [
        alice,
        { ...alice, id: "u-2", name: "Bob", role: "admin" },
        { ...alice, id: "u-3", name: "Carol", banned: true },
      ],
      total: 3,
    });
    renderPanel(<UsersPanel />);
    const list = await screen.findByRole("list", { name: "用户" });
    const [first, second, third] = within(list).getAllByRole("listitem");
    expect(first).not.toHaveTextContent(/普通|正常|管理员|封禁/);
    expect(second).toHaveTextContent("管理员");
    expect(third).toHaveTextContent("永久封禁");
  });

  it("搜不到人时说清没有这样的用户，可以一步清掉", async () => {
    admin.users.list.mockImplementation(async ({ query }: { query?: string }) =>
      query ? { items: [], total: 0 } : { items: [alice], total: 1 }
    );
    const events = renderPanel(<UsersPanel />);
    await screen.findByRole("list", { name: "用户" });
    await events.type(screen.getByLabelText("QQ 号或昵称"), "没有这个人");
    expect(await screen.findByText("没有找到这样的用户")).toBeInTheDocument();

    await events.click(screen.getByRole("button", { name: "清除筛选" }));
    expect(await screen.findByRole("button", { name: "Alice" })).toBeInTheDocument();
    expect(screen.getByLabelText("QQ 号或昵称")).toHaveValue("");
  });
});

const SECOND_PAGE = "第 21–40 条，共 57 条";

describe("用户列表翻页", () => {
  beforeEach(() => {
    admin.users.list.mockResolvedValue({ items: [alice], total: 57 });
  });

  it("挂载后的搜索防抖计时不会把刚翻到的页弹回第一页", async () => {
    const events = renderPanel(<UsersPanel />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText(SECOND_PAGE)).toBeInTheDocument();
    await wait(IDLE_SEARCH_MS + 250);
    expect(screen.getByText(SECOND_PAGE)).toBeInTheDocument();
    expect(lastInput()).toMatchObject({ offset: 20 });
  });

  it("搜索词变化后回到第一页，停止输入前不逐字请求", async () => {
    const events = renderPanel(<UsersPanel />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText(SECOND_PAGE)).toBeInTheDocument();
    const calls = admin.users.list.mock.calls.length;

    await events.type(screen.getByLabelText("QQ 号或昵称"), "ali");
    expect(admin.users.list.mock.calls.length).toBe(calls);
    await waitFor(() => expect(lastInput()).toMatchObject({ query: "ali", offset: 0 }));
    expect(admin.users.list.mock.calls.length).toBe(calls + 1);
  });

  it("筛选变化回到第一页", async () => {
    const events = renderPanel(<UsersPanel />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText(SECOND_PAGE)).toBeInTheDocument();
    await events.click(screen.getByRole("radio", { name: "管理员" }));
    await waitFor(() => expect(lastInput()).toEqual({ role: "admin", limit: 20, offset: 0 }));
    await events.click(screen.getByRole("radio", { name: "封禁中" }));
    await waitFor(() => expect(lastInput()).toEqual({ banned: true, limit: 20, offset: 0 }));
  });
});
