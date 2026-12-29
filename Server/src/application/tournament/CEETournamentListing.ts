// ==================== 赛事：大厅条目 ====================
import type {
  CEETournamentDuty,
  CEETournamentFinisher,
  CEETournamentListEntry,
  CEETournamentTrackFinishers,
} from "../../shared/CEETournament";
import {
  ceeTournamentEntrantsOf,
  ceeTournamentFormatOf,
} from "../../domain/tournament/CEETournamentArrangement";
import {
  ceeTournamentEntrantName,
  ceeTournamentPhaseOf,
  ceeTournamentScheduleOf,
  ceeTournamentRoster,
  ceeTournamentStageOf,
  isCEETournamentPlayer,
  type CEETournamentRecord,
} from "../../domain/tournament/CEETournamentRecord";
import { canViewCEETournament, ceeTournamentDutiesOf } from "./CEETournamentAccess";
import {
  ceeTournamentSubstitutionsOf,
  ceeTournamentSubstitutionStandings,
  ceeTournamentSuccessorsOf,
} from "../../domain/tournament/CEETournamentSubstitutions";
import type { CEETournamentRuntime } from "./CEETournamentRuntime";
import { ceeTournamentLiveScore, ceeTournamentMatchStatus } from "./CEETournamentViews";

/** 大厅条目里与看的人无关的部分。随记录存一份，翻看已完成的赛事时不用读整份记录。 */
export interface CEETournamentCard extends Pick<
  CEETournamentListEntry,
  | "id"
  | "title"
  | "official"
  | "phase"
  | "startAt"
  | "endAt"
  | "registration"
  | "outline"
  | "chronicle"
  | "players"
  | "tracks"
> {
  readonly visibility: CEETournamentRecord["info"]["visibility"];
}
/** 赛事存盘的一行：整份记录，外加不用解开它就能翻页与筛选的两份摘要。 */
export interface CEETournamentRow {
  readonly record: CEETournamentRecord;
  readonly card: CEETournamentCard;
  /** 名单上每个账号的身份。 */
  readonly people: Readonly<Record<string, CEETournamentDuty[]>>;
}

/** 打完了的取最后一场打完的时刻，提前结束的不会排到还没到的日子；到点没打完的仍是计划的时刻。 */
function endAtOf(record: CEETournamentRecord): number {
  if (!ceeTournamentScheduleOf(record).finished) return record.info.endAt;
  const ended = record.matches.flatMap(({ draft, result }) =>
    draft.contest.mode === "node" && result ? [result.endedAt] : []
  );
  return ended.length > 0 ? Math.max(...ended) : record.info.endAt;
}

/** 大厅里一条赛程最多列到第几名。并列的一批越过这条线就整批不列，免得只写出其中几个。 */
const LISTED_PLACES = 8;

interface Placing extends Pick<CEETournamentFinisher, "rank" | "points"> {
  /** 并列的一批一直排到第几名。 */
  readonly to: number;
  readonly entrantId: string;
  /** 出场的人与名单上的整支队伍不一样时才有。 */
  readonly lineup: readonly string[] | null;
}
/** 各条赛程定下的名次：往届记录照抄当年的，别的由赛果推导。 */
const placingsOf = (
  record: CEETournamentRecord
): Array<{ title: string | null; places: Placing[] }> =>
  record.chronicle
    ? [
        {
          title: null,
          places: record.chronicle.places.map((place, _, places) => ({
            ...place,
            to: places.filter(({ rank }) => rank <= place.rank).length,
          })),
        },
      ]
    : ceeTournamentScheduleOf(record).boards.map(({ title, rows }) => ({
        title,
        places: rows.flatMap(({ settled, from, to, entrantId }) =>
          settled ? [{ rank: from, to, entrantId, points: null, lineup: null }] : []
        ),
      }));

/** 各条赛程的前几名；头名没有决出、或是几方并列的那一条不列。 */
function tracksOf(record: CEETournamentRecord, now: number): CEETournamentTrackFinishers[] {
  const labels = new Map(record.members.map(({ id, label }) => [id, label]));
  const successors = ceeTournamentSuccessorsOf(ceeTournamentSubstitutionStandings(record, now));
  const playersOf = ({ entrantId, lineup }: Placing) =>
    record.teams.some(({ id }) => id === entrantId)
      ? (lineup ?? ceeTournamentRoster(record, entrantId).map(({ id }) => id))
      : [];
  return placingsOf(record)
    .filter(({ places }) => places.filter(({ rank }) => rank === 1).length === 1)
    .map(({ title, places }) => ({
      title,
      finishers: places
        .filter(({ to }) => to <= LISTED_PLACES)
        .map((place) => ({
          rank: place.rank,
          name:
            successors.get(place.entrantId)?.label ??
            ceeTournamentEntrantName(record, place.entrantId),
          members: playersOf(place).map((id) => successors.get(id)?.label ?? labels.get(id)!),
          points: place.points,
        })),
    }));
}

export function ceeTournamentCardOf(record: CEETournamentRecord, now: number): CEETournamentCard {
  const { info, chronicle } = record;
  const { stages } = ceeTournamentScheduleOf(record);
  const phase = ceeTournamentPhaseOf(record, now);
  return {
    id: record.id,
    title: info.title,
    official: record.official,
    visibility: info.visibility,
    phase,
    startAt: info.startAt,
    endAt: endAtOf(record),
    registration: info.registration.mode,
    outline: stages.map(({ stage: { format, unit }, layer, seats }) => ({
      layer,
      kind: format.kind,
      unit,
      size: format.kind === "split" ? 0 : format.size,
      entrants: seats.length,
    })),
    chronicle: chronicle && { precision: chronicle.precision, format: chronicle.format },
    players: chronicle?.rosterNote ? null : record.members.filter(isCEETournamentPlayer).length,
    tracks: phase === "finished" ? tracksOf(record, now) : [],
  };
}
export const ceeTournamentRowOf = (record: CEETournamentRecord, now: number): CEETournamentRow => ({
  record,
  card: ceeTournamentCardOf(record, now),
  people: Object.fromEntries(
    [record.ownerAccountId, ...record.members.flatMap((member) => member.accountId ?? [])].flatMap(
      (accountId) => {
        const duties = ceeTournamentDutiesOf(record, { accountId });
        return duties.length > 0 ? [[accountId, duties] as const] : [];
      }
    )
  ),
});

/** 正在打的有几场，以及写在卡片上的是哪一场。 */
export function ceeTournamentPlayingOf(
  { record, matches }: Pick<CEETournamentRuntime, "record" | "matches">,
  now: number
): Pick<CEETournamentListEntry, "live" | "playing"> {
  const live = record.matches.filter(
    (match) => ceeTournamentMatchStatus(match, matches.get(match.id)?.play ?? null, now) === "live"
  );
  const aside = (match: (typeof live)[number]) => match.draft.contest.mode === "exhibition";
  const [shown] = live
    .flatMap((match) => {
      const play = matches.get(match.id)?.play;
      return play ? [{ match, play }] : [];
    })
    .sort(
      (left, right) =>
        Number(aside(left.match)) - Number(aside(right.match)) ||
        left.match.draft.startAt - right.match.draft.startAt
    );
  if (!shown) return { live: live.length, playing: null };
  const { match, play } = shown;
  return {
    live: live.length,
    playing: {
      ...ceeTournamentLiveScore(play),
      matchId: match.id,
      ...(match.substitutions?.length && {
        substitutions: ceeTournamentSubstitutionsOf(record, match),
      }),
      title: match.draft.title,
      stageName: aside(match) ? null : (ceeTournamentStageOf(record, match.draft)?.name ?? null),
      bestOf: ceeTournamentFormatOf(record, match).bestOf,
      names: ceeTournamentEntrantsOf(record, match).map(({ name }) => name),
    },
  };
}

/** 一个人看到的条目：看不到赛况的只知道名称、时间与能不能报名，与主页给他看的一致。 */
export function ceeTournamentListEntry(
  { visibility, ...card }: CEETournamentCard,
  duties: CEETournamentDuty[],
  { applying, live, playing }: Pick<CEETournamentListEntry, "applying" | "live" | "playing">
): CEETournamentListEntry {
  const open = canViewCEETournament(visibility, duties);
  return {
    ...card,
    duties,
    applying,
    outline: open ? card.outline : [],
    chronicle: open ? card.chronicle : null,
    players: open ? card.players : null,
    live: open ? live : 0,
    playing: open ? playing : null,
    tracks: open ? card.tracks : [],
  };
}
