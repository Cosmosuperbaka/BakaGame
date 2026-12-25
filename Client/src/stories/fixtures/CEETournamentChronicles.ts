import type {
  CEETournamentChronicle,
  CEETournamentListEntry,
  CEETournamentPlayer,
  CEETournamentTeam,
  CEETournamentView,
} from "@bakagame/shared";
import { tournamentEntrants } from "@/lib/tournament/Entrants";
import { chronicleSide } from "@/lib/tournament/Podium";
import { lobbyScene, tournamentScene } from "./CEETournament";
import chroniclesJson from "./tournament/chronicles.json?raw";

// ==================== 往届记录的故事数据 ====================
// 形状取自真实的往届赛事，名字全是编的。

/**
 * `year` 只知道年份、混战小组赛接决赛；`duels` 自由约战、没有名次；`league` 循环赛接 BO3 淘汰赛；
 * `swiss` 累计积分的瑞士轮、决赛中止；`rooms` 只留下名单的双败混战；`trios` 组队双败接三队决赛。
 */
export type ChronicleStory = "year" | "duels" | "league" | "swiss" | "rooms" | "trios";
interface Source {
  title: string;
  notice: string;
  startAt: number;
  endAt: number;
  teams: CEETournamentTeam[];
  players: CEETournamentPlayer[];
  chronicle: CEETournamentChronicle;
}
const sources = JSON.parse(chroniclesJson) as Record<ChronicleStory, Source>;
/** 最近的在前。 */
const STORIES = Object.keys(sources) as ChronicleStory[];

export function chronicleView(story: ChronicleStory): CEETournamentView {
  const { title, notice, startAt, endAt, teams, players, chronicle } = sources[story];
  const { view } = tournamentScene("finished");
  return {
    ...view,
    info: {
      ...view.info,
      title,
      notice,
      startAt,
      endAt,
      registration: { mode: "closed", until: null, approval: false },
    },
    official: true,
    teams,
    players,
    matches: [],
    stages: [],
    boards: [],
    predictions: 0,
    online: 3,
    chronicle,
  };
}

/** 大厅里打完的官方赛事。 */
export const chronicleEntries = (): CEETournamentListEntry[] => {
  const [base] = lobbyScene().archive.tournaments;
  return STORIES.map((story) => {
    const { info, players, chronicle, ...view } = chronicleView(story);
    const { precision, format, places, rosterNote } = chronicle!;
    const entrants = tournamentEntrants({ ...view, players });
    const finishers = places.slice(0, 8).map((place) => {
      const { name, members } = chronicleSide(place, entrants);
      return { rank: place.rank, name, members: [...members], points: place.points };
    });
    return {
      ...base!,
      id: `PAST${story.toUpperCase()}`,
      title: info.title,
      official: true,
      startAt: info.startAt,
      endAt: info.endAt,
      registration: "closed",
      outline: [],
      players: rosterNote ? null : players.length,
      tracks: finishers.length ? [{ title: null, finishers }] : [],
      chronicle: { precision, format },
    };
  });
};
