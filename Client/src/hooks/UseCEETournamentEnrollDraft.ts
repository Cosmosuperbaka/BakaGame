import {
  ceeTournamentEnrollKey,
  ceeTournamentOwnDraft,
  useCEETournamentDraftStore,
} from "@/stores/UseCEETournamentDraftStore";

/** 报名卡上填到一半的内容；没动过的没有，照账号昵称或上次交的显示。 */
export interface CEETournamentEnrollDraft {
  label?: string;
  team?: string;
  code?: string;
  /** 打开着哪张表：改用邀请码，或修改还没审核的报名。 */
  form?: "invite" | "edit";
}
const BLANK: CEETournamentEnrollDraft = {};

/** 报名卡开赛后换了位置、切到别的页签再回来，都接着上次填到的地方。 */
export function useCEETournamentEnrollDraft(tournamentId: string) {
  const key = ceeTournamentEnrollKey(tournamentId);
  const { put, drop } = useCEETournamentDraftStore.getState();
  const kept = useCEETournamentDraftStore(({ drafts }) => drafts[key]);
  const draft = kept ? (kept.list[0]!.value as CEETournamentEnrollDraft) : BLANK;
  return {
    draft,
    edit: (change: CEETournamentEnrollDraft) =>
      put(key, ceeTournamentOwnDraft({ ...draft, ...change }, false)),
    discard: () => drop(key),
  };
}
