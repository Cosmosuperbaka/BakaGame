import type { CEETournamentSelfView, CEETournamentView } from "@bakagame/shared";
import {
  TOURNAMENT_LOBBY_PATH,
  tournamentPath,
  type TournamentManagePart,
  type TournamentTab,
} from "@/lib/tournament/Labels";
import {
  tournamentScene,
  type TournamentMoment,
  type TournamentRole,
} from "@/stories/fixtures/CEETournament";
import { presetCEETournament, watched } from "@/stories/StorePresets";

type Scene = { view: CEETournamentView; self: CEETournamentSelfView };

/** 某个时刻、某种身份打开赛事页的某一页；`alter` 改出故事数据里没有的局面。 */
export const tournamentPageScene = (
  moment: TournamentMoment,
  {
    role,
    tab,
    part,
    query = "",
    alter = (scene) => scene,
    more,
  }: {
    role?: TournamentRole;
    tab?: TournamentTab;
    part?: TournamentManagePart;
    query?: string;
    alter?: (scene: Scene) => Scene;
    /** 点开某一页才要的那几份数据。 */
    more?: () => Parameters<typeof presetCEETournament>[0];
  } = {}
) => ({
  parameters: {
    router: {
      route: `${tournamentPath(tournamentScene(moment).view.id, tab)}${part ? `/${part}` : ""}${query}`,
      path: `${TOURNAMENT_LOBBY_PATH}/:tournamentId/:tab?/:part?`,
    },
  },
  beforeEach: () => {
    const { view, self } = alter(tournamentScene(moment, role));
    presetCEETournament({ tournament: watched(view), self, ...more?.() });
  },
});
