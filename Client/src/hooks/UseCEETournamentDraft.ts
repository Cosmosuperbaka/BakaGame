import { useEffect, useMemo } from "react";
import { tournamentMatchPath, tournamentPath } from "@/lib/tournament/Labels";
import { useCEEStore } from "@/stores/UseCEEStore";
import {
  CEE_TOURNAMENT_DRAFT_TEXT,
  ceeTournamentDraftKey,
  useCEETournamentDraftStore,
  type CEETournamentDraftBasis,
  type CEETournamentDraftPart,
} from "@/stores/UseCEETournamentDraftStore";
import { useCEETournamentForm, type CEETournamentForm } from "./UseCEETournamentForm";

/** 能退回去的步数。 */
const STEPS = 100;

export interface CEETournamentDraft<T> {
  value: T;
  /** 与已经存着的不一样，还没存。 */
  dirty: boolean;
  /** 换成新的一份，算一步；`merge` 相同的接连几笔（一个字一个字地改名字）并成一步。 */
  change: (next: T, merge?: string) => void;
  /** 没有可退、可重做的为 null。 */
  undo: (() => void) | null;
  redo: (() => void) | null;
  /** 放弃修改，回到已经存着的那一份。 */
  discard: () => void;
  form: CEETournamentForm;
  /** 提交时带上：照着哪一份改的。 */
  revision: number;
}

/** 推送带来新的一号以后，草稿算是照着哪一份改的。 */
function basisOf(draft: CEETournamentDraftBasis, saved: string, latest: number) {
  const { base, revision, stored, refused } = draft;
  // 四张表共用一个修订号：这张表的内容没变，就只是别的表动过，跟上就行。存好以后又接着改的、
  // 被拒后看过说明的，往后也算照着新的这一份。其余的停在原来那一号，交上去由服务端拦下。
  return latest !== revision && (saved === base || stored !== null || refused)
    ? { base: saved, revision: latest, stored: null, refused: false }
    : { base, revision, stored, refused };
}

/**
 * 管理页上的整表草稿：没动过时跟着推送走，改了第一笔就停在那一刻；
 * 存好、推送到了再接着跟，中间不闪回旧的。等回应的时候还能接着改，后改的仍算没保存。
 * 草稿存在页面之外，离开赛事页再回来还能接着改。
 */
export function useCEETournamentDraft<T>(
  tournamentId: string,
  part: Exclude<CEETournamentDraftPart, "pick">,
  saved: T,
  latest: number
): CEETournamentDraft<T> {
  const key = ceeTournamentDraftKey(tournamentId, part);
  const { put, patch, drop } = useCEETournamentDraftStore.getState();
  const kept = useCEETournamentDraftStore(({ drafts }) => drafts[key]);
  const savedText = useMemo(() => JSON.stringify(saved), [saved]);
  // 存好的那一步已经由推送带回来了，之后也没再改：草稿到此为止。
  const settled =
    kept !== undefined &&
    kept.stored !== null &&
    kept.stored === kept.list[kept.at] &&
    latest !== kept.revision;
  const draft = settled ? undefined : kept;
  const { base, revision, stored, refused } = basisOf(
    draft ?? { base: savedText, revision: latest, stored: null, refused: false },
    savedText,
    latest
  );
  const value = draft ? (draft.list[draft.at]!.value as T) : saved;
  const dirty =
    draft !== undefined &&
    JSON.stringify(value) !== (stored ? JSON.stringify(stored.value) : savedText);
  useEffect(() => {
    if (settled) drop(key);
    else patch(key, { base, revision, stored, refused, dirty });
  }, [key, settled, base, revision, stored, refused, dirty, drop, patch]);
  const { submit, ...form } = useCEETournamentForm(undefined, (code) => {
    // 别处先改过。
    if (code === "TOURNAMENT_CHANGED") patch(key, { refused: true });
  });
  const go = (at: number) => () => patch(key, { at });
  return {
    value,
    dirty,
    change: (next, merge) => {
      form.reset();
      const current = settled ? undefined : useCEETournamentDraftStore.getState().drafts[key];
      const { list, at } = current ?? { list: [{ value: saved }], at: 0 };
      const continuing = merge !== undefined && list[at]!.merge === merge;
      const before = list.slice(0, continuing ? at : at + 1);
      const steps = [...before, { value: next, merge }].slice(-STEPS);
      const basis = current ?? { base, revision, stored, refused };
      put(key, { ...basis, list: steps, at: steps.length - 1, dirty: true });
    },
    undo: draft && draft.at > 0 ? go(draft.at - 1) : null,
    redo: draft && draft.at < draft.list.length - 1 ? go(draft.at + 1) : null,
    discard: () => {
      form.reset();
      drop(key);
    },
    form: {
      ...form,
      submit: async (type, payload) => {
        const sent = useCEETournamentDraftStore.getState().drafts[key];
        const done = await submit(type, payload);
        if (done && sent) patch(key, { stored: sent.list[sent.at]! });
        return done;
      },
    },
    revision,
  };
}

/** 离开赛事页时还有没保存的，说一声草稿留着；不拦着人走。 */
export function useCEETournamentDraftNotice(tournamentId: string) {
  useEffect(
    () => () => {
      // 赛事页还开着（只是重新挂载）就不算离开；进了某一场的对局页算。
      const { pathname } = location;
      const inside = pathname.startsWith(tournamentPath(tournamentId));
      if (inside && !pathname.startsWith(tournamentMatchPath(tournamentId, ""))) return;
      const parts = useCEETournamentDraftStore.getState().leave(tournamentId);
      if (!parts.length) return;
      const names = parts.map((part) => CEE_TOURNAMENT_DRAFT_TEXT[part]).join("、");
      useCEEStore.getState().showToast(`${names}还没保存，草稿先留着`, "info");
    },
    [tournamentId]
  );
}
