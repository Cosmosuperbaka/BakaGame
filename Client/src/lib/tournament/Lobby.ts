import type {
  CEETournamentDuty,
  CEETournamentInfo,
  CEETournamentListEntry,
} from "@bakagame/shared";
import {
  outlineText,
  TOURNAMENT_DUTY_TEXT,
  TOURNAMENT_LOBBY_PATH,
  TOURNAMENT_REGISTRATION_TEXT,
} from "./Labels";

// ==================== 锦标赛大厅 ====================

/** 首个即缺省页，不写进地址。 */
export const LOBBY_TABS = ["running", "official", "finished", "mine"] as const;
export type LobbyTab = (typeof LOBBY_TABS)[number];
export const LOBBY_TAB_TEXT: Record<LobbyTab, string> = {
  running: "进行中",
  official: "官方赛事",
  finished: "已结束",
  mine: "我的",
};

let rememberedTab: LobbyTab = "running";
/** 记下离开大厅时停在哪个页签，从赛事页返回时回到原页签以衔接标题过渡。 */
export function rememberTournamentLobby(tab: LobbyTab): void {
  rememberedTab = tab;
}
export function lastTournamentLobbyPath(): string {
  return rememberedTab === "running"
    ? TOURNAMENT_LOBBY_PATH
    : `${TOURNAMENT_LOBBY_PATH}?tab=${rememberedTab}`;
}

/** 正在打的最靠前，其次是谁都能报名的；凭邀请码加入的与报名截止的只是在等开赛。 */
const urgencyOf = ({ phase, applying, registration }: CEETournamentListEntry) =>
  phase === "running" ? 0 : applying && registration === "open" ? 1 : 2;

/** 大厅里的次序：没结束的先看眼下能做什么，再看谁先开始；结束的另列，最近的在前。 */
export function sortLobby(entries: readonly CEETournamentListEntry[]) {
  return {
    current: entries
      .filter(({ phase }) => phase !== "finished")
      .sort(
        (left, right) =>
          urgencyOf(left) - urgencyOf(right) ||
          right.live - left.live ||
          left.startAt - right.startAt
      ),
    finished: entries
      .filter(({ phase }) => phase === "finished")
      .sort((left, right) => right.endAt - left.endAt),
  };
}

/** 「瑞士轮 ×2、单败混战 → 双败」：同时进行的几个阶段并列，前后用箭头接上。 */
export function outlineSummary(outline: CEETournamentListEntry["outline"]): string {
  const layers = new Map<number, Map<string, number>>();
  for (const stage of outline) {
    const layer = layers.get(stage.layer) ?? new Map<string, number>();
    const text = outlineText(stage);
    layers.set(stage.layer, layer.set(text, (layer.get(text) ?? 0) + 1));
  }
  return [...layers]
    .sort(([left], [right]) => left - right)
    .map(([, layer]) =>
      [...layer].map(([text, count]) => (count > 1 ? `${text} ×${count}` : text)).join("、")
    )
    .join(" → ");
}

/** 怎么打：往届记录写着当年的赛制，其余按赛制图概括。 */
export const entryFormat = ({
  outline,
  chronicle,
}: Pick<CEETournamentListEntry, "outline" | "chronicle">): string =>
  chronicle?.format ?? outlineSummary(outline);

/** 本人在这个赛事里是谁。主办方什么都能做，不再逐项列身份。 */
export function dutiesText(duties: readonly CEETournamentDuty[]): string {
  const shown = duties.includes("owner")
    ? duties.filter((duty) => duty === "owner" || duty === "player")
    : duties;
  return shown.map((duty) => TOURNAMENT_DUTY_TEXT[duty]).join("、");
}

/** 想参加的人能不能报名；已经是选手、或报了名在等的不用再看。 */
export function entryRegistration({
  applying,
  registration,
  duties,
}: Pick<CEETournamentListEntry, "applying" | "registration" | "duties">): {
  text: string;
  open: boolean;
} | null {
  if (duties.includes("player") || duties.includes("applicant")) return null;
  if (registration !== "closed" && !applying) return { text: "报名已截止", open: false };
  const open = registration === "open";
  return { text: open ? "可以报名" : TOURNAMENT_REGISTRATION_TEXT[registration], open };
}

const DAY_MS = 86_400_000;
/** 留给报名的时间。 */
const NOTICE_DAYS = 3;
const SATURDAY = 6;

/** 新建赛事时先填好的样子：至少留三天报名，周六下午开赛，周日晚上结束。 */
export function newTournamentInfo(now: number): CEETournamentInfo {
  const start = new Date(now + NOTICE_DAYS * DAY_MS);
  start.setDate(start.getDate() + ((SATURDAY - start.getDay() + 7) % 7));
  start.setHours(14, 0, 0, 0);
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  end.setHours(22, 0, 0, 0);
  return {
    title: "",
    notice: "",
    startAt: start.getTime(),
    endAt: end.getTime(),
    visibility: "public",
    registration: { mode: "open", until: null, approval: true },
  };
}
