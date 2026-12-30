import { useEffect, useMemo } from "react";
import { tournamentMatchPath, tournamentPath } from "@/lib/tournament/Labels";
import { useCEEStore } from "@/stores/UseCEEStore";
import {
  CEE_TOURNAMENT_DRAFT_TEXT,
  ceeTournamentDraftKey,
  useCEETournamentDraftStore,
  type CEETournamentDraftBasis,
  type CEETournamentDraftPart,
  type CEETournamentStoredDraft,
} from "@/stores/UseCEETournamentDraftStore";
import { useCEETournamentForm, type CEETournamentForm } from "./UseCEETournamentForm";
import { useTabShown } from "./UseTabShown";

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
function basisOf(
  draft: CEETournamentDraftBasis,
  saved: string,
  latest: number,
  sawConflict: boolean
) {
  const { base, revision, stored, refused } = draft;
  if (latest <= revision) return draft;
  if (stored) {
    // 整表成功只写下一号，服务端可能规范化内容。跳过这一号时，不能把别人的修改算作自己的。
    const accepted = JSON.stringify(stored.value);
    if (latest > revision + 1 && saved !== accepted)
      return { base: accepted, revision: revision + 1, stored: null, refused: false };
  } else if (saved !== base && !(refused && sawConflict)) return draft;
  return { base: saved, revision: latest, stored: null, refused: false };
}

function forgetPreview(key: string, preview: CEETournamentStoredDraft["preview"]) {
  const { drafts, patch } = useCEETournamentDraftStore.getState();
  if (preview && drafts[key]?.preview === preview) patch(key, { preview: undefined });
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
    latest > kept.revision;
  const draft = settled ? undefined : kept;
  const step = draft?.list[draft.at];
  const shown = useTabShown();
  const { submit, ...form } = useCEETournamentForm(undefined, (code) => {
    if (
      code === "TOURNAMENT_CHANGED" &&
      step &&
      useCEETournamentDraftStore.getState().drafts[key]?.saving === step
    )
      patch(key, { refused: true });
  });
  // 推送先于回执时，仍按实际发出的版本认领这次保存。只有本页看到冲突说明后才能接受新版本。
  const { base, revision, stored, refused } = !draft
    ? { base: savedText, revision: latest, stored: null, refused: false }
    : draft.saving
      ? draft
      : basisOf(draft, savedText, latest, shown && form.error !== null);
  const preview =
    draft?.preview?.latest === latest && draft.preview.revision === revision
      ? draft.preview
      : undefined;
  const loss = preview && !draft?.saving ? form.loss : null;
  // 离开页面仍然保留草稿，只有看过清单的那次会话可以确认。
  useEffect(() => () => forgetPreview(key, preview), [key, preview]);
  const value = draft ? (draft.list[draft.at]!.value as T) : saved;
  const dirty =
    draft !== undefined &&
    (!!draft.saving ||
      JSON.stringify(value) !== (stored ? JSON.stringify(stored.value) : savedText));
  useEffect(() => {
    if (!kept || useCEETournamentDraftStore.getState().drafts[key] !== kept) return;
    if (settled) drop(key);
    else if (kept.revision !== revision || kept.dirty !== dirty || kept.preview !== preview)
      patch(key, { base, revision, stored, refused, dirty, preview });
  }, [key, kept, settled, base, revision, stored, refused, dirty, preview, drop, patch]);
  const go = (at: number) => () => {
    form.reset();
    patch(key, { at, preview: undefined });
  };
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
      put(key, { ...basis, list: steps, at: steps.length - 1, dirty: true, preview: undefined });
    },
    undo: draft && draft.at > 0 ? go(draft.at - 1) : null,
    redo: draft && draft.at < draft.list.length - 1 ? go(draft.at + 1) : null,
    discard: () => {
      form.reset();
      drop(key);
    },
    form: {
      ...form,
      busy: form.busy || !!draft?.saving,
      loss,
      reset: () => {
        form.reset();
        forgetPreview(key, preview);
      },
      submit: async (type, payload) => {
        const sent = useCEETournamentDraftStore.getState().drafts[key];
        if (
          !sent ||
          sent.saving ||
          !step ||
          sent.list[sent.at] !== step ||
          sent.revision !== revision
        )
          return;
        const request =
          type === "cee.tournament.stages" && "stages" in payload
            ? { latest, revision, stages: JSON.stringify(payload.stages) }
            : undefined;
        if (
          "force" in payload &&
          payload.force &&
          (!loss ||
            !request ||
            !preview ||
            sent.preview !== preview ||
            preview.stages !== request.stages ||
            payload.tournamentId !== tournamentId ||
            !("revision" in payload) ||
            payload.revision !== revision)
        )
          return;
        patch(key, { saving: step, preview: request, refused: false });
        const done = await submit(type, payload);
        if (useCEETournamentDraftStore.getState().drafts[key]?.saving !== step) {
          form.reset();
          return;
        }
        patch(key, { saving: undefined, ...(done && { stored: step, preview: undefined }) });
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
