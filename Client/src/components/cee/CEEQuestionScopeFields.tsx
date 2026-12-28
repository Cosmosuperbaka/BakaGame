import type { CEESettings } from "@bakagame/shared";
import { CEE_SETTING_BOUNDS, SUBJECT_YEAR_BOUNDS } from "@bakagame/shared/values";
import { AnimatePresence, motion } from "framer-motion";
import { BookOpen, Filter, Users, X } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import {
  SettingReveal,
  SettingValue,
  SettingsSection,
  useSettingsReadOnly,
} from "@/components/common/room/settings/Layout";
import { SettingStepper, SettingYearRange } from "@/components/common/room/settings/NumberFields";
import { SettingSelect, SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { listItem } from "@/lib/motion/Choreography";
import type { useCEESubjectNames } from "./UseCEESubjectNames";
import { MAX_ADDED_SUBJECTS, META_TAGS } from "./CEESettingOptions";
import { CEESubjectSearch } from "./CEESearch";

/** 目录同步是本机动作：从目录出题前要先同步入库，结果只提示给操作的人。 */
export interface CEEDirectorySync {
  notice: string;
  syncing: boolean;
  sync: (indexId: number) => void;
}

/** 从哪里出题：抽题范围、角色范围与追加作品。房间设置与赛事规则共用，只渲染与编辑，草稿由使用方持有。 */
export function CEEQuestionScopeFields({
  values,
  onPatch,
  subjects,
  directory,
}: {
  values: CEESettings;
  onPatch: (patch: Partial<CEESettings>) => void;
  subjects: ReturnType<typeof useCEESubjectNames>;
  directory: CEEDirectorySync;
}) {
  const readOnly = useSettingsReadOnly();
  const scopedByDirectory = values.useIndex;
  const setMetaTag = (index: number, value: string) =>
    onPatch({
      metaTags: [0, 1, 2].map((position) =>
        position === index ? value : (values.metaTags[position] ?? "")
      ),
    });
  // 相邻小节靠兄弟关系画分隔线，这里不能再套一层包装。
  return (
    <>
      <SettingsSection title="抽题范围" icon={Filter}>
        <SettingSwitchRow
          label="使用 Bangumi 目录"
          description="从已同步的目录和追加作品中抽题，忽略年份和热度排名。"
          checked={values.useIndex}
          onCheckedChange={(value) => onPatch({ useIndex: value })}
        />
        <SettingReveal open={values.useIndex}>
          <SettingTextField
            label="目录编号"
            inputMode="numeric"
            value={values.indexId ? String(values.indexId) : ""}
            placeholder="Bangumi 目录编号"
            description={directory.notice || undefined}
            onChange={(text) => {
              const value = Number(text);
              onPatch({ indexId: text && Number.isInteger(value) && value > 0 ? value : null });
            }}
            action={
              <Button
                variant="outline"
                className="h-10 shrink-0"
                loading={directory.syncing}
                disabled={!values.indexId}
                onClick={() => {
                  if (values.indexId) directory.sync(values.indexId);
                }}
              >
                同步目录
              </Button>
            }
          />
        </SettingReveal>
        <SettingYearRange
          label="年份范围"
          description={
            scopedByDirectory
              ? undefined
              : "按作品上映年份筛选。角色的最早、最晚登场可能超出这个范围。"
          }
          start={values.startYear}
          end={values.endYear}
          minimum={SUBJECT_YEAR_BOUNDS.min}
          maximum={SUBJECT_YEAR_BOUNDS.max}
          disabled={scopedByDirectory}
          onChange={(start, end) =>
            onPatch({ startYear: start ?? values.startYear, endYear: end ?? values.endYear })
          }
        />
        <SettingStepper
          label="热度前几部"
          value={values.topNSubjects}
          minimum={CEE_SETTING_BOUNDS.topNSubjects.min}
          maximum={CEE_SETTING_BOUNDS.topNSubjects.max}
          step={5}
          disabled={scopedByDirectory}
          format={(value) => `前 ${value} 部`}
          onChange={(value) => onPatch({ topNSubjects: value })}
        />
        <SettingSwitchRow
          label="按年榜抽题"
          description={
            scopedByDirectory
              ? "使用目录时，年榜设置不生效。"
              : `先等概率抽有题的年份，再从当年热度前${values.topNSubjects}部中等概率抽有候选角色的作品。关闭时按整段年份的总榜抽题。`
          }
          disabled={scopedByDirectory}
          checked={values.useSubjectPerYear}
          onCheckedChange={(value) => onPatch({ useSubjectPerYear: value })}
        />
        <div className={readOnly ? "space-y-4" : "grid gap-3 sm:grid-cols-3"}>
          {META_TAGS.map((tag, index) => (
            <SettingSelect
              key={tag.label}
              label={tag.label}
              value={values.metaTags[index] ?? ""}
              onChange={(value) => setMetaTag(index, value)}
              options={tag.values.map((value) => ({ value, label: value || tag.all }))}
            />
          ))}
        </div>
      </SettingsSection>

      <SettingsSection title="角色范围" icon={Users}>
        <SettingSwitchRow
          label="仅主角"
          checked={values.mainCharacterOnly}
          onCheckedChange={(value) => onPatch({ mainCharacterOnly: value })}
        />
        <SettingStepper
          label="每部候选角色数"
          unit="人"
          value={values.characterNum}
          minimum={CEE_SETTING_BOUNDS.characterNum.min}
          maximum={CEE_SETTING_BOUNDS.characterNum.max}
          onChange={(value) => onPatch({ characterNum: value })}
        />
      </SettingsSection>

      <SettingsSection title={`追加作品（${values.addedSubjects.length}）`} icon={BookOpen}>
        {readOnly ? (
          <SettingValue
            label="作品"
            value={values.addedSubjects.map(subjects.nameOf).join("、") || "无"}
          />
        ) : (
          <>
            <div className="flex flex-wrap gap-1.5 empty:hidden">
              <AnimatePresence initial={false}>
                {values.addedSubjects.map((id) => (
                  <motion.span
                    key={id}
                    variants={listItem}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    layout="position"
                    className="inline-flex max-w-full items-center gap-1 rounded-md border bg-secondary py-0.5 pr-0.5 pl-2 text-xs text-secondary-foreground"
                  >
                    <Hint label={subjects.nameOf(id)}>
                      <span className="min-w-0 truncate">{subjects.nameOf(id)}</span>
                    </Hint>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      className="shrink-0 rounded-sm text-muted-foreground hover:text-destructive"
                      aria-label={`移除作品 ${subjects.nameOf(id)}`}
                      onClick={() =>
                        onPatch({
                          addedSubjects: values.addedSubjects.filter((value) => value !== id),
                        })
                      }
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </motion.span>
                ))}
              </AnimatePresence>
            </div>
            <CEESubjectSearch
              addedIds={values.addedSubjects}
              disabled={values.addedSubjects.length >= MAX_ADDED_SUBJECTS}
              onAdd={(subject) => {
                subjects.remember(subject.id, subject.nameCn || subject.name);
                onPatch({ addedSubjects: [...new Set([...values.addedSubjects, subject.id])] });
              }}
            />
          </>
        )}
      </SettingsSection>
    </>
  );
}
