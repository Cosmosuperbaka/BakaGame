import { describe, expect, it } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { infoProblems, readyInfo } from "./Info";

const { info } = tournamentScene("signup").view;

describe("赛事信息", () => {
  it("标题、起止时间与报名截止各查各的", () => {
    expect(infoProblems(info)).toEqual([]);
    const sections = infoProblems({
      ...info,
      title: "  ",
      endAt: info.startAt,
      registration: { ...info.registration, until: info.startAt + 1 },
    }).map(({ section }) => section);
    expect(sections).toEqual(["basic", "time", "registration"]);
  });

  it("不收报名时不查截止时刻：那一栏收起来了，改不着", () => {
    const registration = { ...info.registration, mode: "closed" as const, until: info.startAt + 1 };
    expect(infoProblems({ ...info, registration })).toEqual([]);
  });

  it("不收报名的不带截止时刻，标题去掉两头的空格", () => {
    const { startAt } = info;
    const ready = readyInfo({
      ...info,
      title: " 冬日赛 ",
      registration: { mode: "closed", until: startAt, approval: true },
    });
    expect(ready).toMatchObject({ title: "冬日赛", registration: { until: null } });
    expect(
      readyInfo({ ...info, registration: { mode: "open", until: startAt, approval: true } })
        .registration.until
    ).toBe(startAt);
  });
});
