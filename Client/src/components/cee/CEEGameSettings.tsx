import { useMemo, useState } from "react";
import equal from "fast-deep-equal";
import { ShieldCheck } from "lucide-react";
import type { CEESettings, CEESource } from "@bakagame/shared";
import { SettingsAccordion } from "@/components/common/room/SettingsAccordion";
import { SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { SettingValue, SettingsSection } from "@/components/common/room/settings/Layout";
import { useWaitingSettingsSave } from "@/hooks/UseWaitingSettingsSave";
import { useCEEAction } from "@/hooks/UseCEEAction";
import { saveRoomSettingsMemory } from "@/lib/RoomSettingsMemory";
import { ceeErrorMessage, useCEEStore } from "@/stores/UseCEEStore";
import { ceePresets } from "./CEEPresets";
import { waitingSnapshotOf } from "./CEEWaitingSave";
import { CEEGuessPanel } from "./CEEGuessPanel";
import { CEEQuestionPanel } from "./CEEQuestionPanel";
import { SETTINGS_FILE_LIMIT } from "./CEESettingOptions";
import { settingsValidationMessage, summaries } from "./CEESettingsRules";
import { useSettingsDraft } from "@/hooks/UseSettingsDraft";
import { useCopyFeedback } from "@/hooks/UseCopyFeedback";
import { bakaClientType } from "@/lib/BakaChannel";
import { loadChunk } from "@/lib/ChunkRecovery";
import { useCEESubjectNames } from "./UseCEESubjectNames";

/**
 * MCP 与旁观可见答案是房间级的独立设置项，不随玩法草稿：保存时保留服务端当前的开关，
 * 避免旧草稿（含导入的设置文件）把它们改回去。
 */
function withRoomSwitches(value: CEESettings, live: CEESettings): CEESettings {
  const rest = { ...value };
  delete rest.spectatorsSeeAnswers;
  const seeAnswers =
    live.spectatorsSeeAnswers === undefined
      ? {}
      : { spectatorsSeeAnswers: live.spectatorsSeeAnswers };
  return { ...rest, ...seeAnswers, allowAgents: live.allowAgents === true };
}

/**
 * 题目与猜测设置。两个折叠面板共用一份草稿、一条防抖自动保存：分开保存会让后保存的一方用旧值覆盖另一方的修改。
 * 只在等待阶段保存，开局后丢弃未提交的草稿。使用 Bangumi 目录时，目录必须先同步入库才允许保存（服务端只从已落库的成员出题）。
 * 非房主看到同一份结构（`readOnly`），读的是当前设置；预设、导入导出与目录同步这些房主工具不出现。
 */
export function CEEGameSettings({
  roomId,
  settings,
  source,
  waiting,
  readOnly = false,
}: {
  /** 草稿所属的房间：保存时核对它仍是当前房间。 */
  roomId: string;
  settings: CEESettings;
  source: CEESource;
  waiting: boolean;
  readOnly?: boolean;
}) {
  const { draft, setDraft, epoch } = useSettingsDraft(settings, !readOnly);
  const [presetName, setPresetName] = useState("");
  const [antiCheatOpen, setAntiCheatOpen] = useState(false);
  const [questionOpen, setQuestionOpen] = useState(false);
  const [guessOpen, setGuessOpen] = useState(false);
  // 目录同步是本机动作；草稿重置为服务端值后，已同步的目录也回到服务端当前的那一个。
  const [syncedIndex, setSyncedIndex] = useState<{ epoch: number; id: number } | null>(null);
  const serverIndexId = settings.useIndex ? settings.indexId : null;
  const syncedIndexId = syncedIndex?.epoch === epoch ? syncedIndex.id : serverIndexId;
  const [directoryNotice, setDirectoryNotice] = useState("");
  const [fileError, setFileError] = useState("");
  const { run, pending } = useCEEAction();
  const presets = useMemo(() => ceePresets(), []);
  const values = readOnly ? settings : draft;
  const subjects = useCEESubjectNames(values.addedSubjects);
  const change = <K extends keyof CEESettings>(key: K, value: CEESettings[K]) =>
    setDraft((current) => ({ ...current, [key]: value }));

  const validation = readOnly ? "" : settingsValidationMessage(draft, syncedIndexId);

  useWaitingSettingsSave({
    value: draft,
    enabled: !readOnly && waiting && !validation,
    liveRoom: () => waitingSnapshotOf(roomId),
    send: async (value, live) => {
      const next = withRoomSwitches(value, live.settings);
      // 草稿被重置为服务端当前值后与之相同，没有要保存的内容，不再原样写一遍。
      if (equal(next, live.settings)) return null;
      await useCEEStore.getState().sendCommand("cee.room.settings", { settings: next });
      return next;
    },
    // MCP 接入是房间级开关，不进下次建房的记忆。
    remember: (next) => {
      const settings = { ...next, allowAgents: false };
      // 比赛线索只为这一间房开启，不作为新房默认。
      delete settings.competitionClues;
      saveRoomSettingsMemory("cee", { settings });
    },
    onError: (error) => useCEEStore.getState().reportError(error),
  });

  const syncDirectory = async (indexId: number) => {
    const result = await run("cee.directory.import", { indexId });
    if (!result) return;
    setSyncedIndex({ epoch, id: indexId });
    setDirectoryNotice(
      `已同步 ${result.subjectIds.length} 部作品${result.missingSubjectIds.length ? `，缺失 ${result.missingSubjectIds.length} 部` : ""}`
    );
  };
  const applyPreset = (name: string) => {
    // 预设只换玩法规则，出题方式是房主对这间房的选择，原样保留。
    const next = { ...structuredClone(presets[name]), answerMode: draft.answerMode };
    if (source === "native" && draft.competitionClues)
      next.competitionClues = draft.competitionClues;
    setDraft(next);
    setPresetName(name);
    setFileError("");
    setDirectoryNotice("");
    if (next.useIndex && next.indexId) void syncDirectory(next.indexId);
  };
  // 安卓壳的 WebView 不处理 blob 下载（点了没反应），也没有 navigator.share：壳内改为复制到剪贴板。
  const exportMode = bakaClientType() === "mobile" ? "copy" : "download";
  const { copied, copy } = useCopyFeedback();
  const exportSettings = () => {
    const text = JSON.stringify(draft, null, 2);
    if (exportMode === "copy") {
      void copy(text, "settings").then((ok) => setFileError(ok ? "" : "复制失败，请稍后重试"));
      return;
    }
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "cee-settings.json";
    anchor.click();
    URL.revokeObjectURL(url);
  };
  const importSettings = async (file?: File) => {
    if (!file) return;
    try {
      if (file.size > SETTINGS_FILE_LIMIT) throw new Error("配置文件过大");
      // 设置文件按 schema 校验，校验库只在真正导入文件时才加载，不进首屏包。
      const { parseCEESettings } = await loadChunk(() => import("@bakagame/shared"));
      setDraft(parseCEESettings(JSON.parse(await file.text()) as unknown));
      setPresetName("");
      setFileError("");
    } catch (failure) {
      setFileError(ceeErrorMessage(failure));
    }
  };
  const competition = source === "native" ? values.competitionClues : undefined;
  const setCompetition = (enabled: boolean) =>
    setDraft((current) => {
      const next = { ...current };
      if (enabled)
        next.competitionClues = { gender: true, year: true, rating: true, popularity: true };
      else next.competitionClues = null;
      return next;
    });
  const summary = summaries(values);
  /**
   * 反作弊由**建房那一刻**决定：面板只显示结果，不给开关。中途开关会让同一间房里的人
   * 按不同口径准入（旁观审批、断线重连的规则都会错位），服务端也把这四位锁在房里的现值上
   * （`CEERooms.applySettings`），这里根本没有可改的入口。
   */
  const antiCheatOn = settings.bakaAntiCheat === true;

  return (
    <>
      {source === "native" && antiCheatOn ? (
        <SettingsAccordion
          icon={ShieldCheck}
          title="反作弊"
          summary={summary.antiCheat}
          readOnly
          open={antiCheatOpen}
          onOpenChange={setAntiCheatOpen}
        >
          <div>
            <SettingsSection>
              <SettingValue
                label="BakaAntiCheat"
                value="已开启"
                description="建房时决定，之后不可修改：只接受 BakaGame 客户端接入、全员需登录、旁观要房主批准。"
              />
            </SettingsSection>
          </div>
        </SettingsAccordion>
      ) : null}

      <CEEQuestionPanel
        values={values}
        draft={draft}
        setDraft={setDraft}
        change={change}
        readOnly={readOnly}
        summary={summary.question}
        open={questionOpen}
        onOpenChange={setQuestionOpen}
        subjects={subjects}
        directoryNotice={directoryNotice}
        syncDirectory={syncDirectory}
        pending={pending}
        presets={presets}
        presetName={presetName}
        fileError={fileError}
        applyPreset={applyPreset}
        exportSettings={exportSettings}
        exportMode={exportMode}
        exportCopied={copied === "settings"}
        importSettings={(file) => void importSettings(file)}
      />

      <CEEGuessPanel
        values={values}
        draft={draft}
        change={change}
        readOnly={readOnly}
        summary={summary.guess}
        competition={
          source === "native" ? (
            <SettingsSection title="比赛线索">
              <SettingSwitchRow
                label="使用比赛线索"
                description="本局猜测只展示下面开启的比较项；不显示共同作品、标签或原有提示。"
                checked={Boolean(competition)}
                onCheckedChange={setCompetition}
              />
              {competition
                ? (
                    [
                      ["gender", "性别"],
                      ["year", "最晚登场"],
                      ["rating", "最高分"],
                      ["popularity", "人气"],
                    ] as const
                  ).map(([key, label]) => (
                    <SettingSwitchRow
                      key={key}
                      label={label}
                      checked={competition[key]}
                      onCheckedChange={(checked) =>
                        change("competitionClues", { ...competition, [key]: checked })
                      }
                    />
                  ))
                : null}
            </SettingsSection>
          ) : undefined
        }
        competitionEnabled={Boolean(competition)}
        open={guessOpen}
        onOpenChange={setGuessOpen}
      />

      {validation ? (
        <p role="alert" className="text-xs text-destructive">
          {validation}
        </p>
      ) : null}
    </>
  );
}
