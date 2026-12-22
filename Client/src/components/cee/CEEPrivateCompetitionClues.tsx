import { useId, useState } from "react";
import {
  ReadOnlyValue,
  SettingRow,
  SettingsFields,
} from "@/components/common/room/settings/Layout";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";

import {
  allCompetitionClues,
  competitionClueLabels,
  newCompetitionClues,
  type CompetitionClueKey,
} from "@/lib/CEEPrivateCompetitionClueModel";

export function CompetitionClueFields({
  selected,
  change,
  disabled,
  locked = false,
}: {
  selected: readonly CompetitionClueKey[];
  change: (keys: CompetitionClueKey[]) => void;
  disabled: boolean;
  locked?: boolean;
}) {
  const id = useId();
  return (
    <fieldset className="space-y-3 rounded-md border p-4">
      <legend className="px-1 font-semibold">公开猜测线索</legend>
      <p className="text-sm text-muted-foreground">
        选手和直播共用同一套线索。名单锁定后不可修改；关闭的线索不会随反馈发送。
      </p>
      <SettingsFields>
        {allCompetitionClues.map((key) => (
          <SettingRow
            key={key}
            label={competitionClueLabels[key]}
            disabled={disabled || locked}
            htmlFor={locked ? undefined : id + key}
          >
            {locked ? (
              <ReadOnlyValue muted={!selected.includes(key)}>
                {selected.includes(key) ? "公开" : "隐藏"}
              </ReadOnlyValue>
            ) : (
              <Switch
                id={id + key}
                disabled={disabled}
                checked={selected.includes(key)}
                onCheckedChange={(on) =>
                  change(allCompetitionClues.filter((k) => (k === key ? on : selected.includes(k))))
                }
              />
            )}
          </SettingRow>
        ))}
      </SettingsFields>
    </fieldset>
  );
}

export function EnrollmentClueEditor({
  official,
  disabled,
  locked,
  save,
}: {
  official: CompetitionClueKey[] | undefined;
  disabled: boolean;
  locked: boolean;
  save: (v: CompetitionClueKey[]) => void;
}) {
  const [draft, setDraft] = useState<CompetitionClueKey[] | null>(null);
  // A missing field on an old record doesn't prove all clues are on or off.
  if (official === undefined && draft === null)
    return (
      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">本场沿用原有线索设置。</p>
        {!locked && (
          <Button
            type="button"
            variant="outline"
            className="w-fit"
            disabled={disabled}
            onClick={() => setDraft([...newCompetitionClues])}
          >
            自定义公开线索
          </Button>
        )}
      </div>
    );
  const selected = draft ?? official ?? [];
  return (
    <div className="grid gap-2">
      <CompetitionClueFields
        selected={selected}
        change={setDraft}
        disabled={disabled}
        locked={locked}
      />
      {!locked && (
        <Button
          type="button"
          className="w-fit"
          disabled={
            disabled ||
            draft === null ||
            (official !== undefined && draft.join() === official.join())
          }
          onClick={() => save(selected)}
        >
          保存公开线索
        </Button>
      )}
    </div>
  );
}
