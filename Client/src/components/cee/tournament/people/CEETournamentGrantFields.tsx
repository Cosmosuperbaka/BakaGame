import { useId } from "react";
import type { CEETournamentGrant } from "@bakagame/shared";
import { CEE_TOURNAMENT_STAFF } from "@bakagame/shared/values";
import { SettingSelect } from "@/components/common/room/settings/ChoiceFields";
import { SettingReveal, SettingsFields } from "@/components/common/room/settings/Layout";
import { LockedChip, ToggleChip } from "@/components/ui/ToggleChip";
import { TOURNAMENT_DUTY_TEXT } from "@/lib/tournament/Labels";
import { toggleStaff } from "@/lib/tournament/Roster";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 进名单后是什么身份、归哪支队伍：批量加人、生成邀请码与改一个人共用。 */
export function CEETournamentGrantFields({
  grant,
  onChange,
  teamLabel = "队伍",
  noTeam = "先不分队",
  lockedAdmin = null,
}: {
  grant: CEETournamentGrant;
  onChange: (grant: CEETournamentGrant) => void;
  teamLabel?: string;
  /** 队伍一栏留空时怎么写。 */
  noTeam?: string;
  /** 管理员这一格只显示、不能点掉时写什么。 */
  lockedAdmin?: string | null;
}) {
  const { view } = useCEETournamentScope();
  const label = useId();
  const { player, staff, teamId } = grant;
  return (
    <SettingsFields>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <span id={label} className="text-sm">
          身份
        </span>
        <div role="group" aria-labelledby={label} className="flex flex-wrap gap-1.5">
          <ToggleChip
            pressed={player}
            onPressedChange={(on) => onChange({ ...grant, player: on, teamId: on ? teamId : null })}
          >
            {TOURNAMENT_DUTY_TEXT.player}
          </ToggleChip>
          {CEE_TOURNAMENT_STAFF.map((role) =>
            role === "admin" && lockedAdmin ? (
              <LockedChip key={role}>{lockedAdmin}</LockedChip>
            ) : (
              <ToggleChip
                key={role}
                pressed={staff.includes(role)}
                onPressedChange={() => onChange({ ...grant, staff: toggleStaff(staff, role) })}
              >
                {TOURNAMENT_DUTY_TEXT[role]}
              </ToggleChip>
            )
          )}
        </div>
      </div>
      <SettingReveal open={player && view.teams.length > 0}>
        <SettingSelect
          label={teamLabel}
          value={teamId ?? ""}
          options={[
            { value: "", label: noTeam },
            ...view.teams.map(({ id, name }) => ({ value: id, label: name })),
          ]}
          onChange={(next) => onChange({ ...grant, teamId: next || null })}
        />
      </SettingReveal>
    </SettingsFields>
  );
}
