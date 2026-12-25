import { useId, useState } from "react";
import { StackedField } from "@/components/common/room/settings/Layout";
import { Input } from "@/components/ui/Input";
import {
  DATE_TIME_INPUT_MAX,
  fromLocalDateTimeInput,
  toLocalDateTimeInput,
} from "@/lib/DateTimeInput";
import { tournamentTimeZone } from "@/lib/tournament/Time";

/**
 * 填一个时刻：用浏览器自带的日期时间选择，按填的人所在的时区，标签里写明是哪个。
 * 清空或只填了一半时先不改动，离开这一格就回到上一次填好的时刻。
 */
export function CEETournamentTimeField({
  label,
  value,
  onChange,
  description,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  description?: string;
}) {
  const id = useId();
  const descriptionId = useId();
  const [blank, setBlank] = useState(false);
  return (
    <StackedField
      label={`${label}（${tournamentTimeZone(value).offset}）`}
      description={description}
      htmlFor={id}
      descriptionId={description ? descriptionId : undefined}
    >
      <Input
        id={id}
        type="datetime-local"
        max={DATE_TIME_INPUT_MAX}
        value={blank ? "" : toLocalDateTimeInput(value)}
        aria-describedby={description ? descriptionId : undefined}
        className="tabular-nums"
        onChange={(event) => {
          const next = fromLocalDateTimeInput(event.target.value);
          setBlank(next === null);
          if (next !== null) onChange(next);
        }}
        onBlur={() => setBlank(false)}
      />
    </StackedField>
  );
}
