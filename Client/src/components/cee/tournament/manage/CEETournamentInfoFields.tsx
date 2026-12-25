import type {
  CEETournamentInfo,
  CEETournamentRegistrationMode,
  CEETournamentVisibility,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_LIMITS as LIMITS,
  CEE_TOURNAMENT_REGISTRATION_MODES,
  CEE_TOURNAMENT_VISIBILITIES,
} from "@bakagame/shared/values";
import { SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { SettingReveal, SettingsFields } from "@/components/common/room/settings/Layout";
import { SettingTextArea, SettingTextField } from "@/components/common/room/settings/TextFields";
import type { InfoSection } from "@/lib/tournament/Info";
import { TOURNAMENT_REGISTRATION_TEXT, TOURNAMENT_VISIBILITY_TEXT } from "@/lib/tournament/Labels";
import { moveStart } from "@/lib/tournament/Schedule";
import { CEETournamentChoiceCards } from "./CEETournamentChoiceCards";
import { CEETournamentTimeField } from "../CEETournamentTimeField";

const REGISTRATION_NOTE: Record<CEETournamentRegistrationMode, string> = {
  open: "谁都能在主页报名。",
  invite: "凭邀请码加入，每个码只能用一次。",
  closed: "选手由你直接填进名单。",
};
const REGISTRATIONS = CEE_TOURNAMENT_REGISTRATION_MODES.map((value) => ({
  value,
  title: TOURNAMENT_REGISTRATION_TEXT[value],
  note: REGISTRATION_NOTE[value],
}));
const VISIBILITY_NOTE: Record<CEETournamentVisibility, string> = {
  public: "列在大厅里，谁都能看。",
  link: "不进大厅，拿到链接的人能看。",
  members: "名单上的人才能看赛况，其他人只看得到主页。",
};
const VISIBILITIES = [...CEE_TOURNAMENT_VISIBILITIES].reverse().map((value) => ({
  value,
  title: TOURNAMENT_VISIBILITY_TEXT[value],
  note: VISIBILITY_NOTE[value],
}));

interface CEETournamentInfoFieldsProps {
  info: CEETournamentInfo;
  /** `merge` 相同的接连几笔算同一步，撤销时一次退回。 */
  onChange: (info: CEETournamentInfo, merge?: string) => void;
  /** 几段接着排、各段没有自己的标题时，给几选一的那两段写上标题。 */
  headed?: boolean;
}

function BasicFields({ info, onChange }: CEETournamentInfoFieldsProps) {
  return (
    <SettingsFields>
      <SettingTextField
        label="标题"
        value={info.title}
        onChange={(title) => onChange({ ...info, title }, "title")}
        placeholder="例如：冬日猜角色大师赛"
        maxLength={LIMITS.titleLength}
      />
      <SettingTextArea
        label="公告"
        value={info.notice}
        onChange={(notice) => onChange({ ...info, notice }, "notice")}
        placeholder="奖励、群号、注意事项，写在主页最前面"
        maxLength={LIMITS.noticeLength}
        rows={6}
      />
    </SettingsFields>
  );
}

function TimeFields({ info, onChange }: CEETournamentInfoFieldsProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <CEETournamentTimeField
        label="开始"
        value={info.startAt}
        onChange={(startAt) => onChange({ ...info, ...moveStart(info, startAt) }, "startAt")}
      />
      <CEETournamentTimeField
        label="结束"
        value={info.endAt}
        onChange={(endAt) => onChange({ ...info, endAt }, "endAt")}
      />
    </div>
  );
}

function RegistrationFields({ info, onChange, headed }: CEETournamentInfoFieldsProps) {
  const { registration } = info;
  const { mode, until, approval } = registration;
  const patch = (change: Partial<typeof registration>, merge?: string) =>
    onChange({ ...info, registration: { ...registration, ...change } }, merge);
  return (
    <SettingsFields>
      <CEETournamentChoiceCards
        label="报名方式"
        headed={headed}
        value={mode}
        options={REGISTRATIONS}
        onChange={(next) => patch({ mode: next })}
      />
      <SettingReveal open={mode === "open"}>
        <SettingSwitchRow
          label="报名要审核"
          description="关掉后填完就直接进名单。"
          checked={approval}
          onCheckedChange={(next) => patch({ approval: next })}
        />
      </SettingReveal>
      <SettingReveal open={mode !== "closed"}>
        <SettingSwitchRow
          label="到时间自动截止"
          description="不设的话一直收到赛事结束，或者你改成不收报名。"
          checked={until !== null}
          onCheckedChange={(on) => patch({ until: on ? info.startAt : null })}
        />
        <SettingReveal open={until !== null}>
          <CEETournamentTimeField
            label="报名截止"
            value={until ?? info.startAt}
            onChange={(next) => patch({ until: next }, "until")}
          />
        </SettingReveal>
      </SettingReveal>
    </SettingsFields>
  );
}

function VisibilityFields({ info, onChange, headed }: CEETournamentInfoFieldsProps) {
  return (
    <CEETournamentChoiceCards
      label="谁看得到"
      headed={headed}
      value={info.visibility}
      options={VISIBILITIES}
      onChange={(visibility) => onChange({ ...info, visibility })}
    />
  );
}

const FIELDS = {
  basic: BasicFields,
  time: TimeFields,
  registration: RegistrationFields,
  visibility: VisibilityFields,
} satisfies Record<InfoSection, unknown>;

/** 赛事信息里的一段字段：管理页与创建赛事共用。只管填，不管存。 */
export function CEETournamentInfoFields({
  section,
  ...props
}: CEETournamentInfoFieldsProps & { section: InfoSection }) {
  const Fields = FIELDS[section];
  return <Fields {...props} />;
}
