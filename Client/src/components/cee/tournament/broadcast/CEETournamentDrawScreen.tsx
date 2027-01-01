import { useEffect, useId, useState, type CSSProperties } from "react";
import {
  AnimatePresence,
  LayoutGroup,
  motion,
  PresenceContext,
  useIsPresent,
  useReducedMotion,
} from "framer-motion";
import { Check } from "lucide-react";
import type {
  CEETournamentDrawView,
  CEETournamentStageView,
  CEETournamentView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS, ceeTournamentDrawOrder } from "@bakagame/shared/values";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { fadeSwap, fuseBurn, receiptMark, slipFlip } from "@/lib/motion/NamedMoves";
import { spring } from "@/lib/motion/Transitions";
import {
  drawGroups,
  drawPlace,
  drawPots,
  drawRule,
  drawSpot,
  type DrawGroup,
} from "@/lib/tournament/Draws";
import { tournamentEntrants, type TournamentEntrant } from "@/lib/tournament/Entrants";
import { drawsPlaces, drawTitle, heatText, range } from "@/lib/tournament/Labels";
import {
  formatMatchTime,
  formatTournamentClock,
  formatTournamentWait,
} from "@/lib/tournament/Time";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentOfficialMark } from "../CEETournamentOfficialMark";
import "./CEETournamentDrawScreen.css";

type Draw = CEETournamentDrawView;
type Stage = CEETournamentStageView;

const STEP_SECONDS = CEE_TOURNAMENT_LIMITS.drawStepMs / 1000;
const DAY_SECONDS = 86_400;
/** 名字落位后画面停多久，再转去下一签要落的那一页；要赶在自动揭晓的下一签之前。 */
const LINGER_MS = 1_200;
/** 一屏放不下、又没有哪一格要盯着时，每一页停多久。 */
const PAGE_MS = 7_000;
/** 一叠签最多露出几层纸边。 */
const PILE_EDGES = 3;
/** 签池一页最多几行。 */
const POOL_ROWS = 4;

// ---------- 排版：名字要大，一页放不下就分页 ----------

/** 一面纸上给签位留的地方、最高的一行与最大的名字，都是 1920×1080 画面上的像素；留白在样式表里。 */
interface Sheet {
  width: number;
  height: number;
  line: number;
  name: number;
}
const SPREAD: Sheet = { width: 960, height: 730, line: 120, name: 46 };
const RESULT: Sheet = { width: 1650, height: 640, line: 170, name: 60 };
const COLUMN_GAP = 48;
const INNER_GAP = 24;
/** 一行里名字以外的地方：两头的留白与序号。 */
const INDEX_ROOM = 88;
/** 名字后面至少空出这么多，才写得下队员。 */
const MEMBERS_ROOM = 180;
const MOST_COLUMNS = 4;
const MOST_INNER = 4;
/** 一场（一组）的签位最多一起摆几个，再多就分到下一页。 */
const MOST_SLOTS = 32;
const NARROW_SLOTS = 12;
/** 窄屏一页最多几行，签和它要落进去的那一格才能同屏。 */
const NARROW_LINES = 14;

/** 一场（一组）的签位，或者它的一截；`from` 是这一截从第几位起。 */
interface Block {
  group: number;
  from: number;
  title: string;
  size: number;
}
interface Fit {
  columns: number;
  rows: number;
  /** 一场里的签位再分几列、每列几行。 */
  inner: number;
  lines: number;
  title: number;
  gap: number;
  name: number;
  /** 最长的名字后面还剩多少地方。 */
  spare: number;
}
interface Plan extends Fit {
  pages: Block[][];
}

/** 平均分成几份，每份不超过 `most`：最后一份不会只剩一个零头。 */
function shares<T>(items: readonly T[], most: number): T[][] {
  const each = Math.ceil(items.length / Math.ceil(items.length / most));
  return Array.from({ length: Math.ceil(items.length / each) }, (_, index) =>
    items.slice(index * each, (index + 1) * each)
  );
}
const blocksOf = (groups: readonly DrawGroup[], most: number): Block[] =>
  groups.flatMap(({ title, slots }, group) => {
    const parts = shares(slots, most);
    return parts.map(({ length: size }, index) => ({
      group,
      from: index * parts[0]!.length,
      title,
      size,
    }));
  });

/** 名字大约占几个汉字宽：英文、数字与半角标点按大半个字算。 */
const emsOf = (name: string): number =>
  [...name].reduce((sum, char) => sum + (char.codePointAt(0)! < 0x2e80 ? 0.62 : 1), 0);

/** 这几场摆在一面纸上，怎么分栏名字最大；一样大时少分几栏，长名字放得下。 */
function fitSheet(count: number, slots: number, ems: number, sheet: Sheet): Fit {
  const fits = range(1, Math.min(count, MOST_COLUMNS)).flatMap((columns) =>
    range(1, MOST_INNER).map((inner): Fit => {
      const rows = Math.ceil(count / columns);
      const lines = Math.ceil(slots / inner);
      const [title, gap] = rows > 2 ? [42, 20] : [56, 32];
      const block = (sheet.height - gap * (rows - 1)) / rows - title;
      const column = (sheet.width - COLUMN_GAP * (columns - 1)) / columns;
      const room = (column - INNER_GAP * (inner - 1)) / inner - INDEX_ROOM;
      const line = Math.min(sheet.line, block / lines);
      const name = Math.floor(Math.min(sheet.name, line * 0.5, room / ems));
      return { columns, rows, inner, lines, title, gap, name, spare: room - name * ems };
    })
  );
  return fits.reduce((best, fit) => (fit.name > best.name ? fit : best));
}

/** 页数能少就少，名字小到看不清才多分一页。 */
function planSheet(groups: readonly DrawGroup[], ems: number, sheet: Sheet, least: number): Plan {
  const blocks = blocksOf(groups, MOST_SLOTS);
  const slots = Math.max(...blocks.map(({ size }) => size));
  for (let pages = 1; ; pages += 1) {
    const most = Math.ceil(blocks.length / pages);
    const fit = fitSheet(most, slots, ems, sheet);
    if (fit.name >= least || most === 1) return { ...fit, pages: shares(blocks, most) };
  }
}
/** 窄屏一栏到底，行高固定。 */
function planNarrow(groups: readonly DrawGroup[]): Plan {
  const blocks = blocksOf(groups, NARROW_SLOTS);
  const slots = Math.max(...blocks.map(({ size }) => size));
  const inner = slots > 6 ? 2 : 1;
  const lines = Math.ceil(slots / inner);
  const pages = shares(blocks, Math.max(1, Math.floor(NARROW_LINES / (lines + 1))));
  const rows = pages[0]!.length;
  return { columns: 1, rows, inner, lines, title: 36, gap: 14, name: 19, spare: 0, pages };
}

// ---------- 这一刻的抽签 ----------

interface Scene {
  draw: Draw;
  stage: Stage;
  groups: readonly DrawGroup[];
  order: ReturnType<typeof ceeTournamentDrawOrder>;
  /** 按抽出的先后排，没揭晓的为 null。 */
  ids: readonly (string | null)[];
  /** 已经落进格子的有几签；比揭晓的少一签时，那一签正亮在台上。 */
  landed: number;
  /** 全部揭晓、最后一签也落稳了。 */
  finished: boolean;
  narrow: boolean;
  entrantOf: (id: string) => TournamentEntrant;
}

/**
 * 还没开抽时，各场几方照赛程里已经列出的场次摆空位：混战会有凑不满的一场，不能按人数去猜。
 * 赛程里还没有这一轮、或者和签数对不上的就不摆。抽签位的只抽一次，空位另有算法。
 */
function withBlanks(draw: Draw, stage: Stage): Draw {
  if (draw.groups.length || drawsPlaces(stage)) return draw;
  const groups = stage.nodes
    .filter(
      ({ id, slots }) =>
        id.startsWith(`${stage.id}-${draw.round}-`) &&
        slots.every(({ entrantId }) => entrantId === null)
    )
    .sort((left, right) => left.index - right.index)
    .map(({ slots }) => slots.map(() => null));
  return draw.total && groups.flat().length !== draw.total ? draw : { ...draw, groups };
}

/**
 * 已经落位几签，以及画面是不是可以转去下一格了。进来时揭晓过的直接在位，不重播；
 * 之后每来一签先在台上亮一会儿，看清是谁再落下去。
 */
function useReveal(revealed: number): { landed: number; settled: boolean } {
  const still = useReducedMotion();
  const [landed, setLanded] = useState(revealed);
  const [settled, setSettled] = useState(revealed);
  // 这一轮作废重来：从头跟起，不拿上一回的进度往下接。
  if (landed > revealed) {
    setLanded(revealed);
    setSettled(revealed);
  }
  useEffect(() => {
    if (landed >= revealed) return;
    const timer = setTimeout(() => setLanded(revealed), slipFlip.hold * 1000);
    return () => clearTimeout(timer);
  }, [landed, revealed]);
  const shown = still ? revealed : Math.max(landed, revealed - 1);
  useEffect(() => {
    if (settled === shown) return;
    const timer = setTimeout(() => setSettled(shown), LINGER_MS);
    return () => clearTimeout(timer);
  }, [settled, shown]);
  return { landed: shown, settled: settled === shown };
}

/** 现在看第几页：有要盯着的那一页就停在那里，没有就一页页轮着看。 */
function useCycle(count: number, follow: number | null): number {
  const [turn, setTurn] = useState(follow ?? 0);
  if (follow !== null && follow !== turn) setTurn(follow);
  useEffect(() => {
    if (follow !== null || count < 2) return;
    const timer = setInterval(() => setTurn((current) => current + 1), PAGE_MS);
    return () => clearInterval(timer);
  }, [count, follow]);
  return (follow ?? turn) % count;
}

// ---------- 书眉 ----------

/** 哪个赛事、哪个阶段的哪一轮，揭到了第几签。 */
function Masthead({ view, scene }: { view: CEETournamentView; scene: Scene }) {
  const { draw, stage, landed, finished } = scene;
  const { format } = stage;
  const title = drawTitle(draw.round, stage);
  const scheduled = draw.status === "scheduled";
  return (
    <>
      <header className="cee-drawcast-head">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-3">
            <h1 className="min-w-0 truncate font-serif text-3xl leading-tight font-bold">
              {view.info.title}
            </h1>
            {view.official ? <CEETournamentOfficialMark /> : null}
          </div>
          <p className="mt-1 flex flex-wrap items-baseline gap-x-3 text-xl">
            {stage.name === title ? null : (
              <span className="max-w-full truncate text-muted-foreground">{stage.name}</span>
            )}
            <span className="shrink-0 font-semibold">{title}</span>
            {format.kind !== "split" && format.size > 2 ? (
              <span className="shrink-0 text-base text-muted-foreground">
                {heatText(format.size)}
              </span>
            ) : null}
          </p>
        </div>
        <div className="shrink-0 text-right">
          <p className="flex items-center justify-end gap-2 text-base text-muted-foreground">
            {scheduled || finished ? null : <CEETournamentLiveDot />}
            {scheduled ? "待抽签" : finished ? "抽签完成" : "正在抽签"}
          </p>
          {scheduled ? null : (
            <p className="flex items-baseline justify-end gap-2 font-serif text-xl text-muted-foreground tabular-nums">
              <span>已揭晓</span>
              <span className="text-4xl leading-none font-semibold text-foreground">{landed}</span>
              <span>/ {draw.total}</span>
            </p>
          )}
        </div>
      </header>
      <div aria-hidden="true" className="cee-drawcast-rule">
        <motion.span
          className="cee-drawcast-progress"
          initial={false}
          animate={{ scaleX: draw.total ? landed / draw.total : 0 }}
          transition={spring.settle}
        />
      </div>
    </>
  );
}

// ---------- 左页：揭签 ----------

interface SlipFace extends TournamentEntrant {
  /** 抽到了哪里。 */
  place: string;
  number: number;
}
const Seal = () => (
  <span aria-hidden="true" className="cee-drawcast-back">
    <span className="cee-drawcast-seal">签</span>
  </span>
);

/**
 * 翻开的签：名字，与盖上去的去处。收走时名字已经往格子里飞了，纸上不再留一份。
 * `layoutDependency` 让每秒一次的读秒刷新不去重新量位置；签上与格子里的取值必须不同，
 * 一样的话 framer-motion 当作没有换地方，名字就不飞了。
 */
function OpenSlip({ id, name, members, place, number }: SlipFace) {
  const present = useIsPresent();
  return (
    <motion.div className="cee-drawcast-slip cee-drawcast-open" {...slipFlip.open}>
      <span className="cee-drawcast-face">
        <span className="text-muted-foreground tabular-nums">第 {number} 签</span>
        {present ? (
          <motion.span
            layoutId={id}
            layoutDependency="slip"
            transition={spring.settle}
            style={{ "--ems": emsOf(name) } as CSSProperties}
            className="cee-drawcast-drawn font-serif font-semibold"
          >
            {name}
          </motion.span>
        ) : null}
        {members.length ? (
          <span className="cee-drawcast-members truncate text-muted-foreground">
            {members.join("、")}
          </span>
        ) : null}
        <motion.span {...slipFlip.stamp} className="cee-drawcast-stamp font-serif font-semibold">
          {place}
        </motion.span>
      </span>
      <Seal />
    </motion.div>
  );
}

/** 台上的一叠签：最上面那张背面朝上等着，揭晓时翻过来；底下还剩几张看得出来，抽完就空了。 */
function Pile({ open, landed, left }: { open: SlipFace | null; landed: number; left: number }) {
  const rest = Math.max(0, left - 1);
  return (
    <div className="cee-drawcast-pile" data-rest={Math.min(rest, PILE_EDGES)}>
      {rest ? (
        <div className="cee-drawcast-slip cee-drawcast-under">
          <Seal />
        </div>
      ) : null}
      <AnimatePresence initial={false}>
        {open ? (
          <OpenSlip key={open.id} {...open} />
        ) : left > 0 ? (
          <motion.div key={`closed ${landed}`} className="cee-drawcast-slip" {...slipFlip.deal}>
            <Seal />
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** 约好了还没开始：大字倒数，超过一天的写还有几天；到点后写明在等什么。 */
function Waiting({ scene: { draw, stage }, now }: { scene: Scene; now: number }) {
  const { at, reveal, round, total } = draw;
  const left = at === null ? 0 : Math.ceil((at - now) / 1000);
  const manual = reveal === "manual";
  const ready = stage.drawable.includes(round);
  const by = manual ? "主办方逐个揭晓" : left > 0 ? "到点自动逐个揭晓" : "自动逐个揭晓";
  const waiting = !ready ? "等参赛方到齐" : manual ? "等主办方揭第一签" : "马上开始";
  return (
    <>
      {at !== null && left > 0 ? (
        <>
          <p className="text-lg text-muted-foreground">
            {formatMatchTime(at, now)} 开始{left > DAY_SECONDS ? "，还有" : ""}
          </p>
          <p className="font-serif text-5xl leading-none font-semibold tabular-nums">
            {left > DAY_SECONDS ? formatTournamentWait(left * 1000) : formatTournamentClock(left)}
          </p>
        </>
      ) : (
        <p className="font-serif text-3xl leading-tight font-semibold">{waiting}</p>
      )}
      <p className="text-base text-muted-foreground">{total ? `共 ${total} 签，${by}` : by}</p>
    </>
  );
}

/** 下一签什么时候揭：自动的读秒，手动的等主办方。 */
function nextText({ reveal, nextAt }: Draw, open: boolean, now: number): string {
  if (reveal === "manual") return open ? "正在揭晓" : "等主办方揭下一签";
  const seconds = nextAt === null ? 0 : Math.ceil((nextAt - now) / 1000);
  return seconds > 0 ? `自动揭晓，${seconds} 秒后下一签` : "自动揭晓，马上揭下一签";
}

/** 正在抽：这一签去哪里、什么时候揭下一签、上一签是谁。翻签的时候只写去处，名字留给签自己说。 */
function Caption({ scene, now }: { scene: Scene; now: number }) {
  const { draw, stage, groups, order, ids, landed, entrantOf } = scene;
  const { revealed, total } = draw;
  const open = landed < revealed;
  const last = landed
    ? drawSpot(stage, groups, order[landed - 1]!, entrantOf(ids[landed - 1]!).name)
    : null;
  return (
    <>
      <p className="truncate font-serif text-2xl leading-snug font-semibold">
        {landed < total ? drawSpot(stage, groups, order[landed]!, open ? "这一签" : null) : last}
      </p>
      <p className="truncate text-lg tabular-nums">
        {revealed < total ? nextText(draw, open, now) : "\u00a0"}
      </p>
      <p className="truncate text-base text-muted-foreground">
        {last && !open && landed < total ? `上一签：${last}` : "\u00a0"}
      </p>
    </>
  );
}

/** 离自动翻开下一签还有多久：半路进来的从剩下的那一截烧起，之后由动画自己走，不随每秒的刷新重来。 */
function Fuse({ left }: { left: number }) {
  const [start] = useState(() => Math.max(0, left));
  return (
    <motion.span
      aria-hidden="true"
      className="cee-drawcast-fuse"
      {...fuseBurn(start, STEP_SECONDS)}
    />
  );
}

/** 左页：一叠签从约好的时候就摆着，到点翻开第一张。 */
function Table({ scene, now }: { scene: Scene; now: number }) {
  const { draw, stage, groups, order, ids, landed, entrantOf } = scene;
  const id = landed < draw.revealed ? ids[landed] : null;
  const open = id
    ? { ...entrantOf(id), place: drawPlace(stage, groups, order[landed]!), number: landed + 1 }
    : null;
  return (
    <section aria-label="揭签" className="cee-drawcast-stage">
      {/* 人还没到齐、不知道抽几签时，按这个阶段的名额摆。 */}
      <Pile open={open} landed={landed} left={(draw.total || stage.seats.length) - landed} />
      <div className="cee-drawcast-caption">
        {draw.status === "scheduled" ? (
          <Waiting scene={scene} now={now} />
        ) : (
          <Caption scene={scene} now={now} />
        )}
      </div>
      {draw.nextAt === null ? null : <Fuse key={draw.nextAt} left={(draw.nextAt - now) / 1000} />}
    </section>
  );
}

// ---------- 左页：签池 ----------

/** 还剩谁没抽。分档抽的只摆正在抽的那一档；一页放不下的轮着看，抽空了的页跳过。 */
function Pool({ scene }: { scene: Scene }) {
  const { draw, stage, order, ids, landed, entrantOf } = scene;
  const { pool, status, round } = draw;
  const pots = drawPots(draw, stage);
  const tiered = pots.length > 1;
  const drawn = new Set(ids.slice(0, landed));
  const longest = Math.max(0, ...pool.map((id) => emsOf(entrantOf(id).name)));
  const columns = pool.length > 6 && longest <= 7 ? 3 : 2;
  const pages = pots.flatMap((entries, pot) =>
    shares(entries, columns * POOL_ROWS).map((part, index) => ({
      key: `${pot} ${index}`,
      pot,
      entries: part,
    }))
  );
  // 最后一签落位之后还停在它那一页，直到翻到结果页。
  const step = Math.max(0, Math.min(landed, order.length - 1));
  const passed = new Set(ids.slice(0, step));
  // 每一档各组分到一个，抽到第几档就是组里的第几位。
  const active = tiered && status !== "scheduled" ? order[step]?.[1] : undefined;
  const waiting = pages.filter(
    ({ pot, entries }) =>
      (active === undefined || pot === active) && entries.some((id) => !passed.has(id))
  );
  const shown = waiting.length ? waiting : pages;
  const turn = useCycle(Math.max(1, shown.length), null);
  const page = shown[turn];
  if (!page)
    return (
      <section aria-label="签池" className="cee-drawcast-pool">
        <p className="text-base text-muted-foreground">前面打完、人齐了才知道有谁来抽。</p>
      </section>
    );
  const unit = stage.unit === "team" ? "队" : "人";
  const left = pool.length - drawn.size;
  return (
    <section
      aria-label="签池"
      className="cee-drawcast-pool"
      style={
        {
          "--cols": columns,
          "--rows": Math.ceil(Math.max(...pages.map(({ entries }) => entries.length)) / columns),
        } as CSSProperties
      }
    >
      <div className="flex items-baseline gap-3">
        <h2 className="shrink-0 text-lg font-semibold">
          {tiered ? `第 ${page.pot + 1} 档` : "签池"}
        </h2>
        <p className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
          {drawRule(stage, round)}
        </p>
        <p className="shrink-0 text-base tabular-nums">
          {drawn.size ? "还剩" : "共"} {left} {unit}
        </p>
      </div>
      <AnimatePresence initial={false} mode="wait">
        <motion.ul
          key={page.key}
          variants={fadeSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="cee-drawcast-entries"
        >
          {page.entries.map((id) => (
            <li
              key={id}
              data-drawn={drawn.has(id)}
              className="cee-drawcast-entry font-serif text-base font-semibold"
            >
              {entrantOf(id).name}
            </li>
          ))}
        </motion.ul>
      </AnimatePresence>
    </section>
  );
}

// ---------- 右页与结果页：各场的签位 ----------

/** 下一签要落进去的那一格，与刚落位的那一格；还没开抽、已经抽完的都不标。 */
function markOf({ draw, landed, finished }: Scene, place: number) {
  if (draw.status === "scheduled" || finished) return undefined;
  return place === landed ? "next" : place === landed - 1 ? "fresh" : undefined;
}

/** 一个签位。没揭晓的只有序号，不给任何线索。 */
function Line({
  scene,
  place,
  number,
  roomy,
}: {
  scene: Scene;
  /** 第几签落在这里，从 0 起。 */
  place: number;
  number: number;
  /** 名字后面写得下队员。 */
  roomy: boolean;
}) {
  const { draw, ids, landed, entrantOf } = scene;
  const id = place < landed ? ids[place] : null;
  const entrant = id ? entrantOf(id) : null;
  const mark = markOf(scene, place);
  return (
    <li data-mark={mark} className="cee-drawcast-line">
      <span className="cee-drawcast-index font-serif text-muted-foreground tabular-nums">
        {number}
      </span>
      {entrant ? (
        <>
          {/* 只有刚落位的与台上那张签共用身份：翻页回来的名字本来就在格子里，不该再飞一次。 */}
          <motion.span
            layoutId={mark === "fresh" ? entrant.id : undefined}
            layoutDependency="slot"
            transition={spring.settle}
            className="cee-drawcast-name truncate font-serif font-semibold"
          >
            {entrant.name}
          </motion.span>
          {roomy && entrant.members.length ? (
            <span className="min-w-0 flex-1 truncate text-right text-sm text-muted-foreground">
              {entrant.members.join("、")}
            </span>
          ) : null}
        </>
      ) : (
        <span className="sr-only">未揭晓</span>
      )}
      {mark === "next" ? (
        <span className="ml-auto shrink-0 text-base font-semibold text-primary">
          {landed < draw.revealed ? "这一签" : "下一签"}
        </span>
      ) : null}
    </li>
  );
}

/** 各场（各组）的签位。`follow` 是正盯着第几签，画面跟到它所在的那一页；没有就一页页轮着看。 */
function Board({ scene, sheet, follow }: { scene: Scene; sheet: Sheet; follow: number | null }) {
  const { draw, stage, groups, order, narrow, entrantOf } = scene;
  // 字号按签池里最长的名字定，整块一样大；太长的那几个截断，不拖累别人。
  const longest = Math.max(4, ...draw.pool.map((id) => emsOf(entrantOf(id).name)));
  const ems = Math.min(12, longest);
  // 分组是轮流进各组的，宁可字小一点也尽量摆在一页里，不来回翻。
  const least = stage.format.kind === "split" ? 18 : 24;
  const plan = narrow ? planNarrow(groups) : planSheet(groups, ems, sheet, least);
  const { pages } = plan;
  const spot = follow === null ? undefined : order[follow];
  const target = spot
    ? pages.findIndex((blocks) =>
        blocks.some(
          ({ group, from, size }) => group === spot[0] && spot[1] >= from && spot[1] < from + size
        )
      )
    : -1;
  const page = useCycle(pages.length, target < 0 ? null : target);
  const places = new Map(order.map(([group, slot], index) => [`${group} ${slot}`, index]));
  return (
    <section
      aria-label="抽签结果"
      className="cee-drawcast-board"
      style={
        {
          "--cols": plan.columns,
          "--rows": plan.rows,
          "--inner": plan.inner,
          "--lines": plan.lines,
          "--line": sheet.line,
          "--title": plan.title,
          "--gap": plan.gap,
          "--name": plan.name,
        } as CSSProperties
      }
    >
      <AnimatePresence initial={false} mode="wait">
        <motion.ul
          key={page}
          variants={fadeSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="cee-drawcast-blocks"
        >
          {/* 名字不登记退场：翻页只等这一页淡出，不等飞行中的名字。 */}
          <PresenceContext.Provider value={null}>
            {pages[page]!.map(({ group, from, title, size }) => (
              <li key={`${group} ${from}`} className="cee-drawcast-block">
                <h3 className="cee-drawcast-title font-serif font-semibold">{title}</h3>
                <ol className="cee-drawcast-lines">
                  {range(from, from + size - 1).map((slot) => (
                    <Line
                      key={slot}
                      scene={scene}
                      place={places.get(`${group} ${slot}`) ?? Infinity}
                      number={slot + 1}
                      roomy={plan.spare >= MEMBERS_ROOM}
                    />
                  ))}
                </ol>
              </li>
            ))}
          </PresenceContext.Provider>
        </motion.ul>
      </AnimatePresence>
      {pages.length > 1 ? (
        <p className="cee-drawcast-folio text-sm text-muted-foreground tabular-nums">
          第 {page + 1} / {pages.length} 页
        </p>
      ) : null}
    </section>
  );
}

// ---------- 整屏 ----------

/** 刚揭晓的是谁、去了哪里念给读屏听；一直挂在页面上，第一签揭晓时才念得出来。 */
function Announcer({ scene }: { scene: Scene }) {
  const { draw, stage, groups, order, ids, entrantOf } = scene;
  const { revealed } = draw;
  const [opened] = useState(revealed);
  return (
    <p aria-live="polite" className="sr-only">
      {revealed > opened
        ? drawSpot(stage, groups, order[revealed - 1]!, entrantOf(ids[revealed - 1]!).name)
        : null}
    </p>
  );
}

/** 结果页的题头。一打开就已经抽完的，对勾直接在那里，不再盖一次。 */
function Verdict({ total, opened }: { total: number; opened: boolean }) {
  return (
    <div className="cee-drawcast-verdict">
      <motion.span
        {...receiptMark}
        initial={opened ? false : receiptMark.initial}
        className="shrink-0"
      >
        <Check aria-hidden="true" className="size-7 text-success" />
      </motion.span>
      <h2 className="text-2xl font-semibold">全部揭晓</h2>
      <p className="ml-auto text-lg text-muted-foreground">共 {total} 签，结果已经排进赛程</p>
    </div>
  );
}

interface ScreenProps {
  view: CEETournamentView;
  stage: CEETournamentStageView;
  draw: CEETournamentDrawView;
  /** 服务端毫秒，倒计时与读秒都照它算。 */
  now: number;
}

function DrawScreen({ view, stage, draw, now }: ScreenProps) {
  const layoutGroup = useId();
  const narrow = !useMinWidth("md");
  const { landed, settled } = useReveal(draw.revealed);
  const entrants = tournamentEntrants(view);
  const known = withBlanks(draw, stage);
  const order = ceeTournamentDrawOrder(stage.format.kind, known.groups);
  const finished = draw.status === "done" && landed === draw.revealed && settled;
  const [opened] = useState(finished);
  const scene: Scene = {
    draw,
    stage,
    groups: drawGroups(known, stage, view.stages),
    order,
    ids: order.map(([group, slot]) => known.groups[group]![slot]!),
    landed,
    finished,
    narrow,
    entrantOf: (id) => entrants.get(id) ?? { id, name: "已离开", members: [] },
  };
  // 刚落位的先留在眼前，看清了再转去下一签要落的那一格。
  const focus = landed < draw.revealed || settled ? landed : Math.max(0, landed - 1);
  // 打开时就在的那一面不播入场，之后翻到另一面才播。
  const turn = {
    variants: fadeSwap,
    initial: finished === opened ? false : "initial",
    animate: "animate",
    exit: "exit",
  } as const;
  return (
    <div className="cee-drawcast">
      <LayoutGroup id={layoutGroup}>
        <motion.div
          layoutScroll
          data-narrow={narrow || undefined}
          className="cee-drawcast-frame font-ui"
        >
          <Announcer scene={scene} />
          <Masthead view={view} scene={scene} />
          <AnimatePresence mode="wait">
            {finished ? (
              <motion.div key="result" {...turn} className="cee-drawcast-sheet cee-drawcast-result">
                <Verdict total={draw.total} opened={opened} />
                <Board scene={scene} sheet={RESULT} follow={null} />
              </motion.div>
            ) : (
              <motion.div key="spread" {...turn} className="cee-drawcast-sheet cee-drawcast-spread">
                <Table scene={scene} now={now} />
                {scene.groups.length ? (
                  <Board
                    scene={scene}
                    sheet={SPREAD}
                    follow={draw.status === "scheduled" ? null : focus}
                  />
                ) : (
                  <div className="cee-drawcast-board items-center justify-center">
                    <p className="text-lg text-muted-foreground">
                      {draw.total ? "开抽后才知道分成几场" : "参赛方到齐后才知道分成几场"}
                    </p>
                  </div>
                )}
                <Pool scene={scene} />
              </motion.div>
            )}
          </AnimatePresence>
          <footer className="cee-drawcast-foot font-serif text-sm font-semibold text-muted-foreground">
            BakaGame
          </footer>
        </motion.div>
      </LayoutGroup>
    </div>
  );
}

/**
 * 整届赛事导播页上的抽签画面，只读：约好了倒数，抽着时翻签落位，抽完摆出整面结果。
 * 换了阶段或轮次就是另一次抽签，从它此刻的进度看起，不接着上一轮演。
 */
export function CEETournamentDrawScreen(props: ScreenProps) {
  return <DrawScreen key={`${props.stage.id} ${props.draw.round}`} {...props} />;
}
