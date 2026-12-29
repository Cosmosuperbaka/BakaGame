// 赛事用例共用的数据。
import {
  changeCEETournamentTeams,
  fillCEETournamentRoster,
} from "../../src/domain/tournament/CEETournamentRoster";
import {
  changeCEETournamentStages,
  cleanCEETournamentRules,
  createCEETournamentRecord,
  lockCEETournament,
} from "../../src/domain/tournament/CEETournamentDirectory";
import type {
  CEETournamentFrozen,
  CEETournamentRecord,
} from "../../src/domain/tournament/CEETournamentRecord";
import type { CEECharacterView } from "../../src/shared/CEE";
import { createDefaultCEESettings } from "../../src/shared/CEEDefaults";
import {
  CEE_TOURNAMENT_CLUES,
  CEE_TOURNAMENT_FLOW,
  CEE_TOURNAMENT_SCORING,
  type CEETournamentChronicle,
  type CEETournamentCrew,
  type CEETournamentInfo,
  type CEETournamentMatchDraft,
  type CEETournamentMatchRules,
  type CEETournamentStage,
} from "../../src/shared/CEETournament";

export const TOURNAMENT_NOW = Date.UTC(2026, 5, 1);
export const HOUR = 3_600_000;
/** 依次给出 `a1`、`a2`…，让用例里的编号可读。 */
export const sequence = (prefix: string) => {
  let next = 0;
  return () => `${prefix}${++next}`;
};

export const tournamentRules = (
  changes: {
    [K in keyof CEETournamentMatchRules]?: CEETournamentMatchRules[K] extends unknown[]
      ? CEETournamentMatchRules[K]
      : Partial<CEETournamentMatchRules[K]>;
  } = {}
): CEETournamentMatchRules =>
  cleanCEETournamentRules({
    scoring: { ...CEE_TOURNAMENT_SCORING, ...changes.scoring },
    clues: changes.clues ?? [...CEE_TOURNAMENT_CLUES],
    settings: { ...createDefaultCEESettings(), nonstopMode: true, ...changes.settings },
    flow: { ...CEE_TOURNAMENT_FLOW, ...changes.flow },
  });
/** 一场开打后定下的内容：各方为 `team1`…，选手为 `team1-1`…。 */
export const tournamentFrozen = (
  entrants: number,
  players = 1,
  changes: Partial<CEETournamentFrozen> = {}
): CEETournamentFrozen => {
  const ids = Array.from({ length: entrants }, (_, index) => `team${index + 1}`);
  return {
    rules: tournamentRules(),
    bestOf: 1,
    cuts: [1],
    entrants: ids.map((id, index) => ({ id, name: `队伍${index + 1}` })),
    seats: ids.flatMap((entrantId) =>
      Array.from({ length: players }, (_, index) => ({
        memberId: `${entrantId}-${index + 1}`,
        entrantId,
        label: `${entrantId}-${index + 1}`,
      }))
    ),
    ...changes,
  };
};

export const tournamentInfo = (changes: Partial<CEETournamentInfo> = {}): CEETournamentInfo => ({
  title: "夏季赛",
  notice: "",
  startAt: TOURNAMENT_NOW,
  endAt: TOURNAMENT_NOW + 240 * HOUR,
  visibility: "public",
  registration: { mode: "open", until: null, approval: false },
  ...changes,
});
/** 刚建好的赛事：名单上只有创建者，成员编号 `host`，账号 `owner`。 */
export const tournamentRecord = (changes: Partial<CEETournamentInfo> = {}): CEETournamentRecord =>
  createCEETournamentRecord({
    id: "cup",
    ownerAccountId: "owner",
    ownerName: "主办方",
    official: false,
    info: tournamentInfo(changes),
    now: TOURNAMENT_NOW,
    createId: () => "host",
  });
/** 往名单里填选手，账号是编号前面加 `account-`。 */
export const withPlayers = (
  record: CEETournamentRecord,
  ids: readonly string[],
  teamOf: (id: string) => string | null = () => null
): CEETournamentRecord => {
  const pending = [...ids];
  return fillCEETournamentRoster(
    record,
    ids.map((id, index) => ({
      qqNumber: String(20001 + index),
      accountId: `account-${id}`,
      label: id,
      grant: { staff: [], player: true, teamId: teamOf(id) },
    })),
    () => pending.shift()!
  );
};
/** 建好队伍、每队 `players` 名选手的赛事；队伍编号为 `team1`…，选手为 `team1-1`…。 */
export function tournamentWithTeams(count: number, players = 1): CEETournamentRecord {
  const rows = Array.from({ length: count }, (_, index) => ({
    id: null,
    name: `队伍${index + 1}`,
  }));
  const record = changeCEETournamentTeams(tournamentRecord(), 1, rows, sequence("team"));
  const ids = record.teams.flatMap((team) =>
    Array.from({ length: players }, (_, index) => `${team.id}-${index + 1}`)
  );
  return withPlayers(record, ids, (id) => id.split("-")[0]!);
}
/** 换上赛制并整体锁定，接着就能抽签、排对阵、安排对局。 */
export function withStages(
  record: CEETournamentRecord,
  ...stages: CEETournamentStage[]
): CEETournamentRecord {
  const next = changeCEETournamentStages(record, record.revision, stages);
  return lockCEETournament(next, next.revision, true, TOURNAMENT_NOW);
}

/** 往届记录：三队，每队两人；队伍 2 夺冠时出场的是一名替补。 */
export function chronicleRecord(
  changes: Partial<CEETournamentChronicle> = {},
  info: Partial<CEETournamentInfo> = {}
): CEETournamentRecord {
  const record = tournamentWithTeams(3, 2);
  const place = (rank: number, entrantId: string, points: number | null = null) => ({
    rank,
    entrantId,
    lineup: null,
    points,
    note: null,
  });
  return {
    ...record,
    official: true,
    info: {
      ...record.info,
      title: "第一届春季赛",
      startAt: Date.UTC(2025, 2, 1),
      endAt: Date.UTC(2025, 2, 9),
      registration: { mode: "closed", until: null, approval: false },
      ...info,
    },
    chronicle: {
      precision: "day",
      format: "三队同场，打一局定名次",
      rosterNote: null,
      stages: [],
      places: [
        { ...place(1, "team2", 40), lineup: ["team2-1", "team1-2"] },
        place(2, "team3", 31),
        place(3, "team1"),
      ],
      stars: [{ memberId: "team2-1", title: "MVP" }],
      ...changes,
    },
  };
}

export const matchDraft = (
  contest: CEETournamentMatchDraft["contest"],
  changes: Partial<CEETournamentMatchDraft> = {}
): CEETournamentMatchDraft => ({
  title: "第一场",
  startAt: TOURNAMENT_NOW,
  endAt: TOURNAMENT_NOW + 2 * HOUR,
  contest,
  bestOf: null,
  rules: {},
  ...changes,
});
export const nodeContest = (nodeId: string, memberIds: string[] | null = null) =>
  ({ mode: "node", nodeId, memberIds }) as const;
export const ANY_CREW: CEETournamentCrew = {
  refereeIds: null,
  directorIds: null,
  pauseWithoutDirector: false,
};

/** 编号相同即同一角色；资料随编号变化，猜错时各项反馈都不会恰好相等。 */
export const tournamentCharacter = (
  id: number,
  changes: Partial<CEECharacterView> = {}
): CEECharacterView => ({
  id,
  name: `Character ${id}`,
  nameCn: `角色${id}`,
  gender: id % 2 === 0 ? "female" : "male",
  popularity: id * 100,
  summary: `第 ${id} 位角色的简介`,
  appearances: [
    {
      id: id * 10,
      name: `Work ${id}`,
      nameCn: `作品${id}`,
      year: 2000 + (id % 20),
      rating: 7,
      ratingCount: 900,
    },
  ],
  highestRating: 5 + (id % 5),
  earliestAppearance: 2000 + (id % 20),
  latestAppearance: 2005 + (id % 20),
  subjectTags: [`题材${id}`],
  characterTags: [`特征${id}`],
  voiceActors: [`声优${id}`],
  metaTags: [],
  comparisonAppearances: [{ id: id * 10, name: `Work ${id}`, nameCn: `作品${id}` }],
  extraTags: [],
  ...changes,
});
