import { expect, it } from "vitest";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { spotlightMatches } from "./Spotlight";

const match = (id: string, status: CEETournamentMatchEntry["status"], startAt: number) =>
  ({ id, status, startAt }) as CEETournamentMatchEntry;

it("分成正在打的与接下来的，都按开打的先后；打完的与等裁定的不在内", () => {
  const { live, next } = spotlightMatches([
    match("后天", "waiting", 300),
    match("打完", "done", 10),
    match("过期", "expired", 20),
    match("明天", "waiting", 200),
    match("正在打乙", "live", 100),
    match("正在打甲", "live", 90),
  ]);
  expect(live.map(({ id }) => id)).toEqual(["正在打甲", "正在打乙"]);
  expect(next.map(({ id }) => id)).toEqual(["明天", "后天"]);
});

it("打完的最近的在前，到时没分出胜负的也算在内", () => {
  const { past } = spotlightMatches([
    match("昨天", "done", 10),
    match("到时没打完", "expired", 30),
    match("今早", "done", 20),
    match("正在打", "live", 40),
  ]);
  expect(past.map(({ id }) => id)).toEqual(["到时没打完", "今早", "昨天"]);
});
