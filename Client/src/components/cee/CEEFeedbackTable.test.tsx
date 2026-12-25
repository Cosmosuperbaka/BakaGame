import { fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CEECompetitionClues, CEEGuess } from "@bakagame/shared";
import { ceeWithClues } from "@/stories/fixtures/CEE";
import { competitionColumns } from "./CEEComparison";
import { CEEFeedbackTable } from "./CEEFeedbackTable";

const guess: CEEGuess = {
  id: "guess",
  playerId: "player",
  playerName: "玩家",
  correct: false,
  partial: false,
  syncRound: 1,
  createdAt: 1,
  character: {
    id: 1,
    name: "角色",
    nameCn: "角色",
    imageUrl: "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  },
  feedback: {
    gender: { value: "female", comparison: "yes" },
    popularity: { value: 200, comparison: "+" },
    rating: { value: -1, comparison: "?" },
    appearancesCount: { value: 10, comparison: "++" },
    earliestAppearance: { value: 2010, comparison: "-" },
    latestAppearance: { value: 2012, comparison: "--" },
    sharedAppearances: [],
    tags: [],
    extraTags: [],
  },
};

describe("角色反馈", () => {
  it("原版仅提供作品编号时仍显示可辨认的作品信息", () => {
    render(
      <CEEFeedbackTable
        guesses={[
          {
            ...guess,
            feedback: { ...guess.feedback, sharedAppearances: [{ id: 120, name: "", nameCn: "" }] },
          },
        ]}
      />
    );
    expect(screen.getByText(/作品 120/)).toBeInTheDocument();
  });

  it("游戏专属标签不用展开就看得到，按分区标出对上的取值，上游内容当普通文字", () => {
    const payload = '<img src="x" onerror="alert(1)">';
    const enriched: CEEGuess = {
      ...guess,
      feedback: {
        ...guess.feedback,
        extraTags: [
          {
            section: "角色能力",
            tags: [
              { text: "吉他", matched: true },
              { text: payload, matched: false },
            ],
          },
        ],
      },
    };
    render(<CEEFeedbackTable guesses={[enriched]} />);
    const specs = within(screen.getByRole("list", { name: "游戏专属标签" }));
    expect(specs.getByText("角色能力")).toBeInTheDocument();
    expect(specs.getByText(payload)).toBeInTheDocument();
    expect(document.querySelector("img[src='x']")).not.toBeInTheDocument();
    expect(within(specs.getByText("吉他")).getByRole("img", { name: "匹配" })).toBeInTheDocument();
    expect(within(specs.getByText(payload)).queryByRole("img")).not.toBeInTheDocument();
  });

  it("直播画面上只写最要紧的：一个名字、对上的标签，没给线索的压成一行；表头写是谁的", () => {
    const character = { ...guess.character, name: "原名", nameCn: "译名" };
    const tags = [
      { id: 1, text: "热血", matched: true },
      { id: 2, text: "日常", matched: false },
    ];
    const guesses = [
      { ...guess, character, feedback: { ...guess.feedback, tags } },
      { ...guess, id: "locked", character, feedback: null, blank: "已锁的系列不给线索" },
    ] as unknown as CEEGuess[];
    const { rerender } = render(<CEEFeedbackTable guesses={guesses} />);
    expect(screen.getAllByText("原名")).toHaveLength(2);
    expect(screen.getByText("日常")).toBeInTheDocument();
    expect(screen.getByText("已锁的系列不给线索")).toBeInTheDocument();

    rerender(<CEEFeedbackTable guesses={guesses} brief heading="青空文库" />);
    expect(screen.queryByText("原名")).toBeNull();
    expect(screen.getAllByText("译名")).toHaveLength(2);
    expect(screen.getByText("热血")).toBeInTheDocument();
    expect(screen.queryByText("日常")).toBeNull();
    expect(screen.queryByText("已锁的系列不给线索")).toBeNull();
    const columns = screen.getAllByRole("columnheader");
    expect(columns[0]).toHaveTextContent("青空文库");
    expect(screen.getAllByRole("rowheader")[0]).toHaveAttribute("colspan", String(columns.length));
  });

  it("以答案方向解释猜测与答案的数值差，并隐藏未知评分哨兵", () => {
    render(<CEEFeedbackTable guesses={[guess]} />);
    const [profile, works, years] = screen.getAllByRole("cell");
    expect(within(profile).getByLabelText("匹配")).toBeInTheDocument();
    expect(within(profile).getByRole("img", { name: "女" })).toBeInTheDocument();
    expect(profile).not.toHaveTextContent("女");
    expect(within(profile).getByLabelText("答案更低")).toBeInTheDocument();
    expect(within(works).getByLabelText("答案低很多")).toBeInTheDocument();
    expect(works).toHaveTextContent("最高分未知");
    expect(works).not.toHaveTextContent("-1");
    expect(within(years).getByLabelText("答案高很多")).toBeInTheDocument();
    expect(within(years).getByLabelText("答案更高")).toBeInTheDocument();
  });

  it("一次猜测一行，最新的在最上面，角色名作行标题并标出结果", () => {
    const earlier: CEEGuess = {
      ...guess,
      id: "earlier",
      character: { ...guess.character, id: 2, name: "ぼっち", nameCn: "后藤一里" },
      createdAt: 0,
    };
    const correct: CEEGuess = {
      ...guess,
      id: "correct",
      correct: true,
      character: { ...guess.character, id: 3, name: "伊地知虹夏", nameCn: "伊地知虹夏" },
      createdAt: 2,
    };
    render(<CEEFeedbackTable guesses={[earlier, correct]} />);
    const headers = screen.getAllByRole("rowheader");
    expect(headers.map((header) => header.textContent)).toEqual([
      expect.stringMatching(/^伊地知虹夏玩家/),
      expect.stringMatching(/^ぼっち后藤一里/),
    ]);
    expect(within(headers[0]!).getByText("猜中")).toBeInTheDocument();
    // 中日同名时不重复副名。
    expect(within(headers[0]!).getAllByText("伊地知虹夏")).toHaveLength(1);
    expect(screen.getByRole("columnheader", { name: "作品数与最高分" })).toBeInTheDocument();
  });

  it("新到的猜中行先翻格、后落锤：「猜中」与成功竖条起步不可见，挂载时已有的猜中行直接显示", () => {
    const correct: CEEGuess = { ...guess, id: "correct", correct: true, createdAt: 2 };
    const { rerender } = render(<CEEFeedbackTable guesses={[guess]} />);
    rerender(<CEEFeedbackTable guesses={[guess, correct]} />);
    const fresh = screen.getAllByRole("rowheader")[0]!;
    const mark = within(fresh).getByText("猜中");
    expect(Number(getComputedStyle(mark).opacity)).toBe(0);
    expect(fresh.querySelector<HTMLElement>("span[aria-hidden]")?.style.transform).toContain(
      "scaleY(0)"
    );

    render(<CEEFeedbackTable guesses={[correct]} />);
    const settled = screen.getAllByRole("rowheader").at(-1)!;
    expect(Number(getComputedStyle(within(settled).getByText("猜中")).opacity)).toBe(1);
  });

  it("同步模式才在角色名下标出轮次", () => {
    const { rerender } = render(<CEEFeedbackTable guesses={[guess]} />);
    expect(screen.queryByText(/第 1 轮/)).not.toBeInTheDocument();
    rerender(<CEEFeedbackTable guesses={[guess]} showRound />);
    expect(screen.getByText(/第 1 轮/)).toBeInTheDocument();
  });

  it("还不能给看的猜测占一行：只说有人猜中，不写角色，并说明何时能看到", () => {
    const concealed = {
      ...guess,
      correct: true,
      character: null,
      feedback: null,
      blank: "公布答案后显示",
    };
    render(<CEEFeedbackTable guesses={[guess, concealed]} />);
    const [row] = screen.getAllByRole("rowheader");
    expect(within(row!).getByText("暂不公开")).toBeInTheDocument();
    expect(within(row!).getByText("猜中")).toBeInTheDocument();
    // 说明占满余下的列，不留下几个空格子。
    expect(screen.getByRole("cell", { name: "公布答案后显示" })).toHaveAttribute("colspan", "4");
  });

  it("没有线索的一次照常写角色；标记以这一行自己带的为准，猜中的不再另加标记", () => {
    const banned = { ...guess, id: "banned", feedback: null, mark: "系列已锁", blank: "不给线索" };
    const solved = { ...guess, id: "solved", correct: true, mark: "同系列" };
    render(<CEEFeedbackTable guesses={[banned, solved]} />);
    const [first, second] = screen.getAllByRole("rowheader");
    expect(within(second!).getByText("角色")).toBeInTheDocument();
    expect(within(second!).getByText("系列已锁")).toBeInTheDocument();
    expect(within(first!).getByText("猜中")).toBeInTheDocument();
    expect(within(first!).queryByText("同系列")).not.toBeInTheDocument();
  });

  describe("比赛线索", () => {
    const closed = { gender: false, year: false, rating: false, popularity: false };
    const table = (changes: Partial<CEECompetitionClues>) => {
      const clues = { ...closed, ...changes };
      return (
        <CEEFeedbackTable
          guesses={[ceeWithClues(guess, clues)]}
          columns={competitionColumns(clues)}
        />
      );
    };
    const headers = () =>
      screen
        .getAllByRole("columnheader")
        .map((header) => header.getAttribute("aria-label") ?? header.textContent);

    it("只列放行的比较项，没有标签列", () => {
      render(table({ gender: true, popularity: true }));
      expect(headers()).toEqual(["角色", "性别与人气"]);
      const cell = screen.getByRole("cell");
      expect(within(cell).getByRole("img", { name: "女" })).toBeInTheDocument();
      expect(cell).toHaveTextContent("人气200");
    });

    it("成对的格子里只放行一项时，那一项仍在原来的列", () => {
      render(table({ rating: true, year: true }));
      expect(headers()).toEqual(["角色", "最高分", "最晚登场"]);
      const [rating, latest] = screen.getAllByRole("cell");
      expect(rating).toHaveTextContent("最高分未知");
      expect(latest).toHaveTextContent("最晚登场2012");
    });

    it("四项全关仍列出猜了谁与是否猜中，并在表头说明不公开线索", () => {
      const correct = ceeWithClues({ ...guess, correct: true }, closed);
      render(<CEEFeedbackTable guesses={[correct]} columns={competitionColumns(closed)} />);
      expect(headers()).toEqual(["角色本局不公开比较线索"]);
      expect(within(screen.getByRole("rowheader")).getByText("猜中")).toBeInTheDocument();
      expect(screen.queryByText("未知")).not.toBeInTheDocument();
    });

    it("第一次猜测之前先说清会给哪几项", () => {
      const clues = { ...closed, gender: true, year: true };
      const { rerender } = render(
        <CEEFeedbackTable guesses={[]} columns={competitionColumns(clues)} />
      );
      expect(screen.getByText("提交第一个猜测后，这里会显示性别、最晚登场")).toBeInTheDocument();
      rerender(<CEEFeedbackTable guesses={[]} columns={competitionColumns(closed)} />);
      expect(screen.getByText("本局不公开比较线索，提交后只显示是否猜中")).toBeInTheDocument();
    });
  });

  describe("共同作品", () => {
    const shared = (count: number): CEEGuess => ({
      ...guess,
      feedback: {
        ...guess.feedback,
        sharedAppearances: Array.from({ length: count }, (_, index) => ({
          id: index + 1,
          name: "",
          nameCn: `作品${index + 1}`,
        })),
      },
    });
    // jsdom 没有布局：按「两行装得下几部」模拟截断，收起时 clientHeight 是两行、scrollHeight 随内容增长。
    const fakeLayout = (perTwoLines: number) => {
      const line = 16;
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(function (
        this: HTMLElement
      ) {
        return this.classList.contains("line-clamp-2") ? line * 2 : this.scrollHeight;
      });
      vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (
        this: HTMLElement
      ) {
        const count = (this.textContent?.match(/作品\d+/g) ?? []).length;
        return Math.ceil(count / (perTwoLines / 2)) * line;
      });
    };
    afterEach(() => vi.restoreAllMocks());

    it("两行放得下时不出现展开箭头", () => {
      fakeLayout(4);
      render(<CEEFeedbackTable guesses={[shared(3)]} />);
      expect(screen.getByText("作品3").parentElement).toHaveClass("line-clamp-2");
      expect(screen.queryByRole("button", { name: /共同作品/ })).not.toBeInTheDocument();
    });

    it("超过两行时默认截断，箭头展开全文后仍可收起", () => {
      fakeLayout(4);
      render(<CEEFeedbackTable guesses={[shared(9)]} />);
      const text = screen.getByText("作品1").parentElement!;
      const toggle = screen.getByRole("button", { name: "展开共同作品" });
      expect(text).toHaveClass("line-clamp-2");
      expect(toggle).toHaveAttribute("aria-expanded", "false");
      expect(toggle).toHaveAttribute("aria-controls", text.id);

      fireEvent.click(toggle);
      expect(text).not.toHaveClass("line-clamp-2");
      expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(toggle).toHaveAccessibleName("收起共同作品");

      fireEvent.click(toggle);
      expect(text).toHaveClass("line-clamp-2");
      expect(screen.getByRole("button", { name: "展开共同作品" })).toHaveAttribute(
        "aria-expanded",
        "false"
      );
    });
  });
});
