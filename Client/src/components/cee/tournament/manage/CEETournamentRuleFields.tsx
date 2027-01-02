import { useEffect, useId, useRef, useState } from "react";
import type {
  CEESettings,
  CEETournamentClue,
  CEETournamentMatchRules,
  CEETournamentRuleOverrides,
  CEETournamentScoring,
  CEETournamentWin,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_CLUES,
  CEE_TOURNAMENT_LIMITS as LIMITS,
  CEE_TOURNAMENT_SCORING,
} from "@bakagame/shared/values";
import {
  SettingReveal,
  SettingsFields,
  SettingsSection,
} from "@/components/common/room/settings/Layout";
import { SettingSegmented, SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { CollapsibleRegion } from "@/components/ui/Collapsible";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { useCEETournamentAction } from "@/hooks/UseCEETournamentAction";
import {
  applyRules,
  RULE_SECTION_TEXT,
  RULE_SECTIONS,
  paceText,
  ruleFacts,
  TOURNAMENT_CLUE_TEXT,
  type RuleContest,
  type RuleSection,
} from "@/lib/tournament/Rules";
import { UNLIMITED_POPULARITY } from "@/lib/tournament/AnswerPopularity";
import { copyRuleOverrides } from "@/lib/tournament/RuleCopy";
import { CEETournamentPopularityFields } from "./CEETournamentPopularityFields";
import { CEETournamentRuleCopyBar } from "./CEETournamentRuleCopyBar";
import {
  CEEAttemptFields,
  CEENonstopModeField,
  CEESyncModeField,
  CEETagCountFields,
} from "@/components/cee/CEEGuessFields";
import { CEEQuestionScopeFields } from "@/components/cee/CEEQuestionScopeFields";
import { directorySyncNotice } from "@/components/cee/CEESettingsRules";
import { useCEESubjectNames } from "@/components/cee/UseCEESubjectNames";
import { useCEEStore } from "@/stores/UseCEEStore";

// ==================== 对局规则的各段 ====================
// 赛事、阶段与单场共用同一套字段：赛事写满各段，阶段与单场只写与上一级不同的那几段。

interface FieldProps {
  rules: CEETournamentMatchRules;
  onChange: (patch: CEETournamentRuleOverrides) => void;
}

type WinModes = { [K in CEETournamentWin["mode"]]: Extract<CEETournamentWin, { mode: K }> };
const WINS: WinModes = {
  matchPoint: { mode: "matchPoint", target: 30, clinch: true },
  clock: { mode: "clock", minutes: 30 },
  questions: { mode: "questions", count: 15 },
};
const WIN_OPTIONS: { value: CEETournamentWin["mode"]; label: string }[] = [
  { value: "matchPoint", label: "赛点制" },
  { value: "clock", label: "总计时" },
  { value: "questions", label: "固定题数" },
];
const WIN_NOTE: Record<CEETournamentWin["mode"], string> = {
  matchPoint: "先到约定分数的一方获胜。",
  clock: "只累计答题时间，到点后打完手上这一题，分高者胜。",
  questions: "打满约定的题数，分高者胜。",
};
const OVERTIME_OPTIONS: { value: CEETournamentScoring["overtime"]["mode"]; label: string }[] = [
  { value: "race", label: "先到几题" },
  { value: "mr3", label: "三回合制" },
];

/** 怎么算赢。三种来回切换时，各自填过的数都还在。 */
function WinFields({
  win,
  pace,
  onChange,
}: {
  win: CEETournamentWin;
  /** 照这份规则一局要打多久。 */
  pace: string;
  onChange: (win: CEETournamentWin) => void;
}) {
  const [filled, setFilled] = useState<WinModes>(WINS);
  const { matchPoint, clock, questions } = { ...filled, [win.mode]: win } as WinModes;
  const put = (next: CEETournamentWin) => {
    setFilled((current) => ({ ...current, [win.mode]: win, [next.mode]: next }));
    onChange(next);
  };
  return (
    <SettingsSection>
      <SettingSegmented
        label="获胜条件"
        description={WIN_NOTE[win.mode]}
        value={win.mode}
        options={WIN_OPTIONS}
        onValueChange={(mode) => put({ ...filled, [win.mode]: win }[mode])}
      />
      <SettingReveal open={win.mode === "matchPoint"}>
        <SettingsFields>
          <SettingStepper
            label="赛点"
            unit="分"
            value={matchPoint.target}
            minimum={1}
            maximum={LIMITS.matchPoint}
            onChange={(target) => put({ ...matchPoint, target })}
          />
          <SettingSwitchRow
            label="到赛点后再猜中一题才算赢"
            description="双方都到了赛点还没分出胜负，就进加时。"
            checked={matchPoint.clinch}
            onCheckedChange={(clinch) => put({ ...matchPoint, clinch })}
          />
        </SettingsFields>
      </SettingReveal>
      <SettingReveal open={win.mode === "clock"}>
        <SettingStepper
          label="总时长"
          unit="分钟"
          value={clock.minutes}
          minimum={1}
          maximum={LIMITS.clockMinutes}
          step={5}
          onChange={(minutes) => put({ ...clock, minutes })}
        />
      </SettingReveal>
      <SettingReveal open={win.mode === "questions"}>
        <SettingStepper
          label="总题数"
          unit="题"
          value={questions.count}
          minimum={1}
          maximum={LIMITS.questions}
          onChange={(count) => put({ ...questions, count })}
        />
      </SettingReveal>
      <p className="text-xs leading-relaxed text-muted-foreground tabular-nums">{pace}。</p>
    </SettingsSection>
  );
}

function OvertimeFields({
  overtime,
  onChange,
}: {
  overtime: CEETournamentScoring["overtime"];
  onChange: (overtime: CEETournamentScoring["overtime"]) => void;
}) {
  const [last, setLast] = useState(4);
  const target = overtime.mode === "race" ? overtime.target : last;
  return (
    <SettingsSection>
      <SettingSegmented
        label="打平后的加时"
        description={
          overtime.mode === "race"
            ? "先猜中约定的题数、并且领先的一方获胜。"
            : "只有一方猜中才算一回合，先赢四回合获胜；三比三就再来一段。"
        }
        value={overtime.mode}
        options={OVERTIME_OPTIONS}
        onValueChange={(mode) => {
          setLast(target);
          onChange(mode === "race" ? { mode, target } : { mode });
        }}
      />
      <SettingReveal open={overtime.mode === "race"}>
        <SettingStepper
          label="加时先到"
          unit="题"
          value={target}
          minimum={1}
          maximum={LIMITS.overtimeTarget}
          onChange={(next) => onChange({ mode: "race", target: next })}
        />
      </SettingReveal>
      <p className="text-xs leading-relaxed text-muted-foreground">
        混战没有加时：名次线上打平的几方一题一题加赛，直到分出来。
      </p>
    </SettingsSection>
  );
}

function BanFields({
  bans,
  onChange,
}: {
  bans: CEETournamentScoring["bans"];
  onChange: (bans: CEETournamentScoring["bans"]) => void;
}) {
  const [last, setLast] = useState(CEE_TOURNAMENT_SCORING.bans!);
  const shown = bans ?? last;
  return (
    <SettingsSection>
      <SettingSwitchRow
        label="作品 BP"
        description={
          shown.every === 1
            ? "每题独立。本方第一次猜错某个系列后，本题再猜该系列不给线索。猜中答案仍计分，下一题清空。"
            : "本方猜过的系列从下一题起锁定。再猜该系列不给线索，猜中答案仍计分。"
        }
        checked={bans !== null}
        onCheckedChange={(on) => {
          setLast(shown);
          onChange(on ? shown : null);
        }}
      />
      <SettingReveal open={bans !== null}>
        <SettingsFields>
          <SettingStepper
            label="每隔几题清空"
            value={shown.every ?? 0}
            minimum={0}
            maximum={LIMITS.resetBansEvery}
            zero="不清空"
            onChange={(count) => onChange({ ...shown, every: count || null })}
          />
          <SettingSwitchRow
            label="进加时就清空"
            description="混战在名次线上打平、进加赛时也清空。"
            checked={shown.onOvertime}
            onCheckedChange={(onOvertime) => onChange({ ...shown, onOvertime })}
          />
          <SettingSwitchRow
            label="换局就清空"
            checked={shown.betweenGames}
            onCheckedChange={(betweenGames) => onChange({ ...shown, betweenGames })}
          />
        </SettingsFields>
      </SettingReveal>
    </SettingsSection>
  );
}

function ScoringFields({ rules, onChange }: FieldProps) {
  const { scoring } = rules;
  const patch = (next: Partial<CEETournamentScoring>) =>
    onChange({ scoring: { ...scoring, ...next } });
  return (
    <div>
      <SettingsSection>
        <SettingStepper
          label="猜中答案"
          unit="分"
          value={scoring.exactPoints}
          minimum={Math.max(1, scoring.franchisePoints)}
          maximum={LIMITS.points}
          onChange={(exactPoints) => patch({ exactPoints })}
        />
        <SettingStepper
          label="猜到同系列"
          description="和答案同属一个作品系列。每题每方只计最好的一次。"
          unit="分"
          value={scoring.franchisePoints}
          minimum={0}
          maximum={scoring.exactPoints}
          onChange={(franchisePoints) => patch({ franchisePoints })}
        />
      </SettingsSection>
      <WinFields win={scoring.win} pace={paceText(rules)} onChange={(win) => patch({ win })} />
      <OvertimeFields overtime={scoring.overtime} onChange={(overtime) => patch({ overtime })} />
      <BanFields bans={scoring.bans} onChange={(bans) => patch({ bans })} />
    </div>
  );
}

const TAG_CLUES: readonly CEETournamentClue[] = ["subjectTags", "characterTags", "extraTags"];

/**
 * 同步一个目录，好了再交给 `adopt`。同步可能要等上一阵，期间照样能改别的：
 * 换上时用的是那一刻最新的 `adopt`，不会拿点下同步时的那份规则把后改的盖回去。
 */
function useDirectorySync(adopt: (indexId: number) => void) {
  const { run, isPending } = useCEETournamentAction();
  const [notice, setNotice] = useState("");
  // 切去看别的了就没有可换的地方。
  const latest = useRef<typeof adopt | null>(null);
  useEffect(() => {
    latest.current = adopt;
    return () => {
      latest.current = null;
    };
  }, [adopt]);
  return {
    notice,
    syncing: isPending("cee.tournament.directoryImport"),
    clear: () => setNotice(""),
    sync: async (indexId: number) => {
      const result = await run("cee.tournament.directoryImport", { indexId });
      if (!result) return;
      if (!latest.current) {
        const text = `目录 ${indexId} 同步好了，回到那份规则再点一次同步就能换上`;
        useCEEStore.getState().showToast(text, "info");
        return;
      }
      setNotice(directorySyncNotice(result));
      latest.current(indexId);
    },
  };
}

/** 题目范围与作答限制。目录要同步成功才换上，草稿里的编号因此总是能出题的。 */
const ANSWER_OPTIONS: { value: CEESettings["answerMode"]; label: string }[] = [
  { value: "random", label: "系统抽题" },
  { value: "manual", label: "裁判出题" },
];

function QuestionFields({ rules: { settings, clues }, onChange }: FieldProps) {
  const subjects = useCEESubjectNames(settings.addedSubjects);
  const [typed, setTyped] = useState<number | null>(null);
  const patch = (next: Partial<typeof settings>) =>
    onChange({ settings: { ...settings, ...next } });
  const { notice, syncing, clear, sync } = useDirectorySync((indexId) => {
    setTyped(null);
    patch({ indexId });
  });
  return (
    <div>
      <SettingsSection title="出题">
        <SettingSegmented
          label="出题方式"
          description={
            settings.answerMode === "manual"
              ? "裁判从题库里选，游戏角色也能出；同一场不能重复。"
              : "从下面的范围里随机抽，同一场不重复。"
          }
          value={settings.answerMode}
          options={ANSWER_OPTIONS}
          onValueChange={(answerMode) => patch({ answerMode })}
        />
      </SettingsSection>
      <CollapsibleRegion open={settings.answerMode === "random"}>
        <div className="mt-4 border-t pt-4">
          <CEEQuestionScopeFields
            values={typed === null ? settings : { ...settings, indexId: typed }}
            onPatch={({ indexId, ...next }) => {
              if (indexId === undefined) patch(next);
              else if (indexId === null) patch({ indexId });
              setTyped(indexId ?? null);
              clear();
            }}
            subjects={subjects}
            directory={{
              notice: typed === null ? notice : "同步好了才会换成这个目录。",
              syncing,
              sync: (indexId) => void sync(indexId),
            }}
          />
        </div>
      </CollapsibleRegion>
      <SettingsSection title="作答">
        <CEEAttemptFields values={settings} onPatch={patch} />
        <CEESyncModeField values={settings} onPatch={patch} />
        <CEENonstopModeField
          values={settings}
          onPatch={patch}
          description="有人猜中后继续，直到所有参赛方都答完本题；关闭时首位猜中即结算本题。"
        />
        {TAG_CLUES.some((clue) => clues.includes(clue)) ? (
          <CEETagCountFields values={settings} onPatch={patch} />
        ) : null}
      </SettingsSection>
    </div>
  );
}

function ClueFields({ rules: { clues }, onChange }: FieldProps) {
  const noteId = useId();
  return (
    <div role="group" aria-label="线索" aria-describedby={noteId} className="space-y-3">
      <div className="flex flex-wrap gap-2">
        {CEE_TOURNAMENT_CLUES.map((clue) => (
          <ToggleChip
            key={clue}
            pressed={clues.includes(clue)}
            onPressedChange={(pressed) =>
              onChange({
                clues: CEE_TOURNAMENT_CLUES.filter((item) =>
                  item === clue ? pressed : clues.includes(item)
                ),
              })
            }
          >
            {TOURNAMENT_CLUE_TEXT[clue]}
          </ToggleChip>
        ))}
      </div>
      <p id={noteId} className="text-xs leading-relaxed text-muted-foreground">
        猜错后告诉选手这些信息；一项都不选，就只说猜没猜中。
      </p>
    </div>
  );
}

function FlowFields({ rules: { settings, flow }, onChange }: FieldProps) {
  const patch = (next: Partial<typeof flow>) => onChange({ flow: { ...flow, ...next } });
  return (
    <SettingsFields>
      <SettingSwitchRow
        label="人齐自动开题"
        description={
          settings.answerMode === "manual"
            ? "由裁判出题时不起作用。"
            : "各方都有人在场就自动开下一题。"
        }
        checked={flow.autoStart}
        onCheckedChange={(autoStart) => patch({ autoStart })}
      />
      <SettingSwitchRow
        label="选手掉线时暂停"
        description="停表等他回来，裁判也可以不等。"
        checked={flow.pauseOnDisconnect}
        onCheckedChange={(pauseOnDisconnect) => patch({ pauseOnDisconnect })}
      />
      <SettingSegmented
        label="观众看到作答"
        description={
          flow.spectate === "live"
            ? "边打边看。选手另开没登录的页面，也看得到对手怎么猜。"
            : "本题结束后再公开作答，防止场外报点。"
        }
        value={flow.spectate}
        options={[
          { value: "settled", label: "本题结束后" },
          { value: "live", label: "实时" },
        ]}
        onValueChange={(spectate) => patch({ spectate })}
      />
    </SettingsFields>
  );
}

const FIELDS: Record<RuleSection, (props: FieldProps) => React.ReactNode> = {
  scoring: ScoringFields,
  settings: QuestionFields,
  answerPopularity: CEETournamentPopularityFields,
  clues: ClueFields,
  flow: FlowFields,
};

/** 规则里的一段；改动按段交出去。 */
export function CEETournamentRuleFields({
  section,
  ...props
}: FieldProps & { section: RuleSection }) {
  const Fields = FIELDS[section];
  return <Fields {...props} />;
}

/** 阶段或单场的规则：哪几段自己规定，没打开的沿用上一级。 */
export function CEETournamentRuleOverrideFields({
  base,
  from,
  contest,
  overrides,
  excludeStageId,
  excludeMatchId,
  onChange,
}: {
  /** 上一级生效的规则。 */
  base: CEETournamentMatchRules;
  /** 上一级叫什么：「赛事规则」「这个阶段的规则」。 */
  from: string;
  /** 这套规则用在一对一还是混战上。 */
  contest: RuleContest;
  overrides: CEETournamentRuleOverrides;
  excludeStageId?: string;
  excludeMatchId?: string;
  /** `editing` 是正在改内容的那一段，开关整段时没有。 */
  onChange: (overrides: CEETournamentRuleOverrides, editing?: RuleSection) => void;
}) {
  const rules = applyRules(base, overrides);
  return (
    <SettingsFields>
      <CEETournamentRuleCopyBar
        target={excludeStageId ? "本阶段" : "本场"}
        excludeStageId={excludeStageId}
        excludeMatchId={excludeMatchId}
        onCopy={(source, scope) =>
          onChange(copyRuleOverrides(source, scope, overrides), scope === "all" ? undefined : scope)
        }
      />
      {RULE_SECTIONS.map((section) => {
        const own = overrides[section] !== undefined;
        return (
          <div key={section}>
            <SettingSwitchRow
              label={RULE_SECTION_TEXT[section]}
              // 沿用的一段起不起作用还要看这里改过的出题方式，所以照覆盖后的规则写。
              description={
                own
                  ? "单独规定"
                  : `沿用${from}：${ruleFacts(section, rules, contest).join("，") || "不限"}`
              }
              checked={own}
              onCheckedChange={(on) => {
                const { [section]: dropped, ...rest } = overrides;
                onChange(
                  on
                    ? { ...rest, [section]: dropped ?? base[section] ?? UNLIMITED_POPULARITY }
                    : rest
                );
              }}
            />
            <SettingReveal open={own}>
              <div className="border-l pl-4">
                <CEETournamentRuleFields
                  section={section}
                  rules={rules}
                  onChange={(patch) => onChange({ ...overrides, ...patch }, section)}
                />
              </div>
            </SettingReveal>
          </div>
        );
      })}
    </SettingsFields>
  );
}
