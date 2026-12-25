// ==================== 往届记录 ====================
// 赛事库启用之前办过的赛事，照当年留下的记录抄进来。赛程与名次不由赛果推导，没记下的一律为 null。
// 队伍与选手同别的赛事一样在名单里，这里只写编号。
import { Type as t, type Static } from "@sinclair/typebox";
import {
  CEETournamentBestOfSchema,
  CEETournamentIdSchema,
  tournamentStrict as strict,
} from "./CEETournamentRules";

const id = CEETournamentIdSchema;
const text = t.String({ minLength: 1 });
const integer = t.Integer();
const count = t.Integer({ minimum: 0 });
const nullable = <T extends Parameters<typeof t.Union>[0][number]>(schema: T) =>
  t.Union([schema, t.Null()]);
/** 当年只记了哪一天，按北京时间。 */
const day = nullable(t.String({ pattern: "^\\d{4}-\\d{2}-\\d{2}$" }));
/** 几胜几负。 */
const record = t.Tuple([count, count]);
/** 出场的人与名单上的整支队伍不一样时才写。 */
const lineup = nullable(t.Array(id, { minItems: 1 }));

const SideSchema = t.Object(
  {
    entrantId: id,
    lineup,
    /** 打出来的得分；没留下、或是一对一（得分在各局里）时为 null。 */
    score: nullable(integer),
    /** 开局自带的分，或事后扣回的分（负数）：与得分加在一起才是这一场的分。 */
    adjust: integer,
    /** 积分累计的赛制才有：带进这一场的积分，与打完按名次另加的分。 */
    carry: integer,
    bonus: integer,
    /** direct：直通最后一个阶段；absent：没有到场；forfeit：弃赛。 */
    status: nullable(t.Union([t.Literal("direct"), t.Literal("absent"), t.Literal("forfeit")])),
    note: nullable(text),
  },
  strict
);
const GameSchema = t.Object(
  {
    scores: t.Tuple([count, count]),
    /** 加时里的比分；没进加时为 null。 */
    extra: nullable(t.Tuple([count, count])),
    /** 谁赢了这一局：打平的局当年另有判法，不能只看比分。 */
    winner: t.Union([t.Literal(0), t.Literal(1)]),
  },
  strict
);
const HeatSchema = t.Object(
  {
    /** 同一轮里的哪一组；只有一场时为 null。 */
    name: nullable(text),
    /** 瑞士轮：开打前的胜负数。 */
    record: nullable(record),
    day,
    bestOf: CEETournamentBestOfSchema,
    /** 前几名晋级或记一胜；没留下为 0。 */
    up: count,
    /** 按名次从高到低，一对一即胜者在前；只留下名单的，先后没有意义。 */
    sides: t.Array(SideSchema, { minItems: 1 }),
    /** 一对一的各局比分，两个数的次序同 sides。 */
    games: t.Array(GameSchema),
    note: nullable(text),
    /** 当年写下的赛评。 */
    review: nullable(text),
  },
  strict
);
/** 瑞士轮打完一轮就定下去向的几方。 */
const ExitSchema = t.Object(
  {
    record,
    up: t.Boolean(),
    label: text,
    rows: t.Array(t.Object({ entrantId: id, points: nullable(integer) }, strict)),
  },
  strict
);
const RoundSchema = t.Object(
  {
    /** 胜者组、败者组、决赛与季军赛；不分的为 null。 */
    lane: nullable(
      t.Union([t.Literal("upper"), t.Literal("lower"), t.Literal("final"), t.Literal("third")])
    ),
    name: text,
    note: nullable(text),
    heats: t.Array(HeatSchema),
    exits: t.Array(ExitSchema),
  },
  strict
);
const StageSchema = t.Object(
  {
    name: text,
    note: nullable(text),
    rounds: t.Array(RoundSchema, { minItems: 1 }),
    /** 循环赛与自由约战的积分榜，前 up 名出线。 */
    table: nullable(
      t.Object(
        {
          up: count,
          rows: t.Array(
            t.Object(
              {
                entrantId: id,
                wins: count,
                losses: count,
                points: nullable(integer),
                note: nullable(text),
              },
              strict
            )
          ),
        },
        strict
      )
    ),
  },
  strict
);

export const CEETournamentChronicleSchema = t.Object(
  {
    /** 起止时刻准到哪一级：当年只记了日期，有的只剩年份。 */
    precision: t.Union([t.Literal("day"), t.Literal("year")]),
    /** 怎么打的，一句话：当年的赛制未必画得成赛制图。 */
    format: text,
    /** 名单不全时写明少了什么，这时不报人数；齐全为 null。 */
    rosterNote: nullable(text),
    stages: t.Array(StageSchema),
    /** 最终名次，从高到低，并列的 rank 相同；没有决出的为空。 */
    places: t.Array(
      t.Object(
        {
          rank: t.Integer({ minimum: 1 }),
          entrantId: id,
          lineup,
          points: nullable(integer),
          note: nullable(text),
        },
        strict
      )
    ),
    /** 当年评的 MVP 与 EVP。 */
    stars: t.Array(
      t.Object({ memberId: id, title: t.Union([t.Literal("MVP"), t.Literal("EVP")]) }, strict)
    ),
  },
  strict
);
export type CEETournamentChronicle = Static<typeof CEETournamentChronicleSchema>;
export type CEETournamentChronicleStage = Static<typeof StageSchema>;
export type CEETournamentChronicleRound = Static<typeof RoundSchema>;
export type CEETournamentChronicleHeat = Static<typeof HeatSchema>;
export type CEETournamentChronicleSide = Static<typeof SideSchema>;
