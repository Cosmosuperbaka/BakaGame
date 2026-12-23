import { describe, expect, it } from "vitest";
import {
  ceeReplayRound,
  fakerReplayRound,
  oldCEEReplayRound,
  oldFakerReplayRound,
  oldSongReplayRound,
  rankedReplay,
  songReplayRound,
} from "@/stories/fixtures/Replay";
import { STORY_PLAYERS } from "@/stories/fixtures/Common";
import { buildCEEReplay, ceeReplayFrame } from "./CEEReplay";
import { buildFakerReplay, fakerReplayFrame } from "./FakerReplay";
import { buildRankedReplay, rankedReplayFrame } from "./RankedReplay";
import { buildSongReplay, songReplayFrame, songReplayScores } from "./SongReplay";

const [, ME, PEACH] = STORY_PLAYERS;
const range = (length: number) => Array.from({ length }, (_, index) => index);

/** 每款游戏从头到尾的每一步。`answers` 是揭晓之前不该出现在画面与刻度里的字。 */
const cases = [
  {
    name: "谁是卧底",
    ...(() => {
      const replay = buildFakerReplay(fakerReplayRound());
      return {
        moments: replay.moments,
        frame: (step: number) =>
          fakerReplayFrame(replay, step, { roomId: "1234", revealed: false }),
        // 白板猜的词里带着「饺子」，那是当时全房看着他打出来的；另一个词没有人说过。
        answers: ["馄饨"],
      };
    })(),
  },
  {
    name: "猜歌",
    ...(() => {
      const replay = buildSongReplay(songReplayRound());
      return {
        moments: replay.moments,
        frame: (step: number) => songReplayFrame(replay, step, false),
        answers: ["月見ソーダ"],
      };
    })(),
  },
];

describe.each(cases)("$name的逐步画面", ({ moments, frame, answers }) => {
  it("跳到任何一步都与一步步走过去一样", () => {
    const steps = range(moments.length + 1);
    const forward = steps.map((step) => JSON.stringify(frame(step)));
    const jumped = [...steps].reverse().map((step) => JSON.stringify(frame(step)));
    expect(jumped.reverse()).toEqual(forward);
    expect(new Set(forward).size).toBeGreaterThan(moments.length / 2);
  });

  it("揭晓之前，画面和刻度都不带答案", () => {
    const labels = moments.map(({ label }) => label).join("\n");
    const seen = range(moments.length)
      .map((step) => JSON.stringify(frame(step)))
      .join("\n");
    for (const answer of answers) {
      expect(labels).not.toContain(answer);
      expect(seen).not.toContain(answer);
      expect(JSON.stringify(frame(moments.length))).toContain(answer);
    }
  });

  it("步骤按时刻排好，最后一步是揭晓", () => {
    const times = moments.map(({ at }) => at);
    expect(times).toEqual([...times].sort((left, right) => left - right));
    expect(moments.at(-1)?.mark).toBe("reveal");
  });
});

describe("末尾没有存全的记录", () => {
  const faker = buildFakerReplay(fakerReplayRound({ omitted: 7 }));
  const song = buildSongReplay(songReplayRound({ omitted: 7 }));
  const cee = buildCEEReplay(ceeReplayRound({ omitted: 7 }));
  it.each([
    [
      "谁是卧底",
      faker.moments,
      (step: number) => fakerReplayFrame(faker, step, { roomId: "", revealed: false }),
    ],
    ["猜歌", song.moments, (step: number) => songReplayFrame(song, step, false)],
    ["猜角色", cee.moments, (step: number) => ceeReplayFrame(cee, step, "")],
  ])("%s：揭晓前停一步说缺了几条，画面留在记下来的最后一刻", (_, moments, frame) => {
    expect(moments.at(-2)).toMatchObject({ label: "后面 7 条没有记下来", mark: "gap" });
    expect(moments.at(-1)?.mark).toBe("reveal");
    expect(frame(moments.length - 1)).toEqual(frame(moments.length - 2));
  });
});

describe("谁是卧底的推导", () => {
  const replay = buildFakerReplay(fakerReplayRound());
  const frameAt = (label: string, revealed = false) =>
    fakerReplayFrame(replay, replay.moments.findIndex((moment) => moment.label === label) + 1, {
      roomId: "1234",
      revealed,
    });

  it("每条发言都认得出刚说完的是谁；一轮刚开始和别的阶段没有这个人", () => {
    const speakers = replay.moments.map((moment, index) => {
      const { speakingId } = fakerReplayFrame(replay, index + 1, { roomId: "", revealed: false });
      const name = replay.round.seats.find(({ id }) => id === speakingId)?.name;
      return { label: moment.label, name };
    });
    const spoken = speakers.filter(({ label }) => /^.+ (发言|平票发言|补充发言)$/.test(label));
    expect(spoken.length).toBeGreaterThan(8);
    for (const { label, name } of spoken) expect(label.startsWith(`${name} `)).toBe(true);
    for (const { name } of speakers.filter((item) => !spoken.includes(item)))
      expect(name).toBeUndefined();
  });

  it("投票先看票型，再看结果；出局的人从那一刻起才出局", () => {
    const out = replay.moments.find(({ mark }) => mark === "out")!;
    const before = frameAt("大家投完了");
    const after = frameAt(out.label);
    const deadIn = (frame: typeof before) =>
      frame.snapshot.players.filter(({ roundStatus }) => roundStatus === "dead").length;
    expect(deadIn(before)).toBe(0);
    expect(after.snapshot.status.phase).toBe("feedback");
    expect(deadIn(after)).toBe(1);
  });

  it("平票之后进入平票投票，候选只有那几个人", () => {
    const { status } = frameAt("平票投票").snapshot;
    expect(status.phase).toBe("tieBreak");
    expect(status.tieBreakCandidateIds).toHaveLength(2);
  });

  it("没到结算不亮身份，看身份时从头就亮", () => {
    const plain = frameAt("第 1 天，开始发言");
    const open = frameAt("第 1 天，开始发言", true);
    expect(JSON.stringify(plain)).not.toContain('"role":"undercover"');
    expect(JSON.stringify(open)).toContain('"role":"undercover"');
  });

  it("总分在结算那一步才落进去", () => {
    const end = fakerReplayFrame(replay, replay.moments.length, { roomId: "", revealed: false });
    const start = fakerReplayFrame(replay, 1, { roomId: "", revealed: false });
    for (const { id, score, total } of replay.round.seats) {
      const scoreIn = (frame: typeof end) =>
        frame.snapshot.players.find((player) => player.id === id)?.score;
      expect(scoreIn(end)).toBe(total);
      expect(scoreIn(start)).toBe(total! - score);
    }
  });

  it("旧记录：没有的总分标成未知，平票候选从平票发言里认出来", () => {
    const old = buildFakerReplay(oldFakerReplayRound());
    const frames = range(old.moments.length + 1).map((step) =>
      fakerReplayFrame(old, step, { roomId: "", revealed: false })
    );
    expect(frames.at(-1)?.unknownScores.size).toBe(old.round.seats.length);
    const tieBreak = frames.find(({ snapshot }) => snapshot.status.tieBreakStage === "vote");
    expect(tieBreak?.snapshot.status.tieBreakCandidateIds).toHaveLength(2);
  });
});

describe("猜歌的推导", () => {
  it("猜中的一条揭晓前不带歌名，看答案或揭晓时补上", () => {
    const replay = buildSongReplay(songReplayRound());
    const step = replay.moments.findIndex(({ mark }) => mark === "hit") + 1;
    expect(songReplayFrame(replay, step, false).attempts.at(-1)).toMatchObject({
      result: "correct",
    });
    expect(songReplayFrame(replay, step, false).attempts.at(-1)?.guessedSong).toBeUndefined();
    expect(songReplayFrame(replay, step, true).attempts.at(-1)?.guessedSong?.title).toBe(
      "月見ソーダ"
    );
  });

  it("旧记录没有次数上限：不替没猜中的人编一个「用尽」或「超时」", () => {
    const replay = buildSongReplay(oldSongReplayRound());
    const { players } = songReplayFrame(replay, replay.moments.length, false);
    expect(players.find(({ id }) => id === ME.id)?.roundMarks).toEqual(["correct"]);
    expect(players.find(({ id }) => id === STORY_PLAYERS[0].id)?.roundMarks).toEqual([]);
  });

  it("得分表按总分排，没有总分时按这一轮排", () => {
    expect(songReplayScores(songReplayRound())[0]).toMatchObject({ playerId: ME.id, score: 9 });
    expect(songReplayScores(oldSongReplayRound())[0].playerId).toBe(ME.id);
  });
});

describe("猜角色的推导", () => {
  const replay = buildCEEReplay(ceeReplayRound());
  const last = replay.moments.length;

  it("每人一张表，出手一次多一行；标记串与对局同一口径", () => {
    const boards = ceeReplayFrame(replay, last, "1234").boards;
    const mine = boards.find(({ id }) => id === ME.id)!;
    expect(mine.marks).toBe("❌💡✔✌");
    expect(mine.attempts).toBe(3);
    expect(boards.find(({ id }) => id === STORY_PLAYERS[0].id)?.marks).toBe("❌🏳️");
    const early = ceeReplayFrame(replay, 2, "1234").boards;
    expect(early.filter(({ picks }) => picks.length)).toHaveLength(1);
    expect(early.find(({ active }) => active)?.id).toBe(ME.id);
  });

  it("刻度里只说猜中，不说猜中的是谁", () => {
    const hit = replay.moments.find(({ mark }) => mark === "hit")!;
    expect(hit.label).toBe(`${ME.name} 猜中了`);
  });

  it("同队共用一张表和一份次数，出题人不在表里", () => {
    const round = ceeReplayRound();
    const team = buildCEEReplay({
      ...round,
      setterId: round.seats[0].id,
      seats: round.seats.map((seat) => ({
        ...seat,
        team: seat.id === ME.id || seat.id === PEACH.id ? 1 : null,
      })),
    });
    const { boards } = ceeReplayFrame(team, team.moments.length, "");
    expect(boards.map(({ name }) => name)).toEqual(["1 队", STORY_PLAYERS[3].name]);
    expect(boards[0].attempts).toBe(5);
  });

  it("旧记录只有名字：每一步都能画，没有反馈的出手给 null", () => {
    const old = buildCEEReplay(oldCEEReplayRound());
    const { picks } = ceeReplayFrame(old, old.moments.length, "");
    expect(picks.every(({ guess, name }) => guess === null && name.length > 0)).toBe(true);
  });
});

describe("排位的推导", () => {
  const plan = buildRankedReplay(rankedReplay());
  const at = (game: number, step: number) => rankedReplayFrame(plan, game, step);

  it("双方的出手按先后并成一条线，比分在揭晓那一步才变", () => {
    for (const { steps } of plan.chapters) {
      const times = steps!.map((step) => step.at);
      expect(times).toEqual([...times].sort((left, right) => left - right));
    }
    const last = plan.chapters[0].steps!.length;
    expect(at(0, last - 1).series.opponent.points).toBe(0);
    expect(at(0, last).series.opponent.points).toBe(1);
    expect(at(0, last).series.phase).toBe("intermission");
    expect(at(1, 0).series.opponent.points).toBe(1);
  });

  it("进了加时，次数上限跟着加；没进的一局不加", () => {
    const overtime = plan.chapters.findIndex(({ steps }) =>
      steps!.some(({ label }) => label.startsWith("进入加时"))
    );
    expect(overtime).toBeGreaterThanOrEqual(0);
    const end = plan.chapters[overtime].steps!.length - 1;
    expect(at(overtime, 1).series.self.allowance).toBe(10);
    expect(at(overtime, end).series.self.allowance).toBe(12);
    expect(at(0, plan.chapters[0].steps!.length).series.self.allowance).toBe(10);
  });

  it("整场放完时的比分就是记录里的比分", () => {
    const game = plan.games.length - 1;
    const { series } = at(game, plan.chapters[game].steps!.length);
    expect([series.self.points, series.opponent.points]).toEqual([
      plan.replay.self.points,
      plan.replay.opponent.points,
    ]);
    expect(series.phase).toBe("settled");
  });
});
