import { describe, expect, it } from "vitest";
import { tournamentScene, type TournamentMoment } from "@/stories/fixtures/CEETournament";
import { nextDrawAt, tournamentChecklist } from "./Checklist";
import { tournamentManagePath, tournamentPath } from "./Labels";

const scene = (moment: TournamentMoment) => tournamentScene(moment, "manager").view;
const keys = (view: ReturnType<typeof scene>, now = Date.now()) =>
  tournamentChecklist(view, now).map(({ key }) => key);

describe("开赛还差什么", () => {
  const signup = scene("signup");

  it("待审核的与可以安排的都写上数目，并指到能做它的地方", () => {
    const items = tournamentChecklist({ ...signup, locked: true }, Date.now());
    const pending = signup.members.filter(({ player }) => player === "pending").length;
    expect(items.find(({ key }) => key === "pending")).toMatchObject({
      text: expect.stringContaining(`${pending} `),
      path: expect.stringMatching(/\/manage\/people$/),
    });
    expect(items.find(({ key }) => key === "ready")?.path).toMatch(
      /\/manage\/matches\?show=ready$/
    );
  });

  it("赛制锁定之前只提锁定这一件，锁定之后才轮到排对阵、抽签与安排时间", () => {
    expect(keys(signup)).toContain("lock");
    expect(keys(signup)).not.toContain("ready");
    expect(keys({ ...signup, locked: true })).not.toContain("lock");
    const open = scene("unplaced");
    expect(tournamentChecklist(open, Date.now())).toEqual([
      {
        key: "placing",
        text: "「第一阶段」可以排对阵了",
        late: false,
        path: `${tournamentPath(open.id, "bracket")}?stage=o`,
      },
    ]);
    expect(keys({ ...open, locked: false })).toEqual(["lock"]);
    const undrawn = scene("drawPlanned");
    const stages = undrawn.stages.map((stage) => ({ ...stage, draws: [] }));
    expect(keys({ ...undrawn, stages })).toEqual(["draw"]);
    expect(keys({ ...undrawn, stages, locked: false })).toEqual(["lock"]);
  });

  it("刚建好的赛事先排赛制、填名单", () => {
    const blank = { ...signup, stages: [], players: [], members: [], matches: [] };
    expect(keys(blank)).toEqual(["stages", "roster"]);
  });

  it("空着的名额、没分队的选手各算一件", () => {
    const [first, ...rest] = signup.stages;
    const stages = [
      { ...first!, entries: [{ kind: "seeds" as const, count: 4, entrantIds: ["x"] }] },
      ...rest,
    ];
    const players = signup.players.map((player) => ({ ...player, teamId: null }));
    expect(keys({ ...signup, stages, players })).toEqual(
      expect.arrayContaining(["seeds", "teamless"])
    );
    expect(keys(signup)).not.toContain("seeds");
    const textOf = (list: typeof stages) =>
      tournamentChecklist({ ...signup, stages: list }, 0).find(({ key }) => key === "seeds")?.text;
    expect(textOf(stages)).toBe(`「${first!.name}」还差 3 支队伍`);
    expect(textOf([stages[0]!, { ...stages[0]!, id: "z" }])).toBe("2 个阶段还有空着的名额");
  });

  it("过了时间没结果的排最前，赛事结束后也还要处理", () => {
    const { matches, ...view } = scene("playoffs");
    const late = matches.map((match) =>
      match.status === "live" ? { ...match, status: "expired" as const } : match
    );
    expect(keys({ ...view, matches: late })[0]).toBe("expired");
    expect(keys({ ...view, matches: late, phase: "finished" })).toEqual(["expired"]);
    expect(keys(scene("finished"))).toEqual([]);
  });

  it("补名额的那一条直接指到缺人的阶段，并要求滚到参赛方", () => {
    const [first, ...rest] = signup.stages;
    const entries = [{ kind: "seeds" as const, count: 4, entrantIds: ["x"] }];
    const stages = [first!, ...rest].map((stage, index) => (index ? stage : { ...stage, entries }));
    const item = tournamentChecklist({ ...signup, stages }, 0).find(({ key }) => key === "seeds")!;
    expect(item.path).toBe(
      `${tournamentManagePath(signup.id, "format")}?stage=${first!.id}&focus=seeds`
    );
  });

  it("等着公布结果的预测算一件事，点了直达预测页；赛事打完了也还要公布", () => {
    const view = { ...scene("finished"), unanswered: 2 };
    expect(tournamentChecklist(view, 0)).toEqual([
      {
        key: "answers",
        text: "2 项预测等你公布结果",
        late: false,
        path: tournamentManagePath(view.id, "predictions"),
      },
    ]);
  });

  it("说好手动颁的奖项，赛事打完还没挑人才提醒", () => {
    const starRules = {
      MVP: { by: "host" as const, memberIds: [] },
      EVP: { by: "host" as const, memberIds: [] },
    };
    const over = { ...scene("finished"), starRules };
    expect(tournamentChecklist(over, Date.now())).toMatchObject([
      {
        key: "stars",
        text: "MVP 和 EVP 还没颁发",
        path: expect.stringMatching(/\/manage\/stars$/),
      },
    ]);
    const given = { ...starRules, MVP: { by: "host" as const, memberIds: [over.players[0]!.id] } };
    expect(tournamentChecklist({ ...over, starRules: given }, Date.now())[0]!.text).toBe(
      "EVP 还没颁发"
    );
    expect(keys(scene("finished"))).not.toContain("stars");
    expect(keys({ ...scene("playoffs"), starRules })).not.toContain("stars");
  });

  it("约好的抽签到点才算一件事，没到点的不催", () => {
    const planned = scene("drawPlanned");
    const at = nextDrawAt(planned.stages)!;
    expect(keys(planned, at - 1)).not.toContain("late-draw");
    expect(keys(planned, at - 1)).not.toContain("draw");
    expect(keys(planned, at)).toContain("late-draw");
    expect(nextDrawAt([])).toBeNull();
  });
});
