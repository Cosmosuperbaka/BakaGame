import { useId } from "react";
import type { CEETournamentCrew, CEETournamentStaffMember } from "@bakagame/shared";
import { SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { SettingsFields } from "@/components/common/room/settings/Layout";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { TOURNAMENT_DUTY_TEXT } from "@/lib/tournament/Labels";

function RoleField({
  role,
  staff,
  chosen,
  onChange,
}: {
  role: "referee" | "director";
  staff: readonly CEETournamentStaffMember[];
  chosen: string[] | null;
  onChange: (ids: string[] | null) => void;
}) {
  const label = useId();
  const people = staff.filter(({ roles }) => roles.includes(role));
  const text = TOURNAMENT_DUTY_TEXT[role];
  const toggle = (id: string) => {
    const next = people
      .map((person) => person.id)
      .filter((entry) => (chosen?.includes(entry) ?? false) !== (entry === id));
    onChange(next.length ? next : null);
  };
  return (
    <div className="grid gap-2">
      <span id={label} className="text-sm">
        {text}
      </span>
      {people.length ? (
        <div role="group" aria-labelledby={label} className="flex flex-wrap gap-1.5">
          <ToggleChip pressed={chosen === null} onPressedChange={() => onChange(null)}>
            名单上的都可以
          </ToggleChip>
          {people.map(({ id, label: name }) => (
            <ToggleChip
              key={id}
              pressed={chosen?.includes(id) ?? false}
              onPressedChange={() => toggle(id)}
            >
              {name}
            </ToggleChip>
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          名单上还没有{text}，到「人员」里给谁加上这个身份就行。
        </p>
      )}
    </div>
  );
}

/** 这一场由谁执裁、谁导播。 */
export function CEETournamentCrewFields({
  staff,
  crew,
  onChange,
}: {
  /** 名单上的工作人员，从里面挑。 */
  staff: readonly CEETournamentStaffMember[];
  crew: CEETournamentCrew;
  onChange: (crew: CEETournamentCrew) => void;
}) {
  return (
    <SettingsFields>
      <RoleField
        role="referee"
        staff={staff}
        chosen={crew.refereeIds}
        onChange={(refereeIds) => onChange({ ...crew, refereeIds })}
      />
      <RoleField
        role="director"
        staff={staff}
        chosen={crew.directorIds}
        onChange={(directorIds) => onChange({ ...crew, directorIds })}
      />
      <SettingSwitchRow
        label="没有导播在场就暂停"
        description="有直播的场次打开它，画面不会断。"
        checked={crew.pauseWithoutDirector}
        onCheckedChange={(pauseWithoutDirector) => onChange({ ...crew, pauseWithoutDirector })}
      />
    </SettingsFields>
  );
}
