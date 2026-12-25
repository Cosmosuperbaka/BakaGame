import type { CEESettings } from "@bakagame/shared";
import { BookOpen } from "lucide-react";
import { SettingsAccordion } from "@/components/common/room/SettingsAccordion";
import { SettingsSection } from "@/components/common/room/settings/Layout";
import { SettingSegmented } from "@/components/common/room/settings/ChoiceFields";
import type { useCEESubjectNames } from "./UseCEESubjectNames";
import { CEEPresetBar } from "./CEEPresetBar";
import { CEEQuestionScopeFields, type CEEDirectorySync } from "./CEEQuestionScopeFields";
import { ANSWER_MODE_OPTIONS } from "./CEESettingOptions";

interface QuestionPanelProps {
  /** 展示值：房主看草稿，非房主看服务端当前设置。 */
  values: CEESettings;
  onPatch: (patch: Partial<CEESettings>) => void;
  readOnly: boolean;
  summary: string[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  subjects: ReturnType<typeof useCEESubjectNames>;
  directory: CEEDirectorySync;
  presets: Record<string, CEESettings>;
  presetName: string;
  fileError: string;
  applyPreset: (name: string) => void;
  exportSettings: () => void;
  /** 导出的方式：网页与桌面壳下载文件，安卓壳复制到剪贴板。 */
  exportMode: "download" | "copy";
  /** 复制方式下刚复制成功，按钮短暂显示「已复制」。 */
  exportCopied: boolean;
  importSettings: (file?: File) => void;
}

/** 题目设置面板：出题方式、预设与导入导出、抽题范围、角色范围与追加作品。草稿由 CEEGameSettings 持有，这里只渲染与编辑。 */
export function CEEQuestionPanel({
  values,
  onPatch,
  readOnly,
  summary,
  open,
  onOpenChange,
  subjects,
  directory,
  presets,
  presetName,
  fileError,
  applyPreset,
  exportSettings,
  exportMode,
  exportCopied,
  importSettings,
}: QuestionPanelProps) {
  return (
    <SettingsAccordion
      icon={BookOpen}
      title="题目设置"
      summary={summary}
      readOnly={readOnly}
      open={open}
      onOpenChange={onOpenChange}
    >
      <div>
        <SettingsSection>
          <SettingSegmented
            label="出题方式"
            value={values.answerMode}
            options={ANSWER_MODE_OPTIONS}
            onValueChange={(answerMode) => onPatch({ answerMode })}
            description={
              values.answerMode === "manual"
                ? "开始后由房主指定一位出题人，出题人与队友本局观战。"
                : "开始后从下面的范围里随机抽一位角色。"
            }
          />
          <CEEPresetBar
            readOnly={readOnly}
            presets={presets}
            presetName={presetName}
            fileError={fileError}
            onApplyPreset={applyPreset}
            onExport={exportSettings}
            exportMode={exportMode}
            exportCopied={exportCopied}
            onImport={importSettings}
          />
        </SettingsSection>

        <CEEQuestionScopeFields
          values={values}
          onPatch={onPatch}
          subjects={subjects}
          directory={directory}
        />
      </div>
    </SettingsAccordion>
  );
}
