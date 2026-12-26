import { describe, expect, it } from "vitest";
import { BAKA_CLIENT_DOWNLOAD_URL } from "@/lib/AntiCheatCopy";
import {
  emptyPracticeSeatIds,
  practiceSeatGroups,
  practiceSourceName,
  practiceSourceOf,
  practiceStatusText,
  tournamentErrorMessage,
} from "./Practice";
import { matchScene, practiceMatchScene } from "@/stories/fixtures/CEETournament";

describe("tournamentErrorMessage", () => {
  it("LOGIN_REQUIRED 不沿用房间反作弊文案，优先采用服务端句或赛事兜底句", () => {
    expect(tournamentErrorMessage({ code: "LOGIN_REQUIRED", message: "请先登录" })).toBe(
      "请先登录"
    );
    expect(tournamentErrorMessage({ code: "LOGIN_REQUIRED", message: "   " })).toBe(
      "请先登录后再操作"
    );
  });

  it("保留服务端细化原因，服务端为空时按错误码给中文兜底", () => {
    expect(
      tournamentErrorMessage({
        code: "PRACTICE_LIMIT",
        message: "这个赛事的练习房已经开满了",
      })
    ).toBe("这个赛事的练习房已经开满了");
    expect(tournamentErrorMessage({ code: "PRACTICE_LIMIT", message: "" })).toContain("练习房");
    expect(tournamentErrorMessage({ code: "SEAT_OCCUPIED", message: "" })).toBe(
      "这个席位已经有人了"
    );
    expect(tournamentErrorMessage({ code: "ALREADY_SEATED", message: "" })).toContain("离席");
    expect(tournamentErrorMessage({ code: "SEAT_CHANGED", message: "" })).toContain("换人");
    expect(tournamentErrorMessage({ code: "MATCH_CHANGED", message: "" })).toContain("练习房");
    expect(tournamentErrorMessage({ code: "NODE_NOT_FOUND", message: "" })).toContain("赛程");
    expect(tournamentErrorMessage({ code: "MATCH_NOT_OPEN", message: "" })).toContain("练习房");
    expect(tournamentErrorMessage({ code: "SEAT_NOT_FOUND", message: "" })).toContain("席位");
    expect(tournamentErrorMessage({ code: "MATCH_NOT_FINISHED", message: "" })).toContain("打完");
    expect(tournamentErrorMessage({ code: "MATCH_NOT_PLAYED", message: "" })).toContain("回放");
    expect(tournamentErrorMessage({ code: "AGENTS_NOT_ALLOWED", message: "" })).toContain("Agent");
    expect(tournamentErrorMessage({ code: "INVALID_MESSAGE", message: "bad" })).toBe(
      "填的内容不对，检查一下再试"
    );
  });

  it("正式比赛客户端准入码仍附带下载地址", () => {
    expect(tournamentErrorMessage({ code: "CLIENT_REQUIRED", message: "need client" })).toContain(
      BAKA_CLIENT_DOWNLOAD_URL
    );
  });
});

describe("practiceSourceOf", () => {
  it("赛程场次传场次名和编号，表演赛只传对局编号，严格二选一", () => {
    const title = "胜者组第 1 轮第 1 场";
    expect(practiceSourceOf({ nodeId: "p-u1-0", title, match: { id: "m-1" } })).toEqual({
      nodeId: "p-u1-0",
      title,
    });
    expect(practiceSourceOf({ nodeId: null, title: "开幕表演赛", match: { id: "exh-1" } })).toEqual(
      {
        matchId: "exh-1",
      }
    );
    expect(practiceSourceOf({ nodeId: undefined, title, match: undefined })).toBeNull();
  });

  it("只在多阶段另带阶段标签，主办方已写在标题里的不重复", () => {
    const source = {
      nodeId: "p-f1-0",
      matchId: null,
      title: "总决赛",
      stageName: "淘汰赛",
      exhibition: false,
    };
    expect(practiceSourceName(source, 2)).toEqual({ tag: "淘汰赛", title: "总决赛" });
    expect(practiceSourceName(source, 1).tag).toBeNull();
    expect(practiceSourceName({ ...source, title: "淘汰赛揭幕战" }, 2).tag).toBeNull();
  });
});

describe("practiceStatusText", () => {
  it("按状态与局题号给出准确进度文案", () => {
    expect(practiceStatusText({ status: "waiting", game: 1, question: null })).toBe("等待开题");
    expect(practiceStatusText({ status: "playing", game: 1, question: 3 })).toBe("第 3 题");
    expect(practiceStatusText({ status: "playing", game: 2, question: 4 })).toBe(
      "第 2 局 · 第 4 题"
    );
    expect(practiceStatusText({ status: "paused", game: 1, question: 2 })).toBe("第 2 题 · 已暂停");
    expect(practiceStatusText({ status: "betweenGames", game: 1, question: null })).toBe(
      "第 1 局结束"
    );
    expect(practiceStatusText({ status: "done", game: 2, question: 7 })).toBe("已打完");
  });
});

describe("practiceSeatGroups 与 emptyPracticeSeatIds", () => {
  it("按参赛方分组席位并准确找出空位", () => {
    const base = matchScene("beforeReferee");
    const occupants = base.seats.map((seat, index) =>
      index === 0
        ? { seatId: seat.id, kind: "account" as const, label: "雾切" }
        : index === 2
          ? { seatId: seat.id, kind: "bot" as const }
          : { seatId: seat.id, kind: "empty" as const }
    );
    const match = practiceMatchScene("beforeReferee", {
      occupants,
      patch: { seatId: base.seats[0]!.id },
    });
    const groups = practiceSeatGroups(match);
    expect(groups).toHaveLength(base.entrants.length);
    expect(groups[0]!.occupied).toBe(1);
    expect(groups[0]!.seats[0]).toMatchObject({ mine: true, occupant: { kind: "account" } });
    expect(emptyPracticeSeatIds(match)).toEqual(
      base.seats.filter((_, index) => index !== 0 && index !== 2).map(({ id }) => id)
    );
  });
});
