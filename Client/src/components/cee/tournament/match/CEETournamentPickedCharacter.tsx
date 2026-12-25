import type { CEECharacterSummary } from "@bakagame/shared";
import { CEECharacterImage } from "@/components/cee/CEECharacterImage";

/** 裁判选来当答案的角色：图、两个名字，出题前核对用。 */
export function CEETournamentPickedCharacter({
  character,
  note,
}: {
  character: CEECharacterSummary;
  note?: string;
}) {
  const { name, nameCn } = character;
  return (
    <div className="flex min-w-0 items-center gap-3 rounded-md border bg-card p-3">
      <CEECharacterImage character={character} className="size-14 shrink-0 rounded-sm" />
      <div className="min-w-0">
        <p className="font-serif text-base font-semibold break-words">{nameCn || name}</p>
        {nameCn && nameCn !== name ? (
          <p className="text-sm break-words text-muted-foreground">{name}</p>
        ) : null}
        {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      </div>
    </div>
  );
}
