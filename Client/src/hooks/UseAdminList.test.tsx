import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  AdminPanelHeader,
  Pager,
  QueryState,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { deferred } from "@/test/Deferred";
import { invalidateQueries } from "@/lib/QueryCache";
import { useAdminList } from "./UseAdminList";

type Input = { limit: number; offset: number; kind?: string };
const fetch = vi.fn<(input: Input) => Promise<{ items: string[]; total: number }>>();
const fruits = (input: Input) => ({
  key: `fruits/${input.kind ?? ""}/${input.offset}`,
  fetch: () => fetch(input),
  staleMs: 30_000,
});

/** 与各面板同样的拼法：标题行、占位、内容与分页。 */
function Fruits({ kind }: { kind?: string }) {
  const list = useAdminList({
    query: fruits,
    filters: kind ? { kind } : {},
    limit: 2,
    fallback: "水果加载失败",
  });
  return (
    <>
      <AdminPanelHeader title="水果" count={list.count} query={list.query} />
      <SwitchingContent query={list.query}>
        <QueryState query={list.query} empty={!list.items.length} emptyText="没有水果" />
        <ul>
          {list.items.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </SwitchingContent>
      <button type="button" disabled={list.query.outdated}>
        修改
      </button>
      <Pager {...list.pager} />
    </>
  );
}

const rows = () => screen.queryAllByRole("listitem").map((item) => item.textContent);
const busy = () => screen.getByRole("list").parentElement?.getAttribute("aria-busy");

beforeEach(() => {
  fetch.mockResolvedValue({ items: ["苹果", "梨"], total: 5 });
});

describe("后台分页列表", () => {
  it("换筛选时上一批留着并标为忙碌，不闪加载占位；新结果到了换上", async () => {
    const { rerender } = render(<Fruits />);
    expect(screen.getByText("加载中")).toBeInTheDocument();
    expect(await screen.findByText("苹果")).toBeInTheDocument();
    expect(busy()).toBeNull();

    const next = deferred<{ items: string[]; total: number }>();
    fetch.mockReturnValue(next.promise);
    rerender(<Fruits kind="红的" />);
    expect(rows()).toEqual(["苹果", "梨"]);
    expect(busy()).toBe("true");
    expect(screen.queryByText("加载中")).toBeNull();

    await act(async () => next.resolve({ items: ["樱桃"], total: 1 }));
    expect(rows()).toEqual(["樱桃"]);
    expect(busy()).toBeNull();

    // 换回看过的筛选：手上有，当场就换。
    rerender(<Fruits />);
    expect(rows()).toEqual(["苹果", "梨"]);
    expect(busy()).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("换筛选后读取失败：不拿上一批冒充这组筛选的结果，可以重试", async () => {
    const events = userEvent.setup();
    const { rerender } = render(<Fruits />);
    await screen.findByText("苹果");
    fetch.mockRejectedValueOnce(new Error("断网")).mockResolvedValue({ items: ["樱桃"], total: 1 });
    rerender(<Fruits kind="红的" />);
    expect(await screen.findByRole("alert")).toHaveTextContent("水果加载失败");
    expect(rows()).toEqual([]);
    await events.click(screen.getByRole("button", { name: "重试" }));
    expect(await screen.findByText("樱桃")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("后台刷新失败：旧数据照常显示，说清是几点的，重试成功后说明消失", async () => {
    vi.spyOn(Date, "now").mockReturnValue(Date.parse("2027-01-01T12:03:00+08:00"));
    const events = userEvent.setup();
    render(<Fruits />);
    await screen.findByText("苹果");
    fetch.mockRejectedValueOnce(new Error("断网"));
    await events.click(screen.getByRole("button", { name: "刷新" }));
    expect(await screen.findByRole("status")).toHaveTextContent(
      "刷新失败，现在看到的是 12:03 的数据"
    );
    expect(rows()).toEqual(["苹果", "梨"]);
    expect(screen.queryByRole("alert")).toBeNull();

    await events.click(screen.getByRole("button", { name: "重试" }));
    expect(screen.queryByRole("status")).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  it("写操作之后、新结果到之前，依赖旧内容的操作先禁用", async () => {
    render(<Fruits />);
    await screen.findByText("苹果");
    expect(screen.getByRole("button", { name: "修改" })).toBeEnabled();
    const next = deferred<{ items: string[]; total: number }>();
    fetch.mockReturnValue(next.promise);
    act(() => invalidateQueries(["fruits"]));
    expect(screen.getByRole("button", { name: "修改" })).toBeDisabled();
    expect(rows()).toEqual(["苹果", "梨"]);
    await act(async () => next.resolve({ items: ["桃"], total: 1 }));
    expect(screen.getByRole("button", { name: "修改" })).toBeEnabled();
  });

  it("最后一页处理光了就退到现在的最后一页，不停在空页上", async () => {
    const events = userEvent.setup();
    fetch.mockImplementation(async ({ offset }) => ({ items: [`第 ${offset} 条`], total: 5 }));
    render(<Fruits />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 4 条")).toBeInTheDocument();

    fetch.mockImplementation(async ({ offset }) => ({
      items: offset < 4 ? [`第 ${offset} 条`] : [],
      total: 4,
    }));
    act(() => invalidateQueries(["fruits"]));
    expect(await screen.findByText("第 3–4 条，共 4 条")).toBeInTheDocument();
    expect(await screen.findByText("第 2 条")).toBeInTheDocument();
    expect(screen.queryByText("没有水果")).toBeNull();
  });

  it("退出来的空页不留着：列表又长回来时，那一页翻得过去", async () => {
    const events = userEvent.setup();
    let total = 3;
    fetch.mockImplementation(async ({ offset }) => ({
      items: offset < total ? [`第 ${offset} 条`] : [],
      total,
    }));
    render(<Fruits />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 2 条")).toBeInTheDocument();
    total = 2;
    act(() => invalidateQueries(["fruits"]));
    expect(await screen.findByText("第 0 条")).toBeInTheDocument();

    total = 3;
    act(() => invalidateQueries(["fruits"]));
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 2 条")).toBeInTheDocument();
  });

  it("那一页是走开以后才读成空的：列表又长回来时，一下就翻得过去", async () => {
    const events = userEvent.setup();
    let total = 3;
    const answer = ({ offset }: Input) => ({
      items: offset < total ? [`第 ${offset} 条`] : [],
      total,
    });
    fetch.mockImplementation(async (input) => answer(input));
    render(<Fruits />);
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 2 条")).toBeInTheDocument();

    total = 2;
    const late = deferred<{ items: string[]; total: number }>();
    fetch.mockReturnValueOnce(late.promise);
    act(() => invalidateQueries(["fruits"]));
    await events.click(screen.getByRole("button", { name: "上一页" }));
    await act(async () => late.resolve(answer({ limit: 2, offset: 2 })));

    total = 3;
    act(() => invalidateQueries(["fruits"]));
    await events.click(await screen.findByRole("button", { name: "下一页" }));
    expect(await screen.findByText("第 2 条")).toBeInTheDocument();
  });
});
