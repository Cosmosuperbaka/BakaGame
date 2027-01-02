import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CEECharacterSummary, CEESubjectSummary } from "@bakagame/shared";
import { useCEEStore } from "@/stores/UseCEEStore";
import { deferred } from "@/test/Deferred";
import { CEESearch, CEESubjectSearch } from "./CEESearch";

// 带图片地址时角色图不走懒加载的 IntersectionObserver（jsdom 没有）。
const IMAGE = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const NIJIKA: CEECharacterSummary = {
  id: 1,
  name: "伊地知虹夏",
  nameCn: "伊地知虹夏",
  imageUrl: IMAGE,
};
const BOCCHI: CEECharacterSummary = {
  id: 2,
  name: "後藤ひとり",
  nameCn: "后藤一里",
  imageUrl: IMAGE,
};
const BOCCHI_THE_ROCK: CEESubjectSummary = {
  id: 328609,
  name: "ぼっち・ざ・ろっく！",
  nameCn: "孤独摇滚！",
  type: 2,
  year: 2022,
  rating: 8.9,
  heat: 1,
};

const original = useCEEStore.getState();
afterEach(() => {
  useCEEStore.setState({
    searchCharacters: original.searchCharacters,
    searchSubjects: original.searchSubjects,
    loadSubjectCharacters: original.loadSubjectCharacters,
  });
  vi.restoreAllMocks();
});

function stubSearch() {
  const searchCharacters = vi.fn(async () => [NIJIKA, BOCCHI]);
  const searchSubjects = vi.fn(async () => [BOCCHI_THE_ROCK]);
  const loadSubjectCharacters = vi.fn(async () => [BOCCHI]);
  useCEEStore.setState({ searchCharacters, searchSubjects, loadSubjectCharacters });
  return { searchCharacters, searchSubjects, loadSubjectCharacters };
}

describe("CEE 角色搜索", () => {
  it("停止输入后自动搜角色：先日文名后中文名，点整行提交，成功后清空收起", async () => {
    const user = userEvent.setup();
    const { searchCharacters, searchSubjects } = stubSearch();
    const onSelect = vi.fn(async () => true);
    render(
      <CEESearch
        allowSubjects
        bannedIds={[1]}
        onSelect={onSelect}
        agentControlPrefix="cee.answer.search"
      />
    );
    const input = screen.getByRole("combobox", { name: "搜索角色" });
    expect(input).toHaveAttribute("data-agent-control", "cee.answer.search.input");
    expect(screen.getByRole("button", { name: "搜角色" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "搜角色" })).toHaveAttribute(
      "data-agent-control",
      "cee.answer.search.mode.character"
    );

    await user.type(input, "ぼっち");
    const bocchi = await screen.findByRole("option", { name: /後藤ひとり.*后藤一里/ });
    expect(bocchi).toHaveAttribute("data-agent-control", "cee.answer.search.result.1");
    // 连续敲字只在停顿后查一次，不逐字请求。
    expect(searchCharacters).toHaveBeenCalledTimes(1);
    expect(searchCharacters).toHaveBeenCalledWith("ぼっち");
    expect(searchSubjects).not.toHaveBeenCalled();
    // 主名与副名相同时不重复显示，已被选择的角色保留在列表里但不可选。
    const nijika = screen.getByRole("option", { name: /伊地知虹夏/ });
    expect(nijika).toHaveAttribute("aria-disabled", "true");
    expect(nijika.textContent?.match(/伊地知虹夏/g)).toHaveLength(1);
    await user.click(nijika);
    expect(onSelect).not.toHaveBeenCalled();

    await user.click(bocchi);
    expect(onSelect).toHaveBeenCalledWith(BOCCHI);
    await waitFor(() => expect(screen.queryByRole("listbox")).not.toBeInTheDocument());
    expect(input).toHaveValue("");
  });

  it("普通和同名角色均显示出处，已选提示不覆盖作品，缺资料仍能选", async () => {
    stubSearch();
    const same = { ...NIJIKA, name: "喜多", nameCn: "喜多" };
    useCEEStore.setState({
      searchCharacters: async () => [
        { ...same, id: 11, work: "孤独摇滚！" },
        { ...same, id: 12, work: "轻音少女" },
        { ...BOCCHI, work: "剧场总集篇 孤独摇滚！ Re:Re:" },
        NIJIKA,
      ],
    });
    const onSelect = vi.fn(() => true);
    render(<CEESearch allowSubjects={false} bannedIds={[12]} onSelect={onSelect} />);
    await userEvent.type(screen.getByRole("combobox"), "喜多");
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual([
      expect.stringContaining("出自孤独摇滚！"),
      expect.stringContaining("出自轻音少女已被选择"),
      expect.stringContaining("出自剧场总集篇 孤独摇滚！ Re:Re:"),
      expect.not.stringContaining("出自"),
    ]);
    expect(options[1]).toHaveAttribute("aria-disabled", "true");
    await userEvent.click(options[3]!);
    expect(onSelect).toHaveBeenCalledWith(NIJIKA);
  });

  it("提交失败时保留结果，可以换一个再选", async () => {
    const user = userEvent.setup();
    stubSearch();
    const onSelect = vi.fn(async () => false);
    render(<CEESearch allowSubjects={false} defaultMode="subject" onSelect={onSelect} />);
    // 不允许搜作品时没有作品按钮，默认范围也落回角色。
    expect(screen.queryByRole("button", { name: "搜作品" })).not.toBeInTheDocument();
    await user.type(screen.getByRole("combobox", { name: "搜索角色" }), "虹夏{Enter}");
    await user.click(await screen.findByRole("option", { name: /伊地知虹夏/ }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("option", { name: /伊地知虹夏/ })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "搜索角色" })).toHaveValue("虹夏");
  });

  it.each(["成功", "失败"])(
    "上一猜迟到的%s回包不覆盖新输入，也不提前放行重复提交",
    async (result) => {
      const user = userEvent.setup();
      const { searchCharacters } = stubSearch();
      const ack = deferred<boolean>();
      const onSelect = vi.fn(() => ack.promise);
      render(<CEESearch allowSubjects onSelect={onSelect} />);
      const input = screen.getByRole("combobox");
      await user.type(input, "虹夏{Enter}");
      await user.click(await screen.findByRole("option", { name: /伊地知虹夏/ }));
      expect(screen.getByRole("option", { name: /伊地知虹夏.*等待确认/ })).toHaveAttribute(
        "aria-disabled",
        "true"
      );
      expect(screen.getAllByText("等待确认")).toHaveLength(1);
      await user.clear(input);
      await user.type(input, "后藤{Enter}");
      await waitFor(() => expect(searchCharacters).toHaveBeenCalledWith("后藤"));
      const next = await screen.findByRole("option", { name: /後藤ひとり/ });
      expect(next).toHaveAttribute("aria-disabled", "true");
      expect(next).not.toHaveTextContent("等待确认");
      await user.click(next);
      expect(onSelect).toHaveBeenCalledTimes(1);
      await act(async () => {
        if (result === "成功") ack.resolve(true);
        else ack.reject(new Error("上一猜出错"));
      });
      expect(input).toHaveValue("后藤");
      expect(screen.queryByText("等待确认")).not.toBeInTheDocument();
      expect(screen.queryByText("上一猜出错")).not.toBeInTheDocument();
      const ready = screen.getByRole("option", { name: /後藤ひとり/ });
      expect(ready).not.toHaveAttribute("aria-disabled", "true");
      await user.click(ready);
      expect(onSelect).toHaveBeenCalledTimes(2);
    }
  );

  it("切到新作品查询后丢弃旧作品迟到的角色列表", async () => {
    const user = userEvent.setup();
    stubSearch();
    const cast = deferred<CEECharacterSummary[]>();
    useCEEStore.setState({ loadSubjectCharacters: () => cast.promise });
    render(<CEESearch allowSubjects defaultMode="subject" onSelect={() => true} />);
    const input = screen.getByRole("combobox");
    await user.type(input, "孤独摇滚{Enter}");
    await user.click(await screen.findByRole("option", { name: /孤独摇滚！/ }));
    await user.clear(input);
    await user.type(input, "轻音{Enter}");
    await act(async () => cast.resolve([BOCCHI]));
    expect(input).toHaveValue("轻音");
    expect(screen.queryByRole("option", { name: /返回作品/ })).not.toBeInTheDocument();
    expect(await screen.findByRole("option", { name: /孤独摇滚！/ })).not.toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });

  it("长名册从输入框向上直达末位，回车提交列表末尾的角色", async () => {
    const user = userEvent.setup();
    const { loadSubjectCharacters } = stubSearch();
    const cast = Array.from({ length: 101 }, (_, i) => ({ ...NIJIKA, id: 100 + i }));
    loadSubjectCharacters.mockResolvedValue([...cast, BOCCHI]);
    const onSelect = vi.fn(async () => true);
    render(<CEESearch allowSubjects defaultMode="subject" onSelect={onSelect} />);
    const input = screen.getByRole("combobox", { name: "搜索角色" });
    await user.type(input, "孤独摇滚{Enter}");
    await user.click(await screen.findByRole("option", { name: /ぼっち・ざ・ろっく！/ }));
    const last = await screen.findByText(BOCCHI.name);
    await user.click(input);
    await user.keyboard("{ArrowUp}");
    expect(last.closest('[role="option"]')).toHaveAttribute("aria-selected", "true");
    await user.keyboard("{Enter}");
    expect(onSelect).toHaveBeenCalledWith(BOCCHI);
  });

  it("默认搜作品：点作品进入角色列表，返回行回到作品结果；切到角色用同一关键词立即重查", async () => {
    const user = userEvent.setup();
    const { searchCharacters, searchSubjects, loadSubjectCharacters } = stubSearch();
    const onSelect = vi.fn(async () => true);
    render(<CEESearch allowSubjects defaultMode="subject" onSelect={onSelect} />);
    expect(screen.getByRole("button", { name: "搜作品" })).toHaveAttribute("aria-pressed", "true");
    const input = screen.getByRole("combobox", { name: "搜索角色" });
    await user.type(input, "孤独摇滚");

    await user.click(
      await screen.findByRole("option", { name: /ぼっち・ざ・ろっく！.*孤独摇滚！.*2022/ })
    );
    expect(searchSubjects).toHaveBeenCalledWith("孤独摇滚");
    expect(loadSubjectCharacters).toHaveBeenCalledWith(BOCCHI_THE_ROCK.id);
    expect(await screen.findByRole("option", { name: /返回作品.*孤独摇滚！/ })).toBeInTheDocument();
    expect(screen.getByRole("option", { name: /後藤ひとり/ })).toBeInTheDocument();

    await user.click(screen.getByRole("option", { name: /返回作品/ }));
    expect(await screen.findByRole("option", { name: /ぼっち・ざ・ろっく！/ })).toBeInTheDocument();
    expect(searchCharacters).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "搜角色" }));
    expect(screen.getByRole("button", { name: "搜角色" })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByRole("option", { name: /伊地知虹夏/ })).toBeInTheDocument();
    expect(searchCharacters).toHaveBeenCalledWith("孤独摇滚");
    // 作品结果随范围切换作废（播完退场后卸载），不留在角色面板里。
    await waitFor(() =>
      expect(screen.queryByRole("option", { name: /ぼっち・ざ・ろっく！/ })).not.toBeInTheDocument()
    );
  });

  it("查询失败在面板里报错", async () => {
    const user = userEvent.setup();
    useCEEStore.setState({
      searchCharacters: vi.fn(async () => {
        throw new Error("Bangumi 暂时无法访问");
      }),
    });
    render(<CEESearch allowSubjects onSelect={() => {}} />);
    await user.type(screen.getByRole("combobox", { name: "搜索角色" }), "虹夏");
    expect(await screen.findByRole("alert")).toHaveTextContent("Bangumi 暂时无法访问");
  });
});

describe("追加作品搜索", () => {
  it("点作品即加入，已加入的标「已添加」并不可再选", async () => {
    const user = userEvent.setup();
    stubSearch();
    const onAdd = vi.fn();
    const view = render(<CEESubjectSearch addedIds={[]} onAdd={onAdd} />);
    await user.type(screen.getByRole("combobox", { name: "搜索作品" }), "孤独摇滚");
    await user.click(await screen.findByRole("option", { name: /孤独摇滚！/ }));
    expect(onAdd).toHaveBeenCalledWith(BOCCHI_THE_ROCK);

    view.rerender(<CEESubjectSearch addedIds={[BOCCHI_THE_ROCK.id]} onAdd={onAdd} />);
    const added = screen.getByRole("option", { name: /孤独摇滚！.*已添加/ });
    expect(added).toHaveAttribute("aria-disabled", "true");
    await user.click(added);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });
});
