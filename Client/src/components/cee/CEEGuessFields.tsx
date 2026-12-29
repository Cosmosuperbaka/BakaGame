import type { CEESettings } from "@bakagame/shared";
import { useSettingsReadOnly } from "@/components/common/room/settings/Layout";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";

// 房间设置与赛事规则共用的猜测字段，只渲染与编辑，草稿由使用方持有。

interface FieldProps {
  values: CEESettings;
  onPatch: (patch: Partial<CEESettings>) => void;
}

/** 猜几次、每次多久、能不能按作品找角色。 */
export function CEEAttemptFields({ values, onPatch }: FieldProps) {
  const readOnly = useSettingsReadOnly();
  return (
    <>
      <SettingStepper
        label="猜测次数"
        unit="次"
        value={values.maxAttempts}
        minimum={1}
        maximum={100}
        onChange={(value) => onPatch({ maxAttempts: value })}
      />
      <SettingStepper
        label="每次行动限时"
        // 「设为 0」是给房主的操作说明，只读视角的取值已写成「不限」
        description={readOnly ? undefined : "设为 0 表示不限行动时间。"}
        unit="秒"
        value={values.timeLimit}
        minimum={0}
        maximum={120}
        step={10}
        format={(value) => (value ? `${value} 秒` : "不限")}
        onChange={(value) => onPatch({ timeLimit: value })}
      />
      <SettingSwitchRow
        label="允许搜索作品"
        description="关闭后猜题者只能按角色名搜索。"
        checked={values.subjectSearch}
        onCheckedChange={(value) => onPatch({ subjectSearch: value })}
      />
    </>
  );
}

/** 每次猜测给出几个标签。 */
export function CEETagCountFields({ values, onPatch }: FieldProps) {
  return (
    <>
      <SettingStepper
        label="作品标签数"
        value={values.subjectTagNum}
        minimum={0}
        maximum={10}
        onChange={(value) => onPatch({ subjectTagNum: value })}
      />
      <SettingStepper
        label="角色标签数"
        value={values.characterTagNum}
        minimum={0}
        maximum={10}
        onChange={(value) => onPatch({ characterTagNum: value })}
      />
    </>
  );
}

/** 临时禁用同步模式：UI 锁定为关闭，避免玩家在修复完成前误开。 */
export function CEESyncModeField({ onPatch }: FieldProps) {
  return (
    <SettingSwitchRow
      label="同步模式"
      description="同步模式暂时禁用，当前固定按普通顺序作答。"
      checked={false}
      disabled
      onCheckedChange={() => onPatch({ syncMode: false })}
    />
  );
}

/** 血战模式：多人房与锦标赛规则共用。 */
export function CEENonstopModeField({
  values,
  onPatch,
  description = "有人猜中后继续，直到所有人结束。",
}: FieldProps & { description?: string }) {
  return (
    <SettingSwitchRow
      label="血战模式"
      description={description}
      checked={values.nonstopMode}
      onCheckedChange={(value) => onPatch({ nonstopMode: value })}
    />
  );
}
