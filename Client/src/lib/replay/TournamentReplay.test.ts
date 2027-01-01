import { createElement } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router";
import { describe, expect, it } from "vitest";
import { CEETournamentReplayStage } from "@/components/cee/tournament/replay/CEETournamentReplayStage";
import { replayScene } from "@/stories/fixtures/CEETournament";
import {
  arrangeTournamentQuestion,
  tournamentChapters,
  tournamentReplayFrame,
} from "./TournamentReplay";

const duel = replayScene("duel");
const brawl = replayScene("brawl");
const arranged = ({ log, questions }: typeof duel) =>
  questions.map((question) => arrangeTournamentQuestion(log, question));
const lastStep = ({ steps }: ReturnType<typeof arrangeTournamentQuestion>) => steps.length;

describe("锦标赛回放", () => {
  it("一题一章：备注写第几局与开题前的比分，作废的写明", () => {
    const chapters = tournamentChapters(duel.log, () => null);
    expect(chapters.map(({ label }) => label).slice(0, 2)).toEqual(["第 1 题", "第 2 题"]);
    expect(chapters[0]!.note).toBe("第 1 局 · 0 : 0");
    expect(chapters[2]!.note).toMatch(/不计分$/);
    expect(chapters[0]!.steps).toBeNull();
  });

  it("每一步都不提前写出答案；猜中的那一次在揭晓前不摆出来", () => {
    for (const scene of [duel, brawl])
      for (const question of arranged(scene)) {
        const { answer } = question.log.question;
        const names = [answer!.name, answer!.nameCn].filter((name) => name !== "");
        for (const { label } of question.steps)
          for (const name of names) expect(label).not.toContain(name);
        const before = tournamentReplayFrame(scene.log, question, lastStep(question) - 1, false);
        expect(before.question!.answer).toBeNull();
        // 结果写着谁第几次猜中，揭晓之前不能带出来；揭晓那一步才有。
        expect(before.question!.outcomes).toEqual([]);
        const over = tournamentReplayFrame(scene.log, question, lastStep(question) + 1, false);
        expect(over.question!.outcomes).toEqual(question.log.question.outcomes);
        for (const guess of before.question!.guesses)
          expect(guess.character === null).toBe(question.log.sealed.includes(guess.id));
        const shown = tournamentReplayFrame(scene.log, question, lastStep(question) - 1, true);
        expect(shown.question!.answer).toEqual(answer);
        expect(shown.question!.guesses.every(({ character }) => character !== null)).toBe(true);
      }
  });

  it("回放的每一帧都丢弃裁判核题资料，揭晓只用公开答案", () => {
    const first = arranged(duel)[0]!;
    const question = first.log.question;
    const refereeAnswer = { ...question.answer!, nameCn: "仅供裁判核题的资料" };
    const chapter = { ...first, log: { ...first.log, question: { ...question, refereeAnswer } } };
    for (const step of [1, lastStep(first)]) {
      for (const revealed of [false, true]) {
        const frame = tournamentReplayFrame(duel.log, chapter, step, revealed);
        expect(JSON.stringify(frame)).not.toContain(refereeAnswer.nameCn);
        expect(frame.question).not.toHaveProperty("refereeAnswer");
        expect(frame.question!.answer).toEqual(revealed || step > 1 ? question.answer : null);
      }
    }
  });

  it("作答一条条长出来，次数跟着走，走到最后与打完时一致", () => {
    for (const question of arranged(duel)) {
      const frames = question.steps.map((_, index) =>
        tournamentReplayFrame(duel.log, question, index + 1, true)
      );
      const counts = frames.map((frame) => frame.question!.guesses.length);
      expect(counts[0]).toBe(0);
      expect(counts.every((count, index) => count >= (counts[index - 1] ?? 0))).toBe(true);
      expect(counts.at(-1)).toBe(question.log.question.guesses.length);
      expect(frames[0]!.board.rows).toEqual(question.log.before.board.rows);
      expect(frames.at(-1)!.board.rows).toEqual(question.log.after.board.rows);
      if (question.log.question.phase !== "settled") continue;
      // 揭晓前最后一步的进度，就是结算时各方的进度。
      const progress = (index: number) =>
        frames.at(index)!.entrants.map(({ status, attempts }) => [status, attempts]);
      expect(progress(-2)).toEqual(progress(-1));
    }
  });

  it("暂停的那一步停着，继续之后恢复", () => {
    const [first] = arranged(duel);
    const at = first!.log.steps.findIndex(({ type }) => type === "paused") + 2;
    const pausedAt = (step: number) =>
      tournamentReplayFrame(duel.log, first!, step, false).pause !== null;
    expect([pausedAt(at - 1), pausedAt(at), pausedAt(at + 1)]).toEqual([false, true, false]);
  });

  it("赛果与数据只在最后一题打完时出现，中途不剧透", () => {
    const questions = arranged(duel);
    for (const [index, question] of questions.entries()) {
      const last = index === questions.length - 1;
      const { result, stats } = tournamentReplayFrame(
        duel.log,
        question,
        lastStep(question),
        false
      );
      expect(result !== null).toBe(last);
      expect(stats !== null).toBe(last);
      expect(tournamentReplayFrame(duel.log, question, 1, true).result).toBeNull();
    }
  });

  it("裁判记录跟着放映走：放到那一步才有，这一题之后的不提前写", () => {
    const questions = arranged(duel);
    const { rulings } = duel.log.match;
    const resumed = rulings.findIndex(({ kind }) => kind === "resume");
    const voided = rulings.findIndex(({ kind }) => kind === "void");
    expect([resumed, voided]).toEqual([0, 1]);
    const kindsAt = (index: number, step: number) =>
      tournamentReplayFrame(duel.log, questions[index]!, step, true).rulings.map(
        ({ kind }) => kind
      );
    const first = questions[0]!;
    const at = first.log.steps.findIndex(({ type }) => type === "resumed") + 2;
    expect([kindsAt(0, at - 1), kindsAt(0, at)]).toEqual([[], ["resume"]]);
    const third = questions.findIndex(({ log }) => log.number === rulings[voided]!.number);
    const last = lastStep(questions[third]!);
    expect([kindsAt(third, last - 1), kindsAt(third, last)]).toEqual([
      ["resume"],
      ["resume", "void"],
    ]);
    const ending = questions.length - 1;
    expect(kindsAt(ending, lastStep(questions[ending]!))).toHaveLength(rulings.length);
  });

  it("总计时按步往前走，不含两题之间的空档", () => {
    const [first, second] = arranged(brawl);
    const usedAt = (question: NonNullable<typeof first>, step: number) =>
      tournamentReplayFrame(brawl.log, question, step, false).board.clock!.usedMs;
    expect(usedAt(first!, 1)).toBe(0);
    expect(usedAt(first!, 4)).toBeGreaterThan(usedAt(first!, 3));
    expect(usedAt(first!, 4)).toBe(first!.steps[3]!.at - first!.startedAt);
    expect(usedAt(second!, 1)).toBe(usedAt(first!, lastStep(first!)));
  });

  it("即使源记录包含队聊或全场消息，回放帧也显式清空 chat 且画面绝不渲染聊天", () => {
    const leakyLog = {
      ...duel.log,
      match: {
        ...duel.log.match,
        chat: {
          channel: "all" as const,
          messages: [
            {
              id: "leak-team",
              createdAt: Date.now(),
              channel: "team" as const,
              memberId: "p1",
              label: "选手甲",
              role: "player" as const,
              entrantId: duel.log.match.entrants[0]!.id,
              text: "绝密回放队聊",
            },
            {
              id: "leak-all",
              createdAt: Date.now(),
              channel: "all" as const,
              memberId: "r1",
              label: "小岚",
              role: "referee" as const,
              entrantId: null,
              text: "全场回放公告",
            },
          ],
        },
      },
    };
    const [first] = arranged({ log: leakyLog, questions: duel.questions });
    const frame = tournamentReplayFrame(leakyLog, first!, 2, false);
    expect(frame.chat).toEqual({ channel: null, messages: [] });

    const chapters = tournamentChapters(leakyLog, () => first!.steps);
    render(
      createElement(
        MemoryRouter,
        null,
        createElement(CEETournamentReplayStage, {
          view: {
            chapter: chapters[0]!,
            index: 0,
            step: 2,
            revealed: false,
            running: false,
          },
          log: leakyLog,
          number: first!.log.number,
          question: first!,
          onLeave: () => {},
        })
      )
    );
    expect(screen.queryByRole("region", { name: "对局聊天" })).toBeNull();
    expect(screen.queryByText("绝密回放队聊")).toBeNull();
    expect(screen.queryByText("全场回放公告")).toBeNull();
  });
});
