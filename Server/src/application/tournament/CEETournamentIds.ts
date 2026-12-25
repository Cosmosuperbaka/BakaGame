import { randomInt } from "node:crypto";
import { CEE_TOURNAMENT_ID } from "../../shared/CEETournament";

/** 名单、队伍、对局这些只在程序里用的编号。 */
export const createId = () => crypto.randomUUID();

const randomCode = (length: number): string =>
  Array.from(
    { length },
    () => CEE_TOURNAMENT_ID.alphabet[randomInt(CEE_TOURNAMENT_ID.alphabet.length)]
  ).join("");
/** 赛事编号与邀请码会被人抄写，都从同一套不易看错的字母里取。 */
export const createTournamentId = () => randomCode(CEE_TOURNAMENT_ID.length);
export const createInviteCode = () => randomCode(CEE_TOURNAMENT_ID.inviteLength);
