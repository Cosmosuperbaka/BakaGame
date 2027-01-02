import { memo, useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { BookOpen, Clapperboard, Disc3, Gamepad2, Tv, type LucideIcon } from "lucide-react";
import type { CEECharacterMatch, CEECharacterSummary, CEESubjectSummary } from "@bakagame/shared";
import { SearchCombobox } from "@/components/common/SearchCombobox";
import { SearchOptionContent, type SearchStatus } from "@/components/common/search/SearchPanel";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import { useIdleSearch } from "@/hooks/UseIdleSearch";
import { useCEEDataSource } from "./CEEDataSource";
import { ceeErrorMessage, useCEEStore } from "@/stores/UseCEEStore";
import { CEECharacterImage, CEESubjectImage } from "./CEECharacterImage";

const KEYWORD_MAX = 80;
const EMPTY_TEXT = "没有找到符合条件的结果";

/** Bangumi 条目类型：图标区分作品形态，读屏读出同名文字。 */
const SUBJECT_TYPES: Record<number, { icon: LucideIcon; label: string }> = {
  1: { icon: BookOpen, label: "书籍" },
  2: { icon: Tv, label: "动画" },
  3: { icon: Disc3, label: "音乐" },
  4: { icon: Gamepad2, label: "游戏" },
  6: { icon: Clapperboard, label: "三次元" },
};

/** 副名只在和主名不同时显示，省得同一串字出现两遍。 */
const secondName = (item: { name: string; nameCn: string }) =>
  item.nameCn && item.nameCn !== item.name ? item.nameCn : undefined;

/** 作品封面；还没有图时用条目类型图标占位。类型另以读屏文字给出，有封面时也读得到。 */
function SubjectMedia({ subject }: { subject: CEESubjectSummary }) {
  const { icon: Icon, label } = SUBJECT_TYPES[subject.type] ?? SUBJECT_TYPES[2]!;
  return (
    <>
      <CEESubjectImage
        subject={subject}
        fallback={<Icon className="size-4" aria-hidden="true" />}
      />
      <span className="sr-only">{label}</span>
    </>
  );
}

/** 高亮在长名册间移动时，复用未变的角色图、名字和出处。 */
const CharacterOption = memo(function CharacterOption({
  character,
  note,
}: {
  character: CEECharacterMatch;
  note?: string;
}) {
  return (
    <>
      <SearchOptionContent
        media={<CEECharacterImage character={character} className="size-9" />}
        title={character.name}
        subtitle={secondName(character)}
      />
      {character.work || note ? (
        <span className="min-w-0 max-w-[43%] shrink-0 text-right text-xs text-muted-foreground">
          {character.work ? (
            <Hint label={character.work}>
              <span className="block truncate">
                <span className="sr-only">出自</span>
                {character.work}
              </span>
            </Hint>
          ) : null}
          {note ? <span className="block">{note}</span> : null}
        </span>
      ) : null}
    </>
  );
});

function SubjectOption({ subject, trailing }: { subject: CEESubjectSummary; trailing?: string }) {
  return (
    <SearchOptionContent
      media={<SubjectMedia subject={subject} />}
      title={subject.name}
      subtitle={secondName(subject)}
      trailing={trailing ?? (subject.year ? String(subject.year) : undefined)}
    />
  );
}

export type CEESearchMode = "character" | "subject";

/** 从作品结果点进某部作品后的角色列表，顶上带返回行。 */
interface Cast {
  key: string;
  subject: CEESubjectSummary;
  characters: CEECharacterSummary[];
}

type Option =
  | { kind: "character"; character: CEECharacterMatch }
  | { kind: "subject"; subject: CEESubjectSummary };

const optionKey = (option: Option) =>
  option.kind === "character" ? `c-${option.character.id}` : `s-${option.subject.id}`;

const MODE_TEXT: Record<CEESearchMode, { button: string; busy: string }> = {
  character: { button: "搜角色", busy: "正在搜索角色" },
  subject: { button: "搜作品", busy: "正在搜索作品" },
};

/** 面板当前的行：进作品后只列这部作品的角色，否则按当前范围列搜索结果。 */
function buildOptions(view: {
  cast: Cast | null;
  mode: CEESearchMode;
  characters: CEECharacterMatch[];
  subjects: CEESubjectSummary[];
}): Option[] {
  const { cast, mode, characters, subjects } = view;
  if (cast) return cast.characters.map((character): Option => ({ kind: "character", character }));
  if (mode === "subject") return subjects.map((subject): Option => ({ kind: "subject", subject }));
  return characters.map((character): Option => ({ kind: "character", character }));
}

/**
 * 输入框下方的状态行：选角/进作品的动作失败优先，其次作品下没有角色，
 * 再往下是整批结果为空的忙态与空结果。
 */
function buildStatus(view: {
  actionError: string;
  cast: Cast | null;
  mode: CEESearchMode;
  search: { error: string; loading: boolean; empty: boolean };
  optionCount: number;
}): SearchStatus | null {
  const { actionError, cast, mode, search, optionCount } = view;
  if (actionError) return { tone: "error", text: actionError };
  if (cast)
    return cast.characters.length ? null : { tone: "info", text: "这部作品下没有可选的角色" };
  if (search.error) return { tone: "error", text: search.error };
  if (search.loading && optionCount === 0) return { tone: "busy", text: MODE_TEXT[mode].busy };
  if (search.empty) return { tone: "info", text: EMPTY_TEXT };
  return null;
}

/** 角色行整行置灰的条件：作品行不受 `bannedIds` 影响。 */
const isBannedOption = (option: Option, bannedIds: number[]) =>
  option.kind === "character" && bannedIds.includes(option.character.id);

/** 只标记实际点选的角色，换词后其它候选不会冒充正在提交的那一个。 */
function ResultRow({
  option,
  banned,
  pending,
}: {
  option: Option;
  banned: boolean;
  pending: boolean;
}) {
  if (option.kind === "subject") return <SubjectOption subject={option.subject} />;
  const note = pending ? "等待确认" : banned ? "已被选择" : undefined;
  return <CharacterOption character={option.character} note={note} />;
}

/** 查询范围切换钮：当前范围实心并带 `aria-pressed`。 */
function ModeButton({
  active,
  target,
  disabled,
  onSwitch,
  controlId,
}: {
  active: boolean;
  target: CEESearchMode;
  disabled: boolean;
  onSwitch: (target: CEESearchMode) => void;
  controlId?: string;
}) {
  return (
    <Button
      type="button"
      variant={active ? "default" : "outline"}
      aria-pressed={active}
      // 收窄左右留白：猜测时后面还跟着「放弃本局」，1440 宽房间页的游戏区要能把三个按钮与输入框排在一行
      className="h-10 px-3"
      disabled={disabled}
      onClick={() => onSwitch(target)}
      data-agent-control={controlId}
    >
      {MODE_TEXT[target].button}
    </Button>
  );
}

/**
 * 角色搜索：停止输入后自动查询，结果浮在游戏区之上。输入框右侧「搜角色」「搜作品」切换查询范围，
 * 当前范围的按钮是实心的；切换后用同一串关键词立即重查，回车也立即查当前范围。
 * 搜作品后点作品进入它的角色列表，顶上一行可返回作品结果；改关键词或换范围即离开角色列表。
 * 点角色即提交；`onSelect` 返回 `false` 表示没成功，结果保留可以换一个，否则清空输入与结果，面板随之退场。
 * `lead`、`below`、`inputRef` 原样交给搜索框，见 `SearchCombobox`。
 * `trailing` 是与搜索同属一次提交的动作（「放弃本局」），排在搜索按钮之后、同一组里一起换行。
 */
export function CEESearch({
  allowSubjects,
  defaultMode = "character",
  disabled = false,
  bannedIds = [],
  lead,
  below,
  inputRef,
  trailing,
  onSelect,
  agentControlPrefix,
}: {
  allowSubjects: boolean;
  /** 初始查询范围；不允许搜作品时总是角色 */
  defaultMode?: CEESearchMode;
  disabled?: boolean;
  bannedIds?: number[];
  lead?: ReactNode;
  below?: boolean;
  inputRef?: RefObject<HTMLInputElement | null>;
  trailing?: ReactNode;
  onSelect: (character: CEECharacterSummary) => Promise<boolean | void> | boolean | void;
  /** Agent 操作追踪：输入框、模式按钮与结果行的控件 id 前缀。 */
  agentControlPrefix?: string;
}) {
  const source = useCEEDataSource();
  const searchCharacters = source.searchCharacters;
  const searchSubjects = source.searchSubjects;
  const [keyword, setKeyword] = useState("");
  const [chosenMode, setMode] = useState<CEESearchMode>(defaultMode);
  const mode: CEESearchMode = allowSubjects ? chosenMode : "character";
  const [cast, setCast] = useState<Cast | null>(null);
  const [actionError, setActionError] = useState("");
  const [pendingSubject, setPendingSubject] = useState<string | null>(null);
  const [pendingCharacter, setPendingCharacter] = useState<string | null>(null);
  // 换词或离开列表可以丢弃旧作品查询，但已发出的猜测必须等确认才能再提交。
  const generation = useRef(0);
  useEffect(
    () => () => {
      generation.current++;
    },
    []
  );

  const characterSearch = useIdleSearch(keyword, searchCharacters, ceeErrorMessage, {
    enabled: mode === "character" && !disabled,
    scope: "character",
  });
  const subjectSearch = useIdleSearch(keyword, searchSubjects, ceeErrorMessage, {
    enabled: mode === "subject" && !disabled,
    scope: "subject",
  });
  const search = mode === "character" ? characterSearch : subjectSearch;

  const leaveCast = () => {
    generation.current++;
    setCast(null);
    setPendingSubject(null);
    setActionError("");
  };

  const switchMode = (target: CEESearchMode) => {
    if (target !== mode) {
      leaveCast();
      setMode(target);
    }
    // 同一范围再按一次也算「立即搜」，不必等停顿。
    (target === "character" ? characterSearch : subjectSearch).flush();
  };

  const openSubject = async (subject: CEESubjectSummary) => {
    const request = ++generation.current;
    setPendingSubject(`s-${subject.id}`);
    setActionError("");
    try {
      const characters = await source.loadSubjectCharacters(subject.id);
      if (request === generation.current)
        setCast({ key: `cast-${subject.id}-${request}`, subject, characters });
    } catch (failure) {
      if (request === generation.current) setActionError(ceeErrorMessage(failure));
    } finally {
      if (request === generation.current) setPendingSubject(null);
    }
  };

  const choose = async (character: CEECharacterSummary) => {
    const request = generation.current;
    setPendingCharacter(`c-${character.id}`);
    setActionError("");
    let accepted: boolean | void;
    try {
      accepted = await onSelect(character);
    } catch (failure) {
      if (request === generation.current) setActionError(ceeErrorMessage(failure));
      return;
    } finally {
      setPendingCharacter(null);
    }
    if (accepted === false || request !== generation.current) return;
    leaveCast();
    setKeyword("");
  };

  const options = buildOptions({
    cast,
    mode,
    characters: characterSearch.items,
    subjects: subjectSearch.items,
  });
  const status = buildStatus({ actionError, cast, mode, search, optionCount: options.length });

  /** 即使旧查询还没出结果，换词也要让迟到的成功与错误失效。 */
  const changeKeyword = (value: string) => {
    if (value === keyword) return;
    leaveCast();
    setKeyword(value);
  };
  /** 回车与「搜角色/搜作品」都是立即查当前范围。 */
  const submit = cast ? undefined : search.flush;
  const pickOption = (option: Option) => {
    if (option.kind === "character") {
      void choose(option.character);
      return;
    }
    void openSubject(option.subject);
  };

  return (
    <section aria-label="角色搜索">
      <SearchCombobox
        value={keyword}
        onValueChange={changeKeyword}
        label="搜索角色"
        placeholder={mode === "subject" ? "作品名或编号，再从作品里选角色" : "角色名、别名或编号"}
        maxLength={KEYWORD_MAX}
        disabled={disabled}
        lead={lead}
        below={below}
        inputRef={inputRef}
        onSubmit={submit}
        busy={!cast && search.loading && options.length > 0}
        options={options}
        getKey={optionKey}
        isOptionDisabled={(option) => isBannedOption(option, bannedIds)}
        renderOption={(option) => (
          <ResultRow
            option={option}
            banned={isBannedOption(option, bannedIds)}
            pending={pendingCharacter === optionKey(option)}
          />
        )}
        onSelect={pickOption}
        pendingKey={pendingCharacter ?? pendingSubject}
        listKey={cast ? cast.key : `${mode}:${search.listKey}`}
        status={status}
        agentControlId={agentControlPrefix ? `${agentControlPrefix}.input` : undefined}
        agentControlPrefix={agentControlPrefix}
        back={
          cast
            ? {
                label: "返回作品",
                detail: cast.subject.nameCn || cast.subject.name,
                onBack: leaveCast,
              }
            : null
        }
        actions={
          <>
            <ModeButton
              active={mode === "character"}
              target="character"
              disabled={disabled}
              onSwitch={switchMode}
              controlId={agentControlPrefix ? `${agentControlPrefix}.mode.character` : undefined}
            />
            {allowSubjects ? (
              <ModeButton
                active={mode === "subject"}
                target="subject"
                disabled={disabled}
                onSwitch={switchMode}
                controlId={agentControlPrefix ? `${agentControlPrefix}.mode.subject` : undefined}
              />
            ) : null}
            {trailing}
          </>
        }
      />
    </section>
  );
}

/**
 * 设置里的追加作品：只搜作品，停止输入后自动查询，点一部即加入。
 * 面板不收起，已加入的作品原地变为不可选并标「已添加」，可以接着加下一部。
 */
export function CEESubjectSearch({
  addedIds,
  disabled = false,
  onAdd,
}: {
  addedIds: number[];
  disabled?: boolean;
  onAdd: (subject: CEESubjectSummary) => void;
}) {
  const searchSubjects = useCEEStore((state) => state.searchSubjects);
  const [keyword, setKeyword] = useState("");
  const search = useIdleSearch(keyword, searchSubjects, ceeErrorMessage, { enabled: !disabled });

  const status: SearchStatus | null = search.error
    ? { tone: "error", text: search.error }
    : search.loading && search.items.length === 0
      ? { tone: "busy", text: "正在搜索作品" }
      : search.empty
        ? { tone: "info", text: EMPTY_TEXT }
        : null;

  return (
    <section aria-label="追加作品搜索">
      <SearchCombobox
        value={keyword}
        onValueChange={setKeyword}
        label="搜索作品"
        placeholder="作品名或编号"
        maxLength={KEYWORD_MAX}
        disabled={disabled}
        onSubmit={search.flush}
        busy={search.loading && search.items.length > 0}
        options={search.items}
        getKey={(subject) => String(subject.id)}
        isOptionDisabled={(subject) => addedIds.includes(subject.id)}
        renderOption={(subject) => (
          <SubjectOption
            subject={subject}
            trailing={addedIds.includes(subject.id) ? "已添加" : undefined}
          />
        )}
        onSelect={onAdd}
        listKey={search.listKey}
        status={status}
      />
    </section>
  );
}
