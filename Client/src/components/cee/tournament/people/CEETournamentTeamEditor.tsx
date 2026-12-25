import { useRef } from "react";
import { Plus, Trash2, Users } from "lucide-react";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import type { CEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { teamProblems, type TeamDraft } from "@/lib/tournament/Roster";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentDraftBar } from "../manage/CEETournamentDraftBar";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentEmpty } from "../CEETournamentShell";
import { CEETournamentSortableList } from "../CEETournamentSortableList";

function TeamRow({
  team,
  index,
  problem,
  onRename,
  onRemove,
}: {
  team: TeamDraft;
  index: number;
  problem: string | undefined;
  onRename: (name: string) => void;
  onRemove: () => void;
}) {
  const { entrants } = useCEETournamentScope();
  const members = (team.id && entrants.get(team.id)?.members) || [];
  return (
    <>
      <span className="w-5 shrink-0 text-right font-ui text-xs text-muted-foreground tabular-nums">
        {index + 1}
      </span>
      <span className="cee-team grid min-w-0 flex-1 items-center gap-x-4 gap-y-1">
        <Input
          value={team.name}
          maxLength={LIMITS.teamNameLength}
          aria-label={`第 ${index + 1} 支队伍的名字`}
          aria-invalid={problem ? true : undefined}
          placeholder="队伍名"
          autoFocus={team.id === null && !team.name}
          onChange={(event) => onRename(event.target.value)}
        />
        {problem ? (
          <span className="text-sm text-destructive">{problem}</span>
        ) : (
          <span className="min-w-0 text-sm text-muted-foreground">
            {members.length ? members.join("、") : "还没有队员"}
          </span>
        )}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`删除「${team.name || "新队伍"}」`}
        className="text-muted-foreground"
        onClick={onRemove}
      >
        <Trash2 aria-hidden="true" />
      </Button>
    </>
  );
}

/** 队伍的名字与次序，连同现有的队员；谁在哪支队伍在名单里改。 */
export function CEETournamentTeamEditor({ draft }: { draft: CEETournamentDraft<TeamDraft[]> }) {
  const { view } = useCEETournamentScope();
  const { value: teams, change, form, revision } = draft;
  const list = useRef<HTMLDivElement>(null);
  const problems = teamProblems(teams);
  const teamOf = (key: string) => teams.find((team) => team.key === key)!;
  const save = async () => {
    const done = await form.submit("cee.tournament.teams", {
      tournamentId: view.id,
      revision,
      teams: teams.map(({ id, name }) => ({ id, name: name.trim() })),
    });
    if (done) useCEEStore.getState().showToast("队伍已保存", "success");
  };
  const add = (
    <Button
      variant="outline"
      size="sm"
      disabled={teams.length >= LIMITS.teams}
      onClick={() => change([...teams, { key: crypto.randomUUID(), id: null, name: "" }])}
    >
      <Plus aria-hidden="true" />
      加一支队伍
    </Button>
  );
  return (
    <div>
      <CEETournamentDraftBar
        draft={draft}
        subject="队伍"
        problems={problems.size}
        onNextProblem={() =>
          list.current?.querySelector<HTMLInputElement>("[aria-invalid=true]")?.focus()
        }
        onSave={() => void save()}
      />
      {teams.length ? (
        <div ref={list} className="space-y-3 pt-2">
          <CEETournamentSortableList
            ids={teams.map(({ key }) => key)}
            label="队伍次序"
            nameOf={(key) => teamOf(key).name || "新队伍"}
            onChange={(keys) => change(keys.map(teamOf))}
            rowClassName="border-b py-2"
          >
            {(key, index) => (
              <TeamRow
                team={teamOf(key)}
                index={index}
                problem={problems.get(key)}
                onRename={(name) =>
                  change(
                    teams.map((team) => (team.key === key ? { ...team, name } : team)),
                    `name ${key}`
                  )
                }
                onRemove={() => change(teams.filter((team) => team.key !== key))}
              />
            )}
          </CEETournamentSortableList>
          {add}
        </div>
      ) : (
        <CEETournamentEmpty icon={Users} className="mt-6" action={add}>
          还没有队伍。按队伍比赛的赛制，要先建队伍，再到名单里把选手分进去。
        </CEETournamentEmpty>
      )}
    </div>
  );
}
