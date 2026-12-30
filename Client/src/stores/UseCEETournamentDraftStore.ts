import { create } from "zustand";
import { useAccountStore } from "./UseAccountStore";

// ==================== 赛事页没保存的草稿 ====================
// 只在内存里：离开赛事页再回来接着改，刷新或关掉就没了，所以关页面之前要拦一下。

/** 管理页上整表保存的几张表，与挑好还没保存的赛事通行证。 */
export const CEE_TOURNAMENT_DRAFT_TEXT = {
  format: "赛制",
  rules: "规则",
  people: "队伍",
  info: "赛事信息",
  pickem: "赛事通行证的设置",
  stars: "奖项",
  pick: "竞猜的选择",
} as const;
export type CEETournamentDraftPart = keyof typeof CEE_TOURNAMENT_DRAFT_TEXT;
const PARTS = Object.keys(CEE_TOURNAMENT_DRAFT_TEXT) as CEETournamentDraftPart[];
type SheetPart = Exclude<CEETournamentDraftPart, "pick">;

export interface CEETournamentDraftStep {
  value: unknown;
  merge?: string;
}
/** 照着哪一份改的。 */
export interface CEETournamentDraftBasis {
  /** 那时存着的内容，写成文本好比对。 */
  base: string;
  /** 那一份的修订号；别处先改过时服务端凭它拒绝。 */
  revision: number;
  /** 已经存好的是哪一步，等推送带回来。 */
  stored: CEETournamentDraftStep | null;
  /** 因为别处先改过被拒了，看到新的一份就换成照着它改。 */
  refused: boolean;
}
export interface CEETournamentStoredDraft extends CEETournamentDraftBasis {
  list: readonly CEETournamentDraftStep[];
  /** 在途请求只属于发出时的草稿。期间可以续写，放弃或换账号后回执不再生效。 */
  saving?: CEETournamentDraftStep;
  /** 请求预览作废清单时看到的版本与提交内容。编辑、撤销、重做或换版本都会作废。 */
  preview?: { latest: number; revision: number; stages: string };
  /** 正停在第几步。 */
  at: number;
  /** 与已经存着的不一样，丢了可惜。 */
  dirty: boolean;
}

/** 只管自己的草稿（竞猜的选择、报名）：没有别处先改过一说，也不留撤销。 */
export const ceeTournamentOwnDraft = (
  value: unknown,
  dirty: boolean
): CEETournamentStoredDraft => ({
  list: [{ value }],
  at: 0,
  base: "",
  revision: 0,
  stored: null,
  refused: false,
  dirty,
});

export const ceeTournamentDraftKey = (tournamentId: string, part: SheetPart) =>
  `${tournamentId}/${part}`;
/** 赛事通行证一个阶段一份选择，各存各的。 */
export const ceeTournamentPickKey = (tournamentId: string, predictionId = "") =>
  `${tournamentId}/${"pick" satisfies CEETournamentDraftPart}/${predictionId}`;

/** 填到一半的报名：几个字而已，丢了不可惜，离开时不提醒也不拦。 */
export const ceeTournamentEnrollKey = (tournamentId: string) => `${tournamentId}/enroll`;

interface DraftStore {
  drafts: Readonly<Record<string, CEETournamentStoredDraft>>;
  put: (key: string, draft: CEETournamentStoredDraft) => void;
  patch: (key: string, patch: Partial<CEETournamentStoredDraft>) => void;
  drop: (key: string) => void;
  /** 离开赛事页：没有实际改动的放下，返回还留着草稿的是哪几样。 */
  leave: (tournamentId: string) => CEETournamentDraftPart[];
  /** 赛事没了：它的草稿存不了也放弃不了，一起丢掉。 */
  forget: (tournamentId: string) => void;
}

const without = (drafts: DraftStore["drafts"], gone: (key: string) => boolean) =>
  Object.fromEntries(Object.entries(drafts).filter(([key]) => !gone(key)));

export const useCEETournamentDraftStore = create<DraftStore>((set, get) => ({
  drafts: {},
  put: (key, draft) => set(({ drafts }) => ({ drafts: { ...drafts, [key]: draft } })),
  patch: (key, patch) => {
    const draft = get().drafts[key];
    if (draft) get().put(key, { ...draft, ...patch });
  },
  drop: (key) => {
    if (get().drafts[key]) set(({ drafts }) => ({ drafts: without(drafts, (at) => at === key) }));
  },
  leave: (tournamentId) =>
    PARTS.filter((part) => {
      const keys = Object.keys(get().drafts).filter((key) =>
        `${key}/`.startsWith(`${tournamentId}/${part}/`)
      );
      for (const key of keys) if (!get().drafts[key]!.dirty) get().drop(key);
      return keys.some((key) => get().drafts[key]);
    }),
  forget: (tournamentId) =>
    set(({ drafts }) => ({ drafts: without(drafts, (key) => key.startsWith(`${tournamentId}/`)) })),
}));

const warn = (event: BeforeUnloadEvent) => event.preventDefault();
useCEETournamentDraftStore.subscribe(({ drafts }) => {
  if (Object.values(drafts).some(({ dirty }) => dirty)) addEventListener("beforeunload", warn);
  else removeEventListener("beforeunload", warn);
});

/** 草稿是谁的。会话过期后重新登录同一个账号还能接着改，换成别人就丢掉。 */
let owner = useAccountStore.getState().profile?.id;
useAccountStore.subscribe(({ profile }) => {
  if (!profile || profile.id === owner) return;
  owner = profile.id;
  useCEETournamentDraftStore.setState({ drafts: {} });
});
