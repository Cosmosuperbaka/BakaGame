import { useState } from "react";
import type { CEECompetitionClues, CEESettings } from "@bakagame/shared";
import { Lightbulb, Search, Swords, Tags } from "lucide-react";
import { SettingsAccordion } from "@/components/common/room/SettingsAccordion";
import {
  SettingReveal,
  SettingsFields,
  SettingsSection,
} from "@/components/common/room/settings/Layout";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { CEE_CLUE_FIELDS, CEE_FIELD_LABEL } from "./CEEComparison";
import { CEEAttemptFields, CEESyncModeField, CEETagCountFields } from "./CEEGuessFields";
import { offOr } from "./CEESettingsRules";

interface GuessPanelProps {
  values: CEESettings;
  onPatch: (patch: Partial<CEESettings>) => void;
  onCluesChange: (clues: CEECompetitionClues | null) => void;
  readOnly: boolean;
  /** 增强房才有比赛线索；原版房由上游判定，没有这一节。 */
  native: boolean;
  summary: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** 第一次开启时四项全给，房主再按需关掉。 */
const ALL_CLUES: CEECompetitionClues = {
  gender: true,
  year: true,
  rating: true,
  popularity: true,
};

/** 比赛线索的总开关与四个比较项。关掉再开沿用刚才选过的组合；四项都关也成立，只告诉玩家是否猜中。 */
function CompetitionClueFields({
  clues,
  onChange,
}: {
  clues: CEECompetitionClues | null;
  onChange: (clues: CEECompetitionClues | null) => void;
}) {
  const [lastClues, setLastClues] = useState(ALL_CLUES);
  const shown = clues ?? lastClues;
  return (
    <>
      <SettingSwitchRow
        label="比赛线索"
        description="每次猜测只给出下面选中的比较项，不给共同作品、标签和提示。"
        checked={clues !== null}
        onCheckedChange={(enabled) => {
          if (clues) setLastClues(clues);
          onChange(enabled ? lastClues : null);
        }}
      />
      <SettingReveal open={clues !== null}>
        <SettingsFields>
          {CEE_CLUE_FIELDS.map(({ clue, field }) => (
            <SettingSwitchRow
              key={clue}
              label={CEE_FIELD_LABEL[field]}
              checked={shown[clue]}
              onCheckedChange={(checked) => onChange({ ...shown, [clue]: checked })}
            />
          ))}
        </SettingsFields>
      </SettingReveal>
    </>
  );
}

/** 猜测设置面板：次数与限时、比赛线索、标签、提示与玩法规则。草稿由 CEEGameSettings 持有，这里只渲染与编辑。 */
export function CEEGuessPanel({
  values,
  onPatch,
  onCluesChange,
  readOnly,
  native,
  summary,
  open,
  onOpenChange,
}: GuessPanelProps) {
  const clues = values.competitionClues ?? null;
  const setHint = (index: number, value: number) =>
    onPatch({
      useHints: [0, 1, 2].map((position) =>
        position === index ? value : (values.useHints[position] ?? 0)
      ),
    });
  return (
    <SettingsAccordion
      icon={Search}
      title="猜测设置"
      summary={summary}
      readOnly={readOnly}
      open={open}
      onOpenChange={onOpenChange}
    >
      <div>
        <SettingsSection>
          <CEEAttemptFields values={values} onPatch={onPatch} />
        </SettingsSection>

        {native ? (
          <SettingsSection>
            <CompetitionClueFields clues={clues} onChange={onCluesChange} />
          </SettingsSection>
        ) : null}

        {/* 比赛线索不给标签与提示：这几项此时不起作用，收起来，取值留着 */}
        <SettingsSection title="标签" icon={Tags} open={!clues}>
          <CEETagCountFields values={values} onPatch={onPatch} />
        </SettingsSection>

        <SettingsSection title="提示" icon={Lightbulb} open={!clues}>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {readOnly
              ? "提示在剩余次数降到设定值时出现。"
              : "提示在剩余次数降到设定值时出现，0 为关闭，按从大到小填写。"}
          </p>
          {[0, 1, 2].map((index) => (
            <SettingStepper
              key={index}
              label={`第 ${index + 1} 条文本提示`}
              value={values.useHints[index] ?? 0}
              minimum={0}
              maximum={values.maxAttempts}
              format={(value) => offOr(value, `剩 ${value} 次时`)}
              onChange={(value) => setHint(index, value)}
            />
          ))}
          <SettingStepper
            label="图片提示"
            value={values.useImageHint}
            minimum={0}
            maximum={values.maxAttempts}
            format={(value) => offOr(value, `剩 ${value} 次时`)}
            onChange={(value) => onPatch({ useImageHint: value })}
          />
        </SettingsSection>

        <SettingsSection title="玩法规则" icon={Swords}>
          <CEESyncModeField values={values} onPatch={onPatch} />
          <SettingSwitchRow
            label="血战模式"
            description="有人猜中后继续，直到所有人结束。"
            checked={values.nonstopMode}
            onCheckedChange={(value) => onPatch({ nonstopMode: value })}
          />
          <SettingSwitchRow
            label="角色全局 BP"
            description="别人猜过的角色不能再猜。"
            checked={values.globalPick}
            onCheckedChange={(value) => onPatch({ globalPick: value })}
          />
          <SettingReveal open={!clues}>
            <SettingSwitchRow
              label="标签全局 BP"
              description="已被发现的标签对其他人隐藏。"
              checked={values.tagBan}
              onCheckedChange={(value) => onPatch({ tagBan: value })}
            />
          </SettingReveal>
        </SettingsSection>
      </div>
    </SettingsAccordion>
  );
}
