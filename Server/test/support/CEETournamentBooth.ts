// ==================== 测试用的预测台 ====================
import {
  arrangeCEETournamentMatches,
  awardCEETournamentMatch,
  finishCEETournamentMatch,
  freezeCEETournamentMatch,
  rearrangeCEETournamentMatch,
} from "../../src/domain/tournament/CEETournamentArrangement";
import { lockCEETournament } from "../../src/domain/tournament/CEETournamentDirectory";
import { changeCEETournamentPickem } from "../../src/domain/tournament/CEETournamentPickem";
import {
  createCEETournamentPredictions,
  readCEETournamentPrediction,
  syncCEETournamentPredictions,
} from "../../src/domain/tournament/CEETournamentPredictions";
import {
  ceeTournamentScheduleOf,
  type CEETournamentRecord,
} from "../../src/domain/tournament/CEETournamentRecord";
import {
  betCEETournament,
  blankCEETournamentWallet,
  claimCEETournament,
  isCEETournamentPredictionJoined,
  openCEETournamentMarket,
  pickCEETournament,
  readCEETournamentPurse,
  type CEETournamentWallet,
} from "../../src/domain/tournament/CEETournamentWallets";
import type {
  CEETournamentBetSpec,
  CEETournamentGameScore,
  CEETournamentMatchDraft,
  CEETournamentMatchStats,
  CEETournamentPickem,
  CEETournamentPickemStage,
  CEETournamentPicks,
  CEETournamentStage,
} from "../../src/shared/CEETournament";
import {
  ANY_CREW,
  HOUR,
  TOURNAMENT_NOW as NOW,
  matchDraft,
  nodeContest,
  sequence,
  withStages,
} from "./CEETournamentRecords";
import { codeOf } from "./CodeOf";

export const TEAMS = ["team1", "team2", "team3", "team4"];
export const NO_PICKS: CEETournamentPicks = { advance: [], perfect: [], winless: [] };
export const game = (
  first: number,
  second: number,
  extra: CEETournamentGameScore["extra"] = null
) => ({ scores: [first, second], extra });

/** 一个赛事和它的预测台：每次改动都像运行时那样顺带处理预测，再按此刻的记录读结果。 */
export class Booth {
  now = NOW;
  readonly stats = new Map<string, CEETournamentMatchStats>();
  readonly wallets = new Map<string, CEETournamentWallet>();
  private readonly createId = sequence("p");
  constructor(public record: CEETournamentRecord) {}

  change(change: (record: CEETournamentRecord) => CEETournamentRecord): void {
    this.record = syncCEETournamentPredictions(this.record, change(this.record), this.now, (id) =>
      isCEETournamentPredictionJoined(this.wallets, id)
    );
  }
  /** 换上赛制；已经锁定的先解锁再换。 */
  stages(...stages: CEETournamentStage[]): void {
    this.change((record) =>
      withStages(lockCEETournament(record, record.revision, false, this.now), ...stages)
    );
  }
  place(
    id: string,
    contest: CEETournamentMatchDraft["contest"],
    changes: Partial<CEETournamentMatchDraft> = {}
  ): void {
    const match = matchDraft(contest, changes);
    this.change((record) =>
      arrangeCEETournamentMatches(record, [{ match, crew: ANY_CREW }], this.now, () => id)
    );
  }
  begin(id: string): void {
    this.change((record) => freezeCEETournamentMatch(record, id));
  }
  /** 打完已经开打的一场：`ranking` 从第一名排起，写在一起的并列。 */
  finish(id: string, ranking: Array<string | string[]>, games = [game(30, 20)], wins?: number[]) {
    const { entrantIds } = this.record.matches.find((match) => match.id === id)!;
    const batches = ranking.map((entry) => [entry].flat());
    this.change((record) =>
      finishCEETournamentMatch(record, id, {
        ranking: batches,
        wins: wins ?? entrantIds.map((entrantId) => (batches[0]!.includes(entrantId) ? 1 : 0)),
        games,
        endedAt: this.now,
      })
    );
  }
  /** 把一个阶段打完，编号小的总是赢。 */
  playStage(stageId: string): void {
    for (let index = 0; ; index += 1) {
      const node = ceeTournamentScheduleOf(this.record)
        .stages.find(({ stage }) => stage.id === stageId)!
        .run.nodes.find((entry) => entry.status === "ready");
      if (!node) return;
      const id = `${stageId}${index}`;
      this.place(id, nodeContest(node.id), { startAt: this.now, endAt: this.now + HOUR });
      this.begin(id);
      this.finish(id, node.slots.map((slot) => slot.entrantId!).sort());
    }
  }
  rearrange(
    id: string,
    contest: CEETournamentMatchDraft["contest"],
    changes: Partial<CEETournamentMatchDraft> = {}
  ): void {
    this.change((record) =>
      rearrangeCEETournamentMatch(record, id, matchDraft(contest, changes), this.now)
    );
  }
  award(id: string, ranking: string[]): void {
    const { result } = this.record.matches.find((match) => match.id === id)!;
    const award = {
      ranking: ranking.map((entrantId) => [entrantId]),
      note: "对手缺席",
      by: ["主办方"],
    };
    this.change((record) => awardCEETournamentMatch(record, id, award, result, this.now));
  }

  open(...specs: CEETournamentBetSpec[]): string[] {
    const known = this.record.predictions.length;
    this.change((record) => createCEETournamentPredictions(record, specs, this.now, this.createId));
    return this.record.predictions.slice(known).map(({ id }) => id);
  }
  openCode(...specs: CEETournamentBetSpec[]) {
    return codeOf(() => this.open(...specs));
  }
  /** 换上赛事通行证的设置，返回各阶段那一项的编号，次序同 stages。 */
  pickem(stages: CEETournamentPickemStage[], tiers: number[] = [stages.length]): string[] {
    this.setPickem({ tiers, stages });
    return this.record.predictions.slice(-stages.length).map(({ id }) => id);
  }
  setPickem(pickem: CEETournamentPickem | null): void {
    this.change((record) =>
      changeCEETournamentPickem(record, record.revision, pickem, this.now, this.createId)
    );
  }
  read(id: string) {
    const prediction = this.record.predictions.find((entry) => entry.id === id)!;
    return readCEETournamentPrediction(this.record, this.stats, prediction, this.now);
  }
  /** 状态，后面跟着押对的选项。 */
  outcome(id: string) {
    const { status, outcome } = this.read(id);
    return [status, ...(outcome?.winners ?? [])];
  }

  market() {
    return openCEETournamentMarket(this.record, this.stats, this.wallets, this.now);
  }
  private wallet(name: string): CEETournamentWallet {
    return this.wallets.get(name) ?? blankCEETournamentWallet(name);
  }
  bet(
    name: string,
    predictionId: string,
    option: string | string[],
    stake: number,
    allowed?: string[]
  ) {
    const bet = { predictionId, option, stake };
    const wallet = betCEETournament(this.market(), this.wallet(name), bet, allowed ?? null);
    this.wallets.set(name, wallet);
  }
  betCode(...bet: Parameters<Booth["bet"]>) {
    return codeOf(() => this.bet(...bet));
  }
  pick(name: string, predictionId: string, picks: Partial<CEETournamentPicks>) {
    const all = { ...NO_PICKS, ...picks };
    this.wallets.set(name, pickCEETournament(this.market(), this.wallet(name), predictionId, all));
  }
  claim(name: string) {
    this.wallets.set(name, claimCEETournament(this.wallet(name), this.now));
  }
  purse(name: string) {
    return readCEETournamentPurse(this.market(), this.wallet(name));
  }
  balance(name: string): number {
    return this.purse(name).balance;
  }
}
