import { describe, expect, it } from "vitest";
import { matchScene } from "@/stories/fixtures/CEETournament";
import {
  compactClueValues,
  directorGuessColumns,
  hasTeamSeats,
  nextDirectorGuessView,
  parseDirectorGuessView,
} from "./CompactGuesses";
import { clueColumns } from "./Live";

describe("导播竖排精简视角派生", () => {
  it("非法视图参数回退到原视角，并按固定顺序循环切换", () => {
    expect(parseDirectorGuessView(null)).toBe("classic");
    expect(parseDirectorGuessView("unknown")).toBe("classic");
    expect(parseDirectorGuessView("team")).toBe("team");
    expect(parseDirectorGuessView("player")).toBe("player");
    expect(nextDirectorGuessView("classic")).toBe("team");
    expect(nextDirectorGuessView("team")).toBe("player");
    expect(nextDirectorGuessView("player")).toBe("classic");
  });

  it("按队伍视角分列并保持最新猜测在上、序号递增", () => {
    const match = matchScene("xray");
    const columns = directorGuessColumns(match, "team");
    expect(columns).toHaveLength(match.entrants.length);
    for (const [index, column] of columns.entries()) {
      expect(column.label).toBe(match.entrants[index]!.name);
      expect(column.score).not.toBeNull();
      const expected = match.question!.guesses.filter(
        (guess) => guess.entrantId === match.entrants[index]!.id
      );
      expect(column.guesses).toHaveLength(expected.length);
      if (column.guesses.length > 1) {
        expect(column.guesses[0]!.attemptIndex).toBe(expected.length);
        expect(column.guesses.at(-1)!.attemptIndex).toBe(1);
      }
    }
  });

  it("一对一打进加时后，按队伍视角的列头写总分", () => {
    const base = matchScene("xray");
    const match = {
      ...base,
      board: {
        ...base.board,
        rows: base.board.rows.map((row, index) => ({ ...row, score: 9, extra: index + 1 })),
      },
    };
    expect(directorGuessColumns(match, "team").map(({ score }) => score)).toEqual([10, 11]);
  });

  it("按个人视角覆盖全部席位并保留额外猜测者不丢数据", () => {
    const base = matchScene("xray");
    const sample = base.question!.guesses[0]!;
    const match = {
      ...base,
      question: {
        ...base.question!,
        guesses: [
          ...base.question!.guesses,
          {
            ...sample,
            id: "extra-guess-1",
            playerId: "ghost-seat",
            playerName: "临时替补",
          },
        ],
      },
    };
    const team = hasTeamSeats(match);
    const columns = directorGuessColumns(match, "player");
    expect(columns.length).toBe(match.seats.length + 1);
    const extra = columns.find((col) => col.key === "extra:ghost-seat")!;
    expect(extra.label).toBe("临时替补");
    expect(extra.guesses).toHaveLength(1);
    if (team) {
      expect(columns[0]!.teamName).not.toBeNull();
    }
  });

  it("只提取当前规则放行的比较项", () => {
    const match = matchScene("xray");
    const guess = match.question!.guesses.find((item) => item.feedback !== null);
    if (!guess?.feedback) return;
    const allowed = clueColumns(["gender", "rating"]).fields;
    const items = compactClueValues(guess.feedback, allowed);
    expect(items.map((item) => item.field)).toEqual(["gender", "rating"]);
  });

  it("替补席位在按队伍和按个人视角都标注原选手与实际出场者", () => {
    const base = matchScene("xray");
    const [first, ...rest] = base.seats;
    const match = {
      ...base,
      seats: [
        {
          ...first!,
          id: "sub-seat",
          label: "替补小岚",
          original: { id: first!.id, label: first!.label },
        },
        ...rest,
      ],
    };
    const teamCols = directorGuessColumns(match, "team");
    const teamCol = teamCols.find((col) => col.key === `team:${first!.entrantId}`)!;
    expect(
      teamCol.members.some((text) => text.includes("替补小岚") && text.includes(first!.label))
    ).toBe(true);

    const playerCols = directorGuessColumns(match, "player");
    const subCol = playerCols.find((col) => col.key === "seat:sub-seat")!;
    expect(subCol.label).toBe("替补小岚");
    expect(subCol.teamName).toContain(`代 ${first!.label}`);
  });
});
