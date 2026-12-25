import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { useState, type CSSProperties, type ReactNode, type Ref } from "react";
import { Check, EyeOff, Lightbulb } from "lucide-react";
import type {
  CEECharacterSummary,
  CEECharacterView,
  CEEFeedback,
  CEEFeedbackValue,
  CEEGuess,
} from "@bakagame/shared";
import { Badge } from "@/components/ui/Badge";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { Hint } from "@/components/ui/Tooltip";
import {
  clueFlip,
  clueFlipChip,
  clueFlipFade,
  clueFlipName,
  clueFlipRow,
  clueHammer,
  clueHammerBar,
} from "@/lib/motion/NamedMoves";
import { listContainer, listItem, skeletonFade } from "@/lib/motion/Choreography";
import { useScrollFade } from "@/hooks/UseScrollFade";
import { cn } from "@/lib/Utils";
import { CEECharacterImage } from "./CEECharacterImage";
import { CEEClueStrip } from "./CEEClueStrip";
import {
  CEE_ALL_COLUMNS,
  CEE_COMPARISON,
  CEE_FIELD_LABEL,
  CEE_TONE_CLASS,
  CEE_UNKNOWN_NUMBER,
  type CEEFeedbackColumns,
  type CEEValueField,
} from "./CEEComparison";
import { CEEGenderMark } from "./CEEGenderMark";
import "./CEEFeedbackTable.css";

/** 表里的一次猜测。赛事里有些人此刻还看不到角色或线索，这两项可以为空，由 `blank` 说明原因。 */
export interface CEEFeedbackEntry extends Omit<CEEGuess, "character" | "feedback"> {
  character: CEECharacterSummary | null;
  feedback: CEEFeedback | null;
  blank?: string;
  /** 没猜中但有所得时名字下面的标记；缺省按「作品命中」判断。 */
  mark?: string | null;
}

/**
 * 一格数值：值与指向答案的箭头同处一个色块，性别画成符号；成对的字段上下叠放，读屏先报字段名再报值。
 * `flip` 只在新到的那一行上打开：色块挂 `clueFlipChip`，跟着行的错峰逐格翻开。
 */
function ValueChip({
  field,
  data,
  flip = false,
}: {
  field: CEEValueField;
  data: CEEFeedbackValue;
  flip?: boolean;
}) {
  const { label, icon: Icon, tone } = CEE_COMPARISON[data.comparison];
  const missing = data.value === "" || data.value === "?" || data.value === CEE_UNKNOWN_NUMBER;
  // 字段名只在读屏里出现，视觉上只剩数值与箭头；悬停补上「字段名：判定」，与读屏口径一致。
  return (
    <Hint label={`${CEE_FIELD_LABEL[field]}：${label}`}>
      <motion.span
        variants={flip ? clueFlipChip : undefined}
        className={cn(
          "cee-feedback-chip inline-flex h-7 min-w-14 items-center justify-center gap-0.5 rounded-md border px-1.5 tabular-nums",
          CEE_TONE_CLASS[tone]
        )}
      >
        <span className="sr-only">{CEE_FIELD_LABEL[field]}</span>
        {field === "gender" ? (
          <span className="inline-flex">
            <CEEGenderMark gender={missing ? "?" : (data.value as CEECharacterView["gender"])} />
          </span>
        ) : (
          <span>{missing ? "未知" : data.value}</span>
        )}
        <Icon className="size-3.5 shrink-0" role="img" aria-label={label} />
      </motion.span>
    </Hint>
  );
}

function ValueCell({
  feedback,
  fields,
  flip,
}: {
  feedback: CEEFeedback;
  fields: CEEValueField[];
  flip: boolean;
}) {
  return (
    <td className="px-1 py-2 text-center whitespace-nowrap last:pr-3">
      <span className="inline-flex flex-col items-stretch gap-1">
        {fields.map((field) => (
          <ValueChip key={field} field={field} data={feedback[field]} flip={flip} />
        ))}
      </span>
    </td>
  );
}

/** 数值列：成对的字段上下叠放。 */
const VALUE_COLUMNS: CEEValueField[][] = [
  ["gender", "popularity"],
  ["appearancesCount", "rating"],
  ["latestAppearance", "earliestAppearance"],
];

/** 只去掉没放行的格子，剩下的仍在原来的位置，不另排一套列序。 */
const valueColumnsOf = (allowed: readonly CEEValueField[]): CEEValueField[][] =>
  VALUE_COLUMNS.map((fields) => fields.filter((field) => allowed.includes(field))).filter(
    (fields) => fields.length > 0
  );

// 内容偏宽要横滑时角色列贴住左缘；底色须不透明，滚过的数值列才不会透出来。右缘一道细线把它与滚动区分开。
// 容器窄于 30em 时整行放不下，换成 CEEFeedbackTable.css 里的两行排法，头像也收起；按表格自己的字号算，直播画面放大的表格更早换。
const pinned = "sticky left-0 shadow-[inset_-1px_0_0_var(--color-border)]";

/** 角色名下的结果标记。新到的猜中行：格子翻完后「猜中」才盖上去，作为这一轮开奖的落锤。 */
function GuessOutcome({ guess, fresh }: { guess: CEEFeedbackEntry; fresh: boolean }) {
  if (guess.correct)
    return (
      <motion.span
        {...(fresh ? clueHammer : {})}
        className="inline-flex items-center gap-0.5 text-success"
      >
        <Check className="size-3" aria-hidden="true" />
        猜中
      </motion.span>
    );
  const mark = guess.mark ?? (guess.partial ? "作品命中" : null);
  if (!mark) return null;
  return (
    <span className="inline-flex items-center gap-0.5 text-warning">
      <Lightbulb className="size-3" aria-hidden="true" />
      {mark}
    </span>
  );
}

/** 角色名下的一行小字：谁猜的、第几轮，以及结果标记。 */
const GuessByline = ({
  guess,
  showRound,
  line,
  fresh,
}: {
  guess: CEEFeedbackEntry;
  showRound: boolean;
  /** 与角色名同在一行。 */
  line: boolean;
  fresh: boolean;
}) => (
  <span
    className={cn(
      "flex flex-wrap items-center gap-x-1 text-2xs text-muted-foreground",
      !line && "mt-0.5"
    )}
  >
    <span>{guess.playerName}</span>
    {showRound ? <span className="whitespace-nowrap">· 第 {guess.syncRound} 轮</span> : null}
    <GuessOutcome guess={guess} fresh={fresh} />
  </span>
);

/** 角色的图与名字；还不能给看的那一次画成合上的眼睛，占同样大小的位置。 */
function GuessCharacter({
  character,
  brief,
  line,
  children,
}: {
  character: CEECharacterSummary | null;
  /** 只写一个名字，有译名的写译名。 */
  brief: boolean;
  /** 整次猜测只占一行：不放图，是谁猜的接在名字后面。 */
  line: boolean;
  children: ReactNode;
}) {
  const { name = "", nameCn } = character ?? {};
  const title = (brief && nameCn) || name || nameCn;
  const subtitle = !brief && nameCn && nameCn !== name ? nameCn : null;
  const portrait = cn("h-10 w-8", !brief && "hidden @[30em]:flex");
  return (
    <>
      {line ? null : character ? (
        <CEECharacterImage character={character} className={portrait} />
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "flex shrink-0 items-center justify-center rounded-md bg-foreground/8 text-muted-foreground",
            portrait
          )}
        >
          <EyeOff className="size-4" />
        </span>
      )}
      <span
        className={cn(
          "min-w-0 [overflow-wrap:anywhere]",
          line && "flex flex-wrap items-baseline gap-x-3"
        )}
      >
        <span
          className={cn("block leading-snug font-medium", !character && "text-muted-foreground")}
        >
          {character ? title : "暂不公开"}
        </span>
        {subtitle ? <span className="block text-xs text-muted-foreground">{subtitle}</span> : null}
        {children}
      </span>
    </>
  );
}

/** 标签列；共同作品与游戏专属标签在下面单独一行（`CEEClueStrip`）。`brief` 时只列对上的，一个都没有就空着。 */
function TagsCell({
  tags: all,
  brief,
  flip,
}: {
  tags: CEEFeedback["tags"];
  brief: boolean;
  flip: boolean;
}) {
  const tags = brief ? all.filter((tag) => tag.matched && !tag.hidden) : all;
  if (brief && !tags.length) return <td data-wide="" />;
  return (
    <td data-wide="" className="py-2 pr-3 pl-2">
      <motion.div variants={flip ? clueFlipFade : undefined} className="min-w-[7rem]">
        {tags.length ? (
          <div className="flex flex-wrap gap-1">
            {/* 徽章正文（标签名或「已隐藏」）与配色已说清状态，不再挂 hover 复述一遍 */}
            {tags.map((tag, index) => (
              <Badge
                key={`${tag.kind}:${index}`}
                size="sm"
                variant={tag.matched && !tag.hidden ? "matched" : "muted"}
              >
                {tag.hidden ? "已隐藏" : tag.text}
              </Badge>
            ))}
          </div>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </motion.div>
    </td>
  );
}

/** 有共同作品或游戏专属标签时，这次猜测下面另起一整行；没放行标签时不出。 */
const hasStrip = ({ feedback }: CEEFeedbackEntry, tags: boolean) =>
  tags &&
  feedback !== null &&
  (feedback.sharedAppearances.length > 0 || feedback.extraTags.length > 0);

/**
 * 一次猜测占一个行组：上面是角色、数值与标签，有共同作品或游戏专属标签时下面再加一整行（`CEEClueStrip`），
 * 角色列跨两行。这两样单独成列会把整表顶出横滚，挤进标签列又只剩几个字宽。
 * `fresh` 是表格挂载之后才到的猜测：旧行照常 `layout="position"` 下推，
 * 这一组不整体推入，而是角色名滑入、数值块逐格翻开、标签与线索行最后显影（`clueFlip`）。
 * `shape` 变了才推行：表格上方的提示出现或消失时，行要随表头一起移动，不能各走各的。
 */
function GuessRow({
  guess,
  columns,
  tags,
  showRound,
  brief,
  fresh,
  shape,
}: {
  guess: CEEFeedbackEntry;
  columns: CEEValueField[][];
  /** 有没有标签列；没有时角色列吃掉余下的宽度，数值块靠右收拢。 */
  tags: boolean;
  showRound: boolean;
  brief: boolean;
  fresh: boolean;
  shape: string;
}) {
  const { character, feedback } = guess;
  const span = columns.length + Number(tags);
  const strip = hasStrip(guess, tags) ? feedback : null;
  const line = brief && feedback === null;
  return (
    <motion.tbody
      variants={fresh ? clueFlipRow : listItem}
      custom={guess.correct}
      layout="position"
      layoutDependency={shape}
      transition={clueFlip.push}
      className="origin-left align-middle"
    >
      <tr>
        <th
          scope="row"
          rowSpan={strip ? 2 : undefined}
          colSpan={line ? span + 1 : undefined}
          data-line={line || undefined}
          className={cn(
            pinned,
            "z-panel bg-panel py-2 pr-2 pl-3 text-left font-normal",
            !line && "@[30em]:min-w-36",
            tags ? !line && "@[30em]:w-36" : "w-full"
          )}
        >
          {/* 猜中的行左侧一道竖条；新到的那行，竖条与「猜中」一起在格子翻完后落下，作为开奖的落锤。 */}
          {guess.correct ? (
            <motion.span
              aria-hidden="true"
              className="absolute inset-y-0 left-0 w-[3px] origin-top bg-success"
              {...(fresh ? clueHammerBar : {})}
            />
          ) : null}
          <motion.span
            variants={fresh ? clueFlipName : undefined}
            className="flex items-center gap-2"
          >
            <GuessCharacter character={character} brief={brief} line={line}>
              <GuessByline guess={guess} showRound={showRound} line={line} fresh={fresh} />
            </GuessCharacter>
          </motion.span>
        </th>
        {feedback ? (
          <>
            {columns.map((fields) => (
              <ValueCell key={fields[0]} feedback={feedback} fields={fields} flip={fresh} />
            ))}
            {tags ? <TagsCell tags={feedback.tags} brief={brief} flip={fresh} /> : null}
          </>
        ) : span && !line ? (
          <td data-wide="" colSpan={span} className="px-3 py-2 text-muted-foreground">
            {guess.blank}
          </td>
        ) : null}
      </tr>
      {strip ? (
        <tr>
          <td data-wide="" colSpan={span} className="cee-clue-cell">
            {/* 专属标签可能晚一步才查到：线索行后到时也淡入，不突然冒出来。 */}
            <motion.div variants={clueFlipFade} className="cee-clue-strip">
              <CEEClueStrip feedback={strip} />
            </motion.div>
          </td>
        </tr>
      ) : null}
    </motion.tbody>
  );
}

/** 第一条猜测之前的占位说明；只放行一部分时先说清会给哪几项。 */
function pendingText({ fields, tags }: CEEFeedbackColumns): string {
  if (tags && fields.length === CEE_ALL_COLUMNS.fields.length)
    return "提交第一个猜测后，这里会显示线索";
  const names = [...fields.map((field) => CEE_FIELD_LABEL[field]), ...(tags ? ["标签"] : [])];
  return names.length
    ? `提交第一个猜测后，这里会显示${names.join("、")}`
    : "本局不公开比较线索，提交后只显示是否猜中";
}

/**
 * 猜测反馈：一次猜测一行，最新的在最上面，紧挨搜索框。
 * 窄屏上一次猜测从上到下排开：角色与数值、标签、线索行。
 */
export function CEEFeedbackTable({
  guesses,
  columns = CEE_ALL_COLUMNS,
  showRound = false,
  brief = false,
  aligned = false,
  heading = "角色",
  emptyText = pendingText(columns),
}: {
  guesses: CEEFeedbackEntry[];
  /** 放行的列；缺省给完整反馈。 */
  columns?: CEEFeedbackColumns;
  showRound?: boolean;
  /** 直播画面用：名字只写一个，标签只列对上的，没给线索的那几次压成一行。 */
  brief?: boolean;
  /** 两张表并排对着看：列宽固定，不随各自的内容变。 */
  aligned?: boolean;
  /** 首列的表头：几张表并排时写是谁的。 */
  heading?: string;
  /** 还没有任何猜测时的占位说明；收不到猜测的旁观位要换一句，不能让他去「提交猜测」。 */
  emptyText?: string;
}) {
  const rows = [...guesses].reverse();
  // 挂载时已有的猜测（进房、重连、换阶段）照常整行推入；之后才到的才逐格翻开。减弱动效下一律不翻。
  const reducedMotion = useReducedMotion();
  const [seenAtMount] = useState(() => new Set(guesses.map((guess) => guess.id)));
  const isFresh = (guess: CEEFeedbackEntry) => !reducedMotion && !seenAtMount.has(guess.id);
  // 空状态与表格叠在同一格：第一条猜测到达时空状态原地淡出、表格行推上来，两者交叉而不是先清空再出现。
  return (
    <div className="relative grid">
      <AnimatePresence initial={false} mode="popLayout">
        {rows.length ? (
          <FeedbackRows
            key="rows"
            rows={rows}
            layout={columns}
            showRound={showRound}
            brief={brief}
            aligned={aligned}
            heading={heading}
            isFresh={isFresh}
          />
        ) : (
          <motion.p
            key="empty"
            exit={skeletonFade.exit}
            className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground [grid-area:1/1]"
          >
            {emptyText}
          </motion.p>
        )}
      </AnimatePresence>
    </div>
  );
}

function FeedbackRows({
  ref,
  rows,
  layout,
  showRound,
  brief,
  aligned,
  heading,
  isFresh,
}: {
  ref?: Ref<HTMLDivElement>;
  rows: CEEFeedbackEntry[];
  layout: CEEFeedbackColumns;
  showRound: boolean;
  brief: boolean;
  aligned: boolean;
  heading: string;
  isFresh: (guess: CEEFeedbackEntry) => boolean;
}) {
  const [, scrollerRef] = useScrollFade<HTMLDivElement>("x");
  const columns = valueColumnsOf(layout.fields);
  const { tags } = layout;
  const shape = rows.map((guess) => (hasStrip(guess, tags) ? 2 : 1)).join("");
  return (
    // 外框管描边与底色，内层横滑：右缘还有列时淡出；左侧是钉住的名字列，不淡出。
    <div
      ref={ref}
      className="@container overflow-hidden rounded-md border bg-panel text-base [grid-area:1/1]"
    >
      <div
        ref={scrollerRef}
        className="scrollbar-hidden scroll-fade-x [--scroll-fade-start:0px]"
        tabIndex={0}
        role="region"
        aria-label="猜测反馈"
      >
        {/* 表格常是首屏就在的那一项：边界让之后到的猜测照常翻牌，而不是被当成首屏直接出现。 */}
        <PresenceBoundary>
          <motion.table
            variants={listContainer(rows.length)}
            initial="initial"
            animate="animate"
            className="cee-feedback-table w-full text-sm"
            data-brief={brief || undefined}
            data-aligned={aligned || undefined}
            // repeat() 不接受 0：一列数值都没有时留一条空轨道
            style={{ "--cee-value-columns": Math.max(1, columns.length) } as CSSProperties}
          >
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th
                  scope="col"
                  className={cn(pinned, "z-sticky bg-muted py-2 pr-2 pl-3 text-left font-medium")}
                >
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    {heading}
                    {/* 四项都没放行时没有别的列，在这里说清是房主没公开，不是还没加载出来 */}
                    {!tags && !columns.length ? (
                      <span className="font-normal">本局不公开比较线索</span>
                    ) : null}
                  </span>
                </th>
                {/* 表头与单元格同一份字段：上下叠放的两行与格内的两块色块逐一对应 */}
                {columns.map((fields) => (
                  <th
                    key={fields[0]}
                    scope="col"
                    aria-label={fields.map((field) => CEE_FIELD_LABEL[field]).join("与")}
                    className="px-1 py-2 text-center font-medium whitespace-nowrap last:pr-3"
                  >
                    {fields.map((field) => (
                      <span key={field} className="block leading-tight">
                        {CEE_FIELD_LABEL[field]}
                      </span>
                    ))}
                  </th>
                ))}
                {tags ? (
                  <th
                    scope="col"
                    data-wide=""
                    className="py-2 pr-3 pl-2 text-left font-medium whitespace-nowrap"
                  >
                    {brief ? "对上的标签" : "标签"}
                  </th>
                ) : null}
              </tr>
            </thead>
            {rows.map((guess) => (
              <GuessRow
                key={guess.id}
                guess={guess}
                columns={columns}
                tags={tags}
                showRound={showRound}
                brief={brief}
                fresh={isFresh(guess)}
                shape={shape}
              />
            ))}
          </motion.table>
        </PresenceBoundary>
      </div>
    </div>
  );
}
