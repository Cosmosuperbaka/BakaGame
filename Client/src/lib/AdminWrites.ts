import { adminKeys, type AdminInput } from "@/lib/AdminQueries";
import { api } from "@/lib/Api";
import { dropQuery, invalidateQueries, writeQuery } from "@/lib/QueryCache";
import { invalidatePublicProfile } from "@/lib/ProfileCache";
import type {
  AdminFeedbackDetail,
  AdminRuntimeSetting,
  AdminTournamentDetail,
} from "@bakagame/shared";

/**
 * 管理后台的全部写操作，以及每一个会让哪些读取变旧。
 *
 * 面板只调这里的函数，成功后不必自己刷新谁：正在显示的立刻重取，其余等下次打开。
 * 每一个写操作都会在服务端留一条操作记录，所以都带着 `audit`。
 */

/** 请求成功后先收下回执，再按表失效；失败时原样抛出，什么都不动。 */
const write =
  <I, R>(
    request: (input: I) => Promise<R>,
    affected: (input: I) => string[],
    /** 回执本身就是最新内容时直接写进缓存，被写的键不必再列进 `affected`。 */
    receive?: (input: I, result: R) => void
  ) =>
  async (input: I): Promise<R> => {
    const result = await request(input);
    receive?.(input, result);
    invalidateQueries([...affected(input), adminKeys.audit]);
    return result;
  };

const detailOf = (prefix: string, id: string) => `${prefix}/${id}`;

/** 列表与详情都带着这个账号的状态，概览里有封禁与管理员人数。 */
const accountViews = ({ userId }: { userId: string }) => [
  adminKeys.users,
  detailOf(adminKeys.user, userId),
  adminKeys.overview,
];

/** 徽章不进概览；玩家资料卡另有自己的缓存。 */
const badgeViews = ({ userId }: { userId: string }) => [
  adminKeys.users,
  detailOf(adminKeys.user, userId),
];
const refreshProfileCard = ({ userId }: { userId: string }) => invalidatePublicProfile(userId);

const feedbackViews = () => [adminKeys.feedbackList, adminKeys.overview];

export const adminWrites = {
  banUser: write((input: AdminInput["users"]["ban"]) => api.admin.users.ban(input), accountViews),
  unbanUser: write(
    (input: AdminInput["users"]["unban"]) => api.admin.users.unban(input),
    accountViews
  ),
  setUserRole: write(
    (input: AdminInput["users"]["setRole"]) => api.admin.users.setRole(input),
    accountViews
  ),
  // 只清登录会话，账号本身没有任何一处显示会变。
  revokeSessions: write(
    (input: AdminInput["users"]["revokeSessions"]) => api.admin.users.revokeSessions(input),
    () => []
  ),
  grantBadge: write(
    (input: AdminInput["users"]["grantBadge"]) => api.admin.users.grantBadge(input),
    badgeViews,
    refreshProfileCard
  ),
  revokeBadge: write(
    (input: AdminInput["users"]["revokeBadge"]) => api.admin.users.revokeBadge(input),
    badgeViews,
    refreshProfileCard
  ),

  replyFeedback: write(
    (input: AdminInput["feedback"]["reply"]) => api.admin.feedback.reply(input),
    feedbackViews,
    ({ id }, detail) =>
      writeQuery<AdminFeedbackDetail>(detailOf(adminKeys.feedback, id), () => detail)
  ),
  setFeedbackStatus: write(
    (input: AdminInput["feedback"]["setStatus"]) => api.admin.feedback.setStatus(input),
    feedbackViews,
    ({ id }, summary) =>
      writeQuery<AdminFeedbackDetail>(detailOf(adminKeys.feedback, id), (detail) => ({
        ...detail,
        ...summary,
      }))
  ),

  // 关掉的房间会落成一条对局。
  closeRoom: write(
    (input: AdminInput["rooms"]["close"]) => api.admin.rooms.close(input),
    () => [adminKeys.rooms, adminKeys.games, adminKeys.overview]
  ),
  kickPlayer: write(
    (input: AdminInput["rooms"]["kick"]) => api.admin.rooms.kick(input),
    () => [adminKeys.rooms, adminKeys.overview]
  ),

  setReviewStatus: write(
    (input: AdminInput["antiCheat"]["setStatus"]) => api.admin.antiCheat.setStatus(input),
    ({ id }) => [
      adminKeys.antiCheatList,
      detailOf(adminKeys.antiCheatHistory, id),
      adminKeys.overview,
    ]
  ),

  createTournament: write(
    (input: AdminInput["tournaments"]["create"]) => api.admin.tournaments.create(input),
    () => [adminKeys.tournaments]
  ),
  updateTournament: write(
    (input: AdminInput["tournaments"]["update"]) => api.admin.tournaments.update(input),
    () => [adminKeys.tournaments],
    ({ tournamentId }, detail) =>
      writeQuery<AdminTournamentDetail>(detailOf(adminKeys.tournament, tournamentId), () => detail)
  ),
  removeTournament: write(
    (input: AdminInput["tournaments"]["remove"]) => api.admin.tournaments.remove(input),
    () => [adminKeys.tournaments],
    ({ tournamentId }) => dropQuery(detailOf(adminKeys.tournament, tournamentId))
  ),

  createStatusEvent: write(
    (input: AdminInput["statusEvents"]["create"]) => api.admin.statusEvents.create(input),
    () => [adminKeys.statusEvents]
  ),
  updateStatusEvent: write(
    (input: AdminInput["statusEvents"]["update"]) => api.admin.statusEvents.update(input),
    () => [adminKeys.statusEvents]
  ),
  removeStatusEvent: write(
    (input: AdminInput["statusEvents"]["remove"]) => api.admin.statusEvents.remove(input),
    () => [adminKeys.statusEvents]
  ),

  // 用回执而不是重读：各服务进程隔一会儿才互相同步开关，紧接着重读可能落到还没同步的那个，把刚改的读回旧值。
  updateSetting: write(
    (input: AdminInput["settings"]["set"]) => api.admin.settings.set(input),
    () => [],
    (_input, { items }) => writeQuery<AdminRuntimeSetting[]>(adminKeys.settings, () => items)
  ),
};
