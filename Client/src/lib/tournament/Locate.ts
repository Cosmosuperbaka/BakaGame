import type {
  CEETournamentListEntry,
  CEETournamentMatchEntry,
  CEETournamentMatchView,
  CEETournamentNode,
  CEETournamentPlaying,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import { nodeTitle } from "./Labels";

/** 赛程里的一场叫什么：主办方起过名字的照他的，还没排对局的按轮次叫。 */
export const matchTitle = (
  node: CEETournamentNode,
  stage: Pick<CEETournamentStageView, "format" | "nodes">,
  match: Pick<CEETournamentMatchEntry, "title"> | undefined
): string => match?.title ?? node.plan?.title ?? nodeTitle(node, stage);

/** 有几个真正比赛的阶段，只分组的不算。 */
export const contestedStageCount = (stages: readonly Pick<CEETournamentStageView, "format">[]) =>
  stages.filter(({ format }) => format.kind !== "split").length;

/** 一场对局怎么叫：`tag` 是所在的阶段或「表演赛」，画成标签；标题里本来就写着的不再重复，为 null。 */
export interface MatchName {
  tag: string | null;
  title: string;
}
const named = (title: string, tag: string | null): MatchName => ({
  tag: tag !== null && !title.includes(tag) ? tag : null,
  title,
});
/** 只能写一行字的地方，与念给读屏的。 */
export const matchNameText = ({ tag, title }: MatchName): string =>
  tag === null ? title : `${tag} · ${title}`;

/** 不止一个阶段在比赛时带上阶段名，不然两个小组的「第 1 轮第 1 场」分不清。 */
export const matchName = (title: string, stageName: string | null, stages: number): MatchName =>
  named(title, stages > 1 ? stageName : null);

/** 表演赛不在赛程里，单列一行时要说明。 */
const exhibitionName = (title: string): MatchName => named(title, "表演赛");

/** 对局页与回放的标题，和主页、选场条的叫法一样；表演赛在旁边另有说明，这里只写主办方起的名字。 */
export const matchViewName = ({
  title,
  stageName,
  stages,
  exhibition,
}: Pick<CEETournamentMatchView, "title" | "stageName" | "stages" | "exhibition">): MatchName =>
  exhibition ? named(title, null) : matchName(title, stageName, stages);

/** 大厅卡片上正在打的那一场，和赛事页里的叫法一样。 */
export const playingName = (
  { title, stageName }: Pick<CEETournamentPlaying, "title" | "stageName">,
  outline: CEETournamentListEntry["outline"]
): MatchName =>
  stageName === null
    ? exhibitionName(title)
    : matchName(title, stageName, outline.filter(({ kind }) => kind !== "split").length);

export interface MatchPlace {
  title: string;
  /** 旁边没写在哪个阶段时用这个。 */
  name: MatchName;
  /** `name` 写成一行字。 */
  full: string;
  /** 在哪个阶段。 */
  place: string;
  /** 还没安排对局时没有。 */
  match: CEETournamentMatchEntry | undefined;
  /** 所在的阶段；没挂在哪个阶段旁边的表演赛没有。 */
  stage: CEETournamentStageView | undefined;
  /** 表演赛没有场次。 */
  node: CEETournamentNode | undefined;
}

/**
 * 哪一场已经照这一场的赛果开打了：淘汰赛的席位一开始就写明从哪一场来，顺着找得到，轮空的接着往下找。
 * 有它在，这一场不能再改判。瑞士轮、抽签与混战看不出谁接着谁，由服务端拒绝时说明。
 */
export function begunAfter(
  { stages, matches }: Pick<CEETournamentView, "stages" | "matches">,
  nodeId: string
): { matchId: string; title: string } | null {
  const stage = stages.find(({ nodes }) => nodes.some(({ id }) => id === nodeId));
  if (!stage) return null;
  const queue = [nodeId];
  for (const from of queue)
    for (const node of stage.nodes) {
      if (!node.slots.some(({ source }) => source && "node" in source && source.node === from))
        continue;
      if (node.status === "bye") queue.push(node.id);
      const match = matches.find(({ id }) => id === node.matchId);
      if (match?.begun) return { matchId: match.id, title: match.title };
    }
  return null;
}

/** 按场次或对局编号找到这一场：叫什么、在哪个阶段。已经删掉的为 null。 */
export function locateMatch(
  { stages, matches }: Pick<CEETournamentView, "stages" | "matches">,
  { nodeId, matchId }: { nodeId: string | null; matchId: string | null }
): MatchPlace | null {
  const match = matches.find(({ id }) => id === matchId);
  // 已点开具体对局时，原场次上的新安排不能接手它的确认和编辑。
  if (matchId !== null && !match) return null;
  const wanted = match ? match.nodeId : nodeId;
  for (const stage of stages) {
    const node = stage.nodes.find(({ id }) => id === wanted);
    if (node) {
      // 点开时还没安排、弹窗开着时排好了的，也找得到。
      const arranged = match ?? matches.find((entry) => entry.nodeId === node.id);
      const title = matchTitle(node, stage, arranged);
      const name = matchName(title, stage.name, contestedStageCount(stages));
      return {
        title,
        name,
        full: matchNameText(name),
        place: stage.name,
        match: arranged,
        stage,
        node,
      };
    }
  }
  if (!match) return null;
  const stage = stages.find(({ id }) => id === match.exhibition?.stageId);
  const name = exhibitionName(match.title);
  return {
    title: match.title,
    name,
    full: matchNameText(name),
    place: stage ? `${stage.name} · 表演赛` : "表演赛",
    match,
    stage,
    node: undefined,
  };
}
