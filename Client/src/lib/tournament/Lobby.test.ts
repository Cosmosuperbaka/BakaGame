import { expect, it } from "vitest";
import type { CEETournamentListEntry } from "@bakagame/shared";
import {
  dutiesText,
  entryFormat,
  entryRegistration,
  newTournamentInfo,
  outlineSummary,
  sortLobby,
} from "./Lobby";

const entry = (
  id: string,
  patch: Partial<CEETournamentListEntry> = {}
): CEETournamentListEntry => ({
  id,
  title: id,
  official: false,
  duties: [],
  phase: "upcoming",
  startAt: 100,
  endAt: 200,
  registration: "open",
  applying: true,
  outline: [],
  players: 0,
  live: 0,
  playing: null,
  tracks: [],
  chronicle: null,
  ...patch,
});

it("卡片写明能不能报名：开打了也写，过了截止时刻的单说；已经报上名的不用再看", () => {
  const text = (patch: Partial<CEETournamentListEntry>) =>
    entryRegistration(entry("a", patch))?.text;
  expect(entryRegistration(entry("a"))).toEqual({ text: "可以报名", open: true });
  expect(entryRegistration(entry("a", { phase: "running" }))).toEqual({
    text: "可以报名",
    open: true,
  });
  expect(entryRegistration(entry("a", { registration: "invite" }))).toEqual({
    text: "仅限邀请",
    open: false,
  });
  expect(text({ registration: "closed", applying: false })).toBe("不收报名");
  expect(text({ applying: false })).toBe("报名已截止");
  expect(text({ registration: "invite", applying: false })).toBe("报名已截止");
  expect(text({ duties: ["player"] })).toBeUndefined();
  expect(text({ duties: ["applicant"] })).toBeUndefined();
  expect(text({ duties: ["referee"] })).toBe("可以报名");
});

it("正在打的在前，其次是公开报名的，再是等开赛的；结束的另列，最近的在前", () => {
  const { current, finished } = sortLobby([
    entry("邀请制", { registration: "invite" }),
    entry("早结束", { phase: "finished", endAt: 1 }),
    entry("截止了", { applying: false, startAt: 90 }),
    entry("报名中"),
    entry("没人在打", { phase: "running", startAt: 1 }),
    entry("打得热闹", { phase: "running", live: 3, startAt: 50 }),
    entry("晚结束", { phase: "finished", endAt: 2 }),
  ]);
  expect(current.map(({ id }) => id)).toEqual([
    "打得热闹",
    "没人在打",
    "报名中",
    "截止了",
    "邀请制",
  ]);
  expect(finished.map(({ id }) => id)).toEqual(["晚结束", "早结束"]);
});

it("赛制缩写：同层并列并合并相同的，前后用箭头接上", () => {
  const stage = (
    layer: number,
    kind: CEETournamentListEntry["outline"][number]["kind"],
    size = 2
  ) => ({ layer, kind, unit: "team" as const, size, entrants: 4 });
  expect(
    outlineSummary([
      stage(1, "double"),
      stage(0, "swiss"),
      stage(0, "swiss"),
      stage(0, "single", 4),
    ])
  ).toBe("瑞士轮 ×2、单败混战 → 双败");
  expect(outlineSummary([])).toBe("");
});

it("往届记录写当年的赛制，其余照赛制图概括", () => {
  const outline: CEETournamentListEntry["outline"] = [
    { layer: 0, kind: "double", unit: "team", size: 2, entrants: 4 },
  ];
  expect(entryFormat({ outline, chronicle: null })).toBe("双败");
  expect(entryFormat({ outline: [], chronicle: { precision: "year", format: "全员混战" } })).toBe(
    "全员混战"
  );
});

it("主办方不再逐项列身份，但上场的仍写选手", () => {
  expect(dutiesText(["owner", "referee", "director"])).toBe("主办方");
  expect(dutiesText(["owner", "admin", "player"])).toBe("主办方、选手");
  expect(dutiesText(["referee", "director"])).toBe("裁判、导播");
});

it("新建赛事先填好至少三天后的那个周末", () => {
  for (let day = 1; day <= 7; day += 1) {
    const now = new Date(2026, 11, day, 23, 30).getTime();
    const { startAt, endAt } = newTournamentInfo(now);
    const start = new Date(startAt);
    expect([start.getDay(), start.getHours()]).toEqual([6, 14]);
    expect(new Date(endAt).getDay()).toBe(0);
    // 三天后当天下午可能已经过了开赛的钟点，所以按日子算。
    const days = Math.round(
      (start.setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 864e5
    );
    expect(days).toBeGreaterThanOrEqual(3);
    expect(days).toBeLessThan(10);
  }
});
