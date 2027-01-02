import { useId, useState } from "react";
import type { CEETournamentMatchRules, CEETournamentRuleOverrides } from "@bakagame/shared";
import { FormAlert } from "@/components/account/FormAlert";
import { SettingRow } from "@/components/common/room/settings/Layout";
import {
  parsePopularity,
  popularityProblem,
  UNLIMITED_POPULARITY,
  validPopularity,
} from "@/lib/tournament/AnswerPopularity";

/**
 * 一头的人气。边输边交出去，不等失焦，填错时保存键当场就停用；
 * 草稿被撤销、复制或放弃时，显示跟着草稿里的数走。
 */
function PopularityInput({
  label,
  value,
  invalid,
  describedBy,
  onChange,
}: {
  label: string;
  value: number | null;
  invalid: boolean;
  describedBy: string;
  onChange: (value: number | null) => void;
}) {
  const [text, setText] = useState("");
  const shown = parsePopularity(text) === value ? text : String(value ?? "");
  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      value={shown}
      placeholder="不限"
      onChange={(event) => {
        setText(event.target.value);
        onChange(parsePopularity(event.target.value));
      }}
      onKeyDown={(event) => {
        // 放在弹窗表单里时，回车不能连带把整张表单交出去。
        if (event.key === "Enter") event.preventDefault();
      }}
      className="h-7 w-20 rounded-full bg-transparent px-2 text-center text-sm font-medium tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground focus-visible:bg-background aria-invalid:text-destructive dark:focus-visible:bg-secondary"
    />
  );
}

/** 系统抽题时，题目角色的人气要落在哪一段；两头都可以留空。 */
export function CEETournamentPopularityFields({
  rules: { settings, answerPopularity: range = UNLIMITED_POPULARITY },
  onChange,
}: {
  rules: CEETournamentMatchRules;
  onChange: (patch: CEETournamentRuleOverrides) => void;
}) {
  const id = useId();
  const noteId = `${id}-note`;
  const problemId = `${id}-problem`;
  const problem = popularityProblem(range);
  // 两头各自都填对了还有问题，就是次序反了，两格一起标出来。
  const reversed = problem !== null && validPopularity(range.min) && validPopularity(range.max);
  const describedBy = problem ? `${noteId} ${problemId}` : noteId;
  return (
    <div className="space-y-2">
      <SettingRow
        label="角色人气"
        description={
          settings.answerMode === "manual"
            ? "由裁判出题时不起作用。"
            : "只抽人气在这个范围内的角色，两头的数也算在内；留空的一边不限。"
        }
        descriptionId={noteId}
      >
        <div
          role="group"
          aria-label="角色人气范围"
          className="flex h-9 items-center gap-0.5 rounded-full bg-muted p-1 has-[input:focus-visible]:outline-2 has-[input:focus-visible]:outline-ring"
        >
          <PopularityInput
            label="最低角色人气"
            value={range.min}
            invalid={reversed || !validPopularity(range.min)}
            describedBy={describedBy}
            onChange={(min) => onChange({ answerPopularity: { ...range, min } })}
          />
          <span className="px-0.5 text-xs text-muted-foreground" aria-hidden="true">
            至
          </span>
          <PopularityInput
            label="最高角色人气"
            value={range.max}
            invalid={reversed || !validPopularity(range.max)}
            describedBy={describedBy}
            onChange={(max) => onChange({ answerPopularity: { ...range, max } })}
          />
        </div>
      </SettingRow>
      {problem ? (
        <div id={problemId}>
          <FormAlert>{problem}</FormAlert>
        </div>
      ) : null}
    </div>
  );
}
