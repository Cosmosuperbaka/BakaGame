import type {
  CEETournamentMatchEntry,
  CEETournamentMemberView,
  CEETournamentSelfView,
  CEETournamentView,
} from "@bakagame/shared";
import type { TournamentEntrants } from "./Entrants";
import { spotlightMatches } from "./Spotlight";

export interface OwnMatch {
  match: CEETournamentMatchEntry;
  /** 上场作答的选手，还是执裁或转播的工作人员。 */
  playing: boolean;
}

/**
 * 本人接下来要进场的对局，正在打的在前，其余按开打的先后。
 * 能管理的人哪一场都进得去，但只有兼着裁判或导播的才算自己的事。
 */
export function ownMatches(
  matches: readonly CEETournamentMatchEntry[],
  self: Pick<CEETournamentSelfView, "enter" | "member"> | null,
  own: ReadonlySet<string>
): OwnMatch[] {
  if (!self) return [];
  const { member } = self;
  const crew = member?.staff.some((role) => role !== "admin") ?? false;
  const enter = new Set(self.enter);
  const { live, next } = spotlightMatches(matches);
  return [...live, ...next].flatMap((match) => {
    if (!enter.has(match.id)) return [];
    const subIn =
      member !== null &&
      (match.substitutions?.some(({ memberId }) => memberId === member.id) ?? false);
    const subOut =
      member !== null &&
      (match.substitutions?.some(({ originalId }) => originalId === member.id) ?? false);
    const playing = subIn
      ? true
      : subOut
        ? false
        : match.exhibition
          ? match.exhibition.sides.some(({ memberIds }) => member && memberIds.includes(member.id))
          : match.entrantIds.some((id) => own.has(id));
    return playing || crew ? [{ match, playing }] : [];
  });
}

export interface OwnOutlook {
  text: string;
  /** 后面还要上场。 */
  playing: boolean;
}
/**
 * 参赛的人接下来等什么。已经排好时间的另有进场的卡片，这里为 null；
 * 对手定了、只差时间的写出对手；其余是等裁定、等排对局，或已经打完了。
 */
export function ownOutlook(
  { stages, matches, boards }: Pick<CEETournamentView, "stages" | "matches" | "boards">,
  own: ReadonlySet<string>,
  entrants: TournamentEntrants
): OwnOutlook | null {
  const mine = matches.filter(
    ({ entrantIds, exhibition }) => !exhibition && entrantIds.some((id) => own.has(id))
  );
  if (mine.some(({ status }) => status === "live" || status === "waiting")) return null;
  if (mine.some(({ status }) => status === "expired"))
    return { text: "上一场到时间还没分出胜负，等主办方裁定。", playing: true };
  const nodes = stages
    .flatMap((stage) => stage.nodes)
    .filter(({ slots }) => slots.some(({ entrantId }) => entrantId !== null && own.has(entrantId)));
  const ready = nodes.find(({ status }) => status === "ready");
  if (ready) {
    const rivals = ready.slots.flatMap(({ entrantId }) =>
      entrantId === null || own.has(entrantId) ? [] : [entrants.get(entrantId)?.name ?? "已离开"]
    );
    const versus = rivals.length > 1 ? `是 ${rivals.length + 1} 方混战` : `对${rivals[0]}`;
    return { text: `下一场${versus}，时间待定`, playing: true };
  }
  const places = boards.flatMap(({ rows }) => rows.filter(({ entrantId }) => own.has(entrantId)));
  const coming = nodes.some(({ status }) => status === "pending" || status === "undrawn");
  if (!coming && places.length > 0 && places.every(({ settled }) => settled))
    return { text: "你的比赛都打完了，名次在「成绩排名」里。", playing: false };
  return { text: "等主办方排好下一场。", playing: true };
}

/** 参赛的人为什么退不了，与服务端的规则一致；可以退为 null。 */
export function withdrawBlock(
  { stages }: Pick<CEETournamentView, "stages">,
  { id, seated }: Pick<CEETournamentMemberView, "id" | "seated">
): string | null {
  if (seated) return "你已经上过场，不能退出了。";
  const locked = stages.some(
    ({ locked, entries }) =>
      locked && entries.some((entry) => entry.kind === "seeds" && entry.entrantIds.includes(id))
  );
  return locked ? "名单已经锁定，来不了就联系主办方。" : null;
}
