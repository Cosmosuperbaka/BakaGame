import { describe, expect, it } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { crowded, matchScene, practiceMatchScene } from "@/stories/fixtures/CEETournament";
import {
  absenceText,
  clueColumns,
  guessEntry,
  haltedMatch,
  liveNotice,
  liveSides,
  motionEndText,
  nextRuling,
  noGuessText,
  noShowText,
  overdueText,
  questionResult,
  rankCut,
  rulingEntryText,
  rulingText,
  signersText,
  spokenText,
} from "./Live";
import { formatTournamentMoment } from "./Time";

const NOW = Date.UTC(2026, 11, 26, 6);
const duel = (patch: Partial<CEETournamentMatchView> = {}): CEETournamentMatchView => ({
  ...matchScene("settled", NOW),
  ...patch,
});
const brawl = (patch: Partial<CEETournamentMatchView> = {}): CEETournamentMatchView => ({
  ...matchScene("brawl", NOW),
  ...patch,
});
const idsOf = (match: CEETournamentMatchView) => match.entrants.map(({ id }) => id);
const nameOf = (match: CEETournamentMatchView, index: number) => match.entrants[index]!.name;
const finished = (
  match: CEETournamentMatchView,
  ranking: string[][],
  note = ""
): CEETournamentMatchView => ({
  ...match,
  result: {
    ranking,
    reason: note ? "awarded" : "played",
    wins: [],
    games: [],
    note,
    completed: true,
    endedAt: 0,
  },
});

describe("比分板的每一行", () => {
  it("一对一不换位置，落后的一方也留在原处", () => {
    const match = duel();
    const [left, right] = match.board.rows;
    const behind = {
      ...match.board,
      rows: [
        { ...left!, score: 3, rank: 2 },
        { ...right!, score: 9, rank: 1 },
      ],
    };
    expect(liveSides({ ...match, board: behind }).map(({ entrantId }) => entrantId)).toEqual(
      idsOf(match)
    );
  });

  it("混战按此刻的名次排；有了赛果按赛果排，不看总分", () => {
    const match = brawl();
    const ids = idsOf(match);
    const rows = match.board.rows.map((row, index) => ({ ...row, rank: ids.length - index }));
    const playing = { ...match, board: { ...match.board, rows } };
    expect(liveSides(playing).map(({ entrantId }) => entrantId)).toEqual([...ids].reverse());
    const ranking = [[ids[2]!], [ids[0]!, ids[1]!], [ids[3]!]];
    const sides = liveSides(finished(playing, ranking));
    expect(sides.map(({ rank }) => rank)).toEqual([1, 2, 2, 4]);
    expect(sides[0]!.entrantId).toBe(ids[2]);
  });

  it("名次线以内的算胜；没有名次线的混战不分胜负", () => {
    const match = brawl();
    const ranking = idsOf(match).map((id) => [id]);
    const two = { ...match, board: { ...match.board, cuts: [2] } };
    expect(liveSides(finished(two, ranking)).map(({ won }) => won)).toEqual([
      true,
      true,
      false,
      false,
    ]);
    const none = { ...match, board: { ...match.board, cuts: [] } };
    expect(liveSides(finished(none, ranking)).every(({ won }) => won === null)).toBe(true);
    expect(liveSides(two).every(({ won }) => won === null)).toBe(true);
  });

  it("名次线画在胜出的最后一名下面；并列跨过线的，画到这几方之后并写明", () => {
    const scored = (scores: number[], cuts: number[]) => {
      const match = crowded(matchScene("clock", NOW), scores.length);
      const ranked = {
        ...match,
        board: {
          ...match.board,
          cuts,
          rows: match.board.rows.map((row, index) => ({
            ...row,
            score: scores[index]!,
            rank: 1 + scores.filter((score) => score > scores[index]!).length,
          })),
        },
      };
      return rankCut(liveSides(ranked), ranked);
    };
    expect(scored([9, 7, 5, 3], [1])).toEqual({ after: 1, text: "第一名获胜" });
    expect(scored([9, 7, 5, 3], [2])).toEqual({ after: 2, text: "前 2 名胜出" });
    expect(scored([9, 7, 7, 3], [2])).toEqual({ after: 3, text: "前 2 名胜出 · 2 方并列第 2" });
    expect(scored([0, 0, 0, 0], [1])).toEqual({ after: 4, text: "第一名获胜 · 4 方并列第 1" });
    expect(scored([9, 7, 5, 3], [])).toBeNull();

    const makeMatch = (
      scores: number[],
      questions: number,
      patch: Partial<CEETournamentMatchView> = {}
    ): CEETournamentMatchView => {
      const base = crowded(matchScene("clock", NOW), scores.length);
      return {
        ...base,
        ...patch,
        board: {
          ...base.board,
          cuts: [1],
          questions,
          rows: base.board.rows.map((row, index) => ({
            ...row,
            score: scores[index]!,
            rank: 1 + scores.filter((score) => score > scores[index]!).length,
          })),
        },
      };
    };
    // 还没开打（无论是否带开局分）都不画名次线。
    const unstartedZero = makeMatch([0, 0, 0], 0, { question: null, result: null });
    expect(rankCut(liveSides(unstartedZero), unstartedZero)).toBeNull();
    const unstartedHead = makeMatch([10, 0, 0], 0, { question: null, result: null });
    expect(rankCut(liveSides(unstartedHead), unstartedHead)).toBeNull();

    // 首题作答中尚未结算：全 0 分不画，带开局分时正常画。
    const firstZero = makeMatch([0, 0, 0], 0, { result: null });
    expect(rankCut(liveSides(firstZero), firstZero)).toBeNull();
    const firstHead = makeMatch([10, 0, 0], 0, { result: null });
    expect(rankCut(liveSides(firstHead), firstHead)).toEqual({ after: 1, text: "第一名获胜" });

    // 未开题直接裁定仍有赛果，照常画名次线。
    const awarded = finished(
      makeMatch([0, 0, 0], 0, { question: null }),
      makeMatch([0, 0, 0], 0).entrants.map(({ id }) => [id]),
      "弃赛"
    );
    expect(rankCut(liveSides(awarded), awarded)).toEqual({ after: 1, text: "第一名获胜" });
  });

  it("只在比赛中点名掉线的人，整方都不在时只写队名", () => {
    const match = duel();
    const [first, second] = idsOf(match);
    const seats = match.seats.map((seat, index) => ({
      ...seat,
      online: seat.entrantId === first ? index !== 0 : false,
    }));
    const sides = liveSides({ ...match, seats });
    expect(sides[0]!.absent).toEqual([seats[0]!.label]);
    expect(sides[1]!.absent).toEqual([nameOf(match, 1)]);
    expect(sides.map(({ present }) => present)).toEqual([1, 0]);
    expect(sides.map(({ size }) => size)).toEqual([2, 2]);
    expect(liveSides({ ...match, seats, question: null })[1]!.absent).toEqual([]);
    expect(
      liveSides(finished({ ...match, seats }, [[first!], [second!]])).flatMap(
        ({ absent }) => absent
      )
    ).toEqual([]);
  });

  it("练习房的空席位不算不在场，坐着的人掉线才点名", () => {
    const base = duel();
    const seats = base.seats.map((seat) => ({ ...seat, online: false }));
    const held = seats[0]!;
    const practice = (kept: string | null) =>
      practiceMatchScene(
        "settled",
        {
          patch: { seats },
          occupants: seats.map(({ id, label }) =>
            id === kept ? { seatId: id, kind: "account", label } : { seatId: id, kind: "empty" }
          ),
        },
        NOW
      );
    const absentOf = (match: CEETournamentMatchView) =>
      liveSides(match).flatMap(({ absent }) => absent);

    expect(absentOf(practice(null))).toEqual([]);
    expect(liveSides(practice(null)).map(({ present }) => present)).toEqual([0, 0]);
    expect(absenceText(practice(null))).toBeNull();
    expect(absentOf(practice(held.id))).toEqual([held.label]);
    expect(absenceText(practice(held.id))).not.toBeNull();
  });

  it("个人参赛的不把自己再列成成员；自己那一方标出来", () => {
    const match = brawl();
    const seat = match.seats[0]!;
    const sides = liveSides({ ...match, seatId: seat.id });
    expect(sides.every(({ members }) => !members.length)).toBe(true);
    expect(sides.filter(({ own }) => own).map(({ entrantId }) => entrantId)).toEqual([
      seat.entrantId,
    ]);
    expect(liveSides(duel())[0]!.members.length).toBeGreaterThan(1);
  });
});

describe("此刻在等什么", () => {
  it("正在答题又没有别的事时不说话", () => {
    expect(liveNotice(brawl())).toBeNull();
  });

  it("赛果先于一切；名次线后面有几方胜出就写几方，裁定的带上原因", () => {
    const match = duel();
    const [first, second] = idsOf(match);
    expect(liveNotice(finished(match, [[second!], [first!]]))?.text).toBe(
      `${nameOf(match, 1)} 获胜`
    );
    expect(liveNotice(finished(match, [[first!], [second!]], "对手没有到场"))?.text).toBe(
      `${nameOf(match, 0)} 获胜（裁定：对手没有到场）`
    );
    const many = brawl();
    const ranking = idsOf(many).map((id) => [id]);
    const two = { ...many, board: { ...many.board, cuts: [2] } };
    expect(liveNotice(finished(two, ranking))?.text).toBe(
      `${nameOf(many, 0)}、${nameOf(many, 1)} 胜出`
    );
    const none = { ...many, board: { ...many.board, cuts: [] } };
    expect(liveNotice(finished(none, ranking))?.text).toBe(`${nameOf(many, 0)} 拿下第一`);
  });

  it("暂停写明在等谁，点了继续后读秒", () => {
    const paused = duel({ pause: { resumeAt: null }, waitingFor: ["阿绫", "小岚"] });
    expect(liveNotice(paused)).toEqual({
      tone: "warning",
      text: "比赛暂停，等阿绫、小岚回来",
      next: null,
      countdown: null,
    });
    expect(liveNotice(duel({ pause: { resumeAt: null } }))?.text).toBe("比赛暂停，等裁判继续");
    expect(liveNotice(duel({ pause: { resumeAt: null }, deliberating: true }))?.text).toBe(
      "比赛暂停，裁判正在商量"
    );
    expect(liveNotice(duel({ pause: { resumeAt: NOW + 3000 } }))?.countdown).toEqual({
      label: "继续",
      at: NOW + 3000,
    });
  });

  it("没到时间写什么时候开始，到时没打完写在等谁", () => {
    expect(liveNotice(duel({ phase: "before" }))?.countdown?.label).toBe("开始");
    expect(liveNotice(duel({ phase: "closed" }))?.text).toBe("到时没有分出胜负，等主办方裁定");
    expect(liveNotice(brawl({ phase: "draining" }))?.text).toBe("已到结束时间，打完这一题为止");
  });

  it("第一题之前：自动开题的等人到齐，否则等裁判", () => {
    const { rules } = duel();
    const auto = { ...rules, flow: { ...rules.flow, autoStart: true } };
    const manual = { ...rules, flow: { ...rules.flow, autoStart: false } };
    const opening = { question: null, autoStartAt: null };
    expect(liveNotice(duel({ ...opening, rules: manual }))?.text).toBe("等裁判开始第 1 题");
    expect(liveNotice(duel({ ...opening, rules: auto }))?.text).toBe("人到齐后自动开始第 1 题");
    expect(liveNotice(duel({ ...opening, rules: manual, deliberating: true }))?.text).toBe(
      "裁判正在商量"
    );
    expect(liveNotice(duel({ ...opening, rules: auto, autoStartAt: NOW + 9000 }))).toEqual({
      tone: "info",
      text: "各方已到场",
      next: null,
      countdown: { label: "开始第 1 题", at: NOW + 9000 },
    });
  });

  it("过了预定时刻还没开始：写原定几点、过了多久", () => {
    const match = matchScene("before", NOW);
    const after = (minutes: number) => overdueText(match, match.startAt + minutes * 60_000);
    expect(after(-5)).toBeNull();
    expect(after(0.9)).toBeNull();
    expect(after(6)).toMatch(/^原定.* \d{2}:\d{2}，已经过了 6 分钟$/);
    expect(after(60)).toMatch(/已经过了 1 小时$/);
    expect(after(125)).toMatch(/已经过了 2 小时 5 分钟$/);
  });

  it("第一题之前先说自己到场没有，再说在等谁到；一直不来会怎样按能不能直接开题写", () => {
    const base = matchScene("before", NOW);
    const [first, second] = idsOf(base);
    const away = (id: string) =>
      base.seats.map((seat) => ({ ...seat, online: seat.entrantId !== id }));
    const seated = { ...base, seatId: base.seats.find((seat) => seat.entrantId === first)!.id };
    expect(liveNotice({ ...seated, seats: away(first!) })).toMatchObject({
      tone: "warning",
      text: "你还没到场",
    });
    const waiting = { ...seated, seats: away(second!) };
    expect(liveNotice(waiting)?.text).toBe(`等${nameOf(base, 1)}到场`);
    expect(noShowText(waiting)).toContain("继续等，还是判弃赛");
    const { rules } = waiting;
    const loose = { ...rules, flow: { ...rules.flow, pauseOnDisconnect: false } };
    expect(liveNotice({ ...waiting, rules: loose })).toMatchObject({
      text: `${nameOf(base, 1)}还没到场`,
      next: "等裁判开始第 1 题",
    });
    expect(noShowText({ ...waiting, rules: loose })).toContain("不等人直接开题");
    expect(noShowText(seated)).toBeNull();
    expect(
      liveNotice({ ...seated, phase: "before", seats: away(first!), startAt: NOW + 60_000 })
    ).toMatchObject({ next: "你还没到场", countdown: { label: "开始" } });
  });

  it("一题结束后：先说结果再说在等什么；作废写原因，答案没公开写在等导播", () => {
    const match = duel({ autoStartAt: NOW + 8000 });
    const question = match.question!;
    const { number } = question;
    const [left, right] = [nameOf(match, 0), nameOf(match, 1)];
    // 一方的话是一段，换行只在两方之间；念出来仍是一整句。
    expect(spokenText({ lead: "第 4 题：", sides: ["甲第 6 次猜中 +3", "乙没猜中"] })).toBe(
      "第 4 题：甲第 6 次猜中 +3，乙没猜中"
    );
    const result = {
      lead: `第 ${number} 题：`,
      sides: [left, right].map(
        (name) =>
          expect.stringMatching(new RegExp(`^${name}(第 \\d+ 次猜中 \\+3|没猜中)$`)) as string
      ),
    };
    expect(liveNotice(match)).toEqual({
      tone: "info",
      text: result,
      next: null,
      countdown: { label: `开始第 ${number + 1} 题`, at: NOW + 8000 },
    });
    expect(
      liveNotice({ ...match, question: { ...question, phase: "voided", voidNote: "资料有误" } })
    ).toMatchObject({ tone: "warning", text: `第 ${number} 题作废：资料有误` });
    expect(liveNotice({ ...match, question: { ...question, answer: null } })).toMatchObject({
      text: result,
      next: "等导播公布答案",
    });
    const quiet = { ...match, autoStartAt: null };
    expect(liveNotice(quiet)?.next).toBe(`等裁判开始第 ${number + 1} 题`);
    expect(liveNotice({ ...quiet, deliberating: true })?.next).toBe("裁判正在商量");
    expect(liveNotice({ ...quiet, waitingFor: ["阿绫"] })?.next).toBe("等阿绫回来");
    // 回放里没有人在等，也没有倒计时。
    expect(liveNotice(match, { replay: true })).toMatchObject({ next: null, countdown: null });
  });

  it("一局结束写谁赢了、打到几比几，有加时补上加时的；开了下一局就不再挂着上一题", () => {
    const scene = matchScene("betweenGames", NOW);
    const [left, right] = scene.board.rows;
    const ended = (scores: [number, number], extras: [number, number] | [null, null]) => [
      { ...left!, rank: 2, wins: 0, score: scores[0], extra: extras[0] },
      { ...right!, rank: 1, wins: 1, score: scores[1], extra: extras[1] },
    ];
    const match = { ...scene, board: { ...scene.board, rows: ended([9, 9], [1, 4]) } };
    const name = nameOf(match, 1);
    expect(liveNotice(match)).toMatchObject({
      // 左右和比分板一致：输的在左边，他的分也写在左边。
      text: `第 1 局 ${name}胜，10 : 13（加时 1 : 4）`,
      next: "等裁判开始第 2 局",
    });
    const rows = ended([3, 6], [null, null]);
    expect(liveNotice({ ...match, board: { ...match.board, rows } })?.text).toBe(
      `第 1 局 ${name}胜，3 : 6`
    );
    const fresh = { ...match.board, game: 2, betweenGames: false, questions: 0 };
    expect(
      liveNotice({ ...match, board: { ...fresh, phase: "regulation" as const } })
    ).toMatchObject({
      text: "第 2 局",
      next: `等裁判开始第 ${match.question!.number + 1} 题`,
    });
  });

  it("从正赛进去写进入加时，加时里又打平写继续加时", () => {
    const match = duel();
    const board = { ...match.board, phase: "overtime" as const };
    const question = match.question!;
    const start = `等裁判开始第 ${question.number + 1} 题`;
    expect(liveNotice({ ...match, board })?.next).toBe(`进入加时，${start}`);
    expect(liveNotice({ ...match, board, question: { ...question, overtime: true } })?.next).toBe(
      `继续加时，${start}`
    );
  });

  it("每题的结果：没有人猜中、超时没猜、同系列都说得清；混战只说猜中的，多了只报数", () => {
    const match = duel();
    const ids = idsOf(match);
    const [left, right] = [nameOf(match, 0), nameOf(match, 1)];
    type Outcomes = NonNullable<CEETournamentMatchView["question"]>["outcomes"];
    const settled = (view: CEETournamentMatchView, outcomes: Outcomes) =>
      spokenText(
        questionResult({
          ...view,
          question: { ...view.question!, phase: "settled", number: 3, outcomes },
        })!
      );
    const exact = (entrantId: string, attempt = 2) =>
      ({ entrantId, kind: "exact", attempt, gain: 3 }) as const;
    const other = (entrantId: string, kind: "franchise" | "miss" | "idle") => ({
      entrantId,
      kind,
      attempt: null,
      gain: kind === "franchise" ? 1 : 0,
    });
    expect(settled(match, [exact(ids[0]!), other(ids[1]!, "miss")])).toBe(
      `第 3 题：${left}第 2 次猜中 +3，${right}没猜中`
    );
    expect(settled(match, [other(ids[0]!, "franchise"), other(ids[1]!, "idle")])).toBe(
      `第 3 题：${left}猜到同系列 +1，${right}超时没猜`
    );
    expect(settled(match, [other(ids[0]!, "miss"), other(ids[1]!, "idle")])).toBe(
      "第 3 题：没有人猜中"
    );
    expect(settled(match, [{ ...exact(ids[0]!), gain: 0 }, other(ids[1]!, "miss")])).toBe(
      `第 3 题：${left}第 2 次猜中，${right}没猜中`
    );

    const many = brawl();
    const [a, b, c, d] = idsOf(many) as [string, string, string, string];
    expect(settled(many, [exact(a), exact(b), other(c, "miss"), other(d, "idle")])).toBe(
      `第 3 题：${nameOf(many, 0)}、${nameOf(many, 1)}猜中 +3`
    );
    expect(settled(many, [exact(a), exact(b), exact(c), other(d, "miss")])).toBe(
      "第 3 题：3 方猜中 +3"
    );
    expect(settled(many, [other(a, "franchise"), other(b, "miss")])).toBe(
      `第 3 题：没有人猜中，${nameOf(many, 0)}猜到同系列 +1`
    );
    expect(questionResult(many)).toBeNull();
  });

  it("名次线上打平时点名还在争的几方", () => {
    const match = brawl();
    const settled = { ...match.question!, phase: "settled" as const };
    const rows = match.board.rows.map((row, index) => ({ ...row, benched: index > 1 }));
    const tied = { ...match, board: { ...match.board, phase: "overtime" as const, rows } };
    const text = liveNotice({ ...tied, question: settled })?.next;
    expect(text).toContain(`${nameOf(match, 0)}、${nameOf(match, 1)} 打平`);
    expect(text).not.toContain(nameOf(match, 2));
    expect(liveNotice({ ...tied, question: { ...settled, overtime: true } })?.next).toContain(
      "还没分出先后"
    );
  });
});

describe("断线停住", () => {
  const at = NOW + 5_000;

  it("所有计时停在断线那一刻，也不能再猜", () => {
    const match = matchScene("player", NOW);
    const clock = { limitMs: 600_000, usedMs: 10_000, runningSince: NOW };
    const halted = haltedMatch(
      {
        ...match,
        autoStartAt: at + 3_000,
        pause: { resumeAt: at + 3_000 },
        entrants: match.entrants.map((entrant, index) => ({
          ...entrant,
          deadlineAt: index ? at - 1_000 : at + 12_000,
          remainingMs: null,
        })),
        board: { ...match.board, clock },
        actions: { ...match.actions, guess: true },
      },
      at
    );
    expect(halted).toMatchObject({
      autoStartAt: null,
      pause: { resumeAt: null },
      entrants: [
        { deadlineAt: null, remainingMs: 12_000 },
        { deadlineAt: null, remainingMs: 0 },
      ],
      board: { clock: { usedMs: 15_000, runningSince: null } },
      actions: { guess: false },
    });
  });

  it("约好掉线也不停的，选手那边的计时照走，只是不能再猜；来看的人照旧停住", () => {
    const match = matchScene("player", NOW);
    const strict = {
      ...match,
      autoStartAt: at + 3_000,
      pause: { resumeAt: at + 3_000 },
      rules: { ...match.rules, flow: { ...match.rules.flow, pauseOnDisconnect: false } },
      actions: { ...match.actions, guess: true },
    };
    expect(haltedMatch(strict, at)).toEqual({
      ...strict,
      autoStartAt: null,
      actions: { ...strict.actions, guess: false },
    });
    expect(haltedMatch({ ...strict, seatId: null }, at)).toMatchObject({
      pause: { resumeAt: null },
      entrants: strict.entrants.map(() => ({ deadlineAt: null })),
    });
  });

  it("本来就停着的计时不动", () => {
    const paused = matchScene("paused", NOW);
    const halted = haltedMatch(paused, at);
    expect(halted.entrants).toEqual(paused.entrants);
    expect(halted.board).toEqual(paused.board);
  });

  it("状态条换成断线说明：来看的人还写画面停在几点，选手不写", () => {
    const loss = { at, text: "和服务器断开了，正在重连" };
    expect(liveNotice(brawl(), { loss })).toEqual({
      tone: "warning",
      text: loss.text,
      next: `画面停在 ${formatTournamentMoment(at)}`,
      countdown: null,
    });
    expect(liveNotice(matchScene("player", NOW), { loss })?.next).toBeNull();
    expect(formatTournamentMoment(Date.UTC(2026, 11, 26, 4, 31, 5), "Asia/Shanghai")).toBe(
      "12:31:05"
    );
  });
});

describe("作答表空着时怎么说", () => {
  const match = matchScene("player", NOW);
  const own = match.seats.find(({ id }) => id === match.seatId)!.entrantId;
  const other = match.entrants.find(({ id }) => id !== own)!.id;
  const over = { ...match, question: { ...match.question!, phase: "settled" as const } };

  it("自己没猜说自己没猜；对手的说清打完整场才公开，答题中也不说成没猜", () => {
    expect(noGuessText(match, own)).toBeNull();
    expect(noGuessText(over, own)).toBe("你们这一题没有猜");
    const solo = { ...over, seats: over.seats.filter(({ id }) => id === match.seatId) };
    expect(noGuessText(solo, own)).toBe("你这一题没有猜");
    for (const view of [match, over])
      expect(noGuessText(view, other)).toBe("对手猜了什么，打完整场才公开");
  });

  it("来看的人看得到各方的作答，空着就是没猜", () => {
    expect(noGuessText(duel(), other)).toBe("这一题没有猜");
    expect(noGuessText(duel())).toBe("这一题没有人作答");
    expect(noGuessText(brawl())).toBeNull();
  });
});

describe("猜测怎样进表", () => {
  it("只出放行的列；登场年份一项管两格", () => {
    expect(clueColumns(["gender", "year"])).toEqual({
      fields: expect.arrayContaining(["gender", "latestAppearance", "earliestAppearance"]),
      tags: false,
    });
    expect(clueColumns(["gender", "year"]).fields).toHaveLength(3);
    expect(clueColumns(["voiceActors"])).toEqual({ fields: [], tags: true });
  });

  it("混在一张表里时写明是哪一队的，个人参赛的不重复写名字", () => {
    const guess = duel().question!.guesses[0]!;
    expect(guessEntry(guess).playerName).toBe(guess.playerName);
    expect(guessEntry(guess, "黑猫电台").playerName).toBe(`黑猫电台 · ${guess.playerName}`);
    expect(guessEntry(guess, guess.playerName).playerName).toBe(guess.playerName);
  });

  it("猜到已锁系列的标出来，比同系列优先", () => {
    const guess = duel().question!.guesses[0]!;
    expect(guessEntry({ ...guess, banned: true, franchise: true }).mark).toBe("系列已锁");
    expect(guessEntry({ ...guess, banned: false, franchise: true }).mark).toBe("同系列");
    expect(guessEntry({ ...guess, banned: false, franchise: null }).mark).toBeNull();
  });
});

describe("裁决的说法", () => {
  it("每一种都写成一个动作", () => {
    const match = duel();
    const [first, second] = idsOf(match);
    const texts = [
      rulingText(match, { kind: "start", number: 5, force: false }),
      rulingText(match, { kind: "start", number: 5, force: true }),
      rulingText(match, { kind: "void", number: 4, note: "资料有误" }),
      rulingText(match, { kind: "resume", force: false }),
      rulingText(match, { kind: "resetBans", number: 4 }),
      rulingText(match, { kind: "nextGame", game: 2 }),
      rulingText(match, { kind: "award", ranking: [[second!], [first!]], note: "弃权" }),
    ];
    expect(texts).toEqual([
      "开始第 5 题",
      "不等没到的人，开始第 5 题",
      "作废第 4 题",
      "继续比赛",
      "清空已锁的系列",
      "开始第 2 局",
      `判 ${nameOf(match, 1)} 获胜`,
    ]);
    const many = brawl();
    const ranking = idsOf(many).map((id) => [id]);
    expect(rulingText(many, { kind: "award", ranking, note: "到点" })).toContain("的名次结束比赛");
  });

  it("没能生效时写明原因与是谁", () => {
    expect(motionEndText({ reason: "rejected", by: "阿树" })).toBe("阿树不同意");
    expect(motionEndText({ reason: "withdrawn", by: "小岚" })).toBe("小岚撤回了");
    expect(motionEndText({ reason: "expired", by: null })).toBe("过了时限没有都同意");
  });
});

describe("裁判记录的说法", () => {
  const entry = { number: null, ranking: null };

  it("写成已经发生的事；裁定点名胜者，改判另有说法", () => {
    const match = duel();
    const [first, second] = idsOf(match);
    const ranking = [[second!], [first!]];
    expect([
      rulingEntryText(match, { ...entry, kind: "void", number: 4 }),
      rulingEntryText(match, { ...entry, kind: "start", number: 5 }),
      rulingEntryText(match, { ...entry, kind: "resume", number: 5 }),
      rulingEntryText(match, { ...entry, kind: "resetBans", number: 5 }),
      rulingEntryText(match, { ...entry, kind: "award", ranking }),
      rulingEntryText(match, { ...entry, kind: "reaward", ranking }),
    ]).toEqual([
      "第 4 题作废",
      "没等人到齐，开了第 5 题",
      "没等人回来，继续第 5 题",
      "第 5 题之后，清空已锁的系列",
      `裁定 ${nameOf(match, 1)} 获胜`,
      `改判 ${nameOf(match, 1)} 获胜`,
    ]);
  });

  it("混战按次序写出名次", () => {
    const match = brawl();
    const ranking = idsOf(match).map((id) => [id]);
    const text = rulingEntryText(match, { ...entry, kind: "award", ranking });
    expect(text).toMatch(new RegExp(`^裁定名次：${nameOf(match, 0)}、${nameOf(match, 1)}、`));
  });

  it("几个人一起定的写明是谁提的；自动的说自动，不给看的什么都不写", () => {
    expect(signersText(["小岚"])).toBe("小岚 决定");
    expect(signersText(["小岚", "阿树", "周末"])).toBe("小岚 提出，阿树、周末 同意");
    expect(signersText([])).toBe("自动");
    expect(signersText(null)).toBeNull();
  });
});

describe("裁判接下来要按的那一个", () => {
  it("平常是开下一题，第一题之前就是第 1 题", () => {
    const match = duel();
    const { number } = match.question!;
    expect(nextRuling(match)).toEqual({ kind: "start", number: number + 1, force: false });
    expect(nextRuling({ ...match, question: null })).toMatchObject({ kind: "start", number: 1 });
  });

  it("一局打完先开下一局；暂停着时先继续，不管打到哪", () => {
    const match = duel();
    const board = { ...match.board, game: 2, betweenGames: true };
    expect(nextRuling({ ...match, board })).toEqual({ kind: "nextGame", game: 3 });
    expect(nextRuling({ ...match, board, pause: { resumeAt: null } })).toEqual({
      kind: "resume",
      force: false,
    });
  });
});

it("不等没回来的人：限时的说计时照走、照样扣次数，不限时的说会一直等，缺的是导播就不说", () => {
  const match = duel();
  const at = (timeLimit: number, seats: CEETournamentMatchView["seats"]) =>
    absenceText({
      seats,
      rules: { ...match.rules, settings: { ...match.rules.settings, timeLimit } },
      practice: null,
    });
  const [first, second] = match.entrants;
  const seat = (entrantId: string, online: boolean) => ({ ...match.seats[0]!, entrantId, online });
  const solo = [seat(first!.id, false), seat(second!.id, true)];
  expect(at(60, solo)).toBe("没回来的人计时照走，到时没猜照样扣次数。");
  expect(at(60, [...solo, seat(first!.id, true)])).toContain("整队都不在的，每次到时扣一次");
  expect(at(0, solo)).toContain("只能作废");
  expect(at(60, [seat(first!.id, true), seat(second!.id, true)])).toBeNull();
});
