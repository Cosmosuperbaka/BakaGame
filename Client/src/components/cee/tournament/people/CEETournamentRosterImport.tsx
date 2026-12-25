import { useId, useState } from "react";
import { CircleAlert } from "lucide-react";
import type { CEETournamentGrant } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Label } from "@/components/ui/Label";
import { Textarea } from "@/components/ui/Textarea";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import type { OriginPoint } from "@/lib/motion/Origin";
import {
  missingTeams,
  parseRoster,
  rosterEntries,
  teamDrafts,
  type RosterLine,
} from "@/lib/tournament/Roster";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentGrantFields } from "./CEETournamentGrantFields";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";

const EXAMPLE = "例如：\n10001 雾切 青空文库\n10002 小满 青空文库\n10003 阿绫";

/** 读出来的几行，行号与原文一致；有错的写明原因。 */
function Preview({
  label: name,
  lines,
  grant,
}: {
  label: string;
  lines: readonly RosterLine[];
  grant: CEETournamentGrant;
}) {
  const { view } = useCEETournamentScope();
  if (!lines.length) return null;
  const usual = view.teams.find(({ id }) => id === grant.teamId)?.name ?? "";
  return (
    <ol aria-label={name} className="divide-y rounded-md border font-ui text-sm">
      {lines.map(({ line, qqNumber, label, teamName, problem }) => (
        <li key={line} value={line} className="flex flex-wrap items-center gap-x-3 px-3 py-1.5">
          <span className="w-5 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
            {line}
          </span>
          <span className="shrink-0 text-muted-foreground tabular-nums">{qqNumber}</span>
          <span className="min-w-0 flex-1 truncate font-semibold">{label}</span>
          {problem ? (
            <span className="flex w-full items-center gap-1 text-xs text-destructive">
              <CircleAlert aria-hidden="true" className="size-3.5 shrink-0" />
              {problem}
            </span>
          ) : (
            <span className="max-w-36 shrink-0 truncate text-xs text-muted-foreground">
              {grant.player ? teamName || usual : ""}
            </span>
          )}
        </li>
      ))}
    </ol>
  );
}

/** 名单里写到、赛事里还没有的队伍：当场建好，名单自动对上。 */
function MissingTeams({ names }: { names: readonly string[] }) {
  const { view } = useCEETournamentScope();
  const form = useCEETournamentForm(() => {});
  const create = () =>
    form.submit("cee.tournament.teams", {
      tournamentId: view.id,
      revision: view.revision,
      teams: [
        ...teamDrafts(view.teams).map(({ id, name }) => ({ id, name })),
        ...names.map((name) => ({ id: null, name })),
      ],
    });
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
        <p className="min-w-0 flex-1 basis-40">还没有这些队伍：{names.join("、")}</p>
        <Button variant="outline" size="sm" loading={form.busy} onClick={() => void create()}>
          建好这 {names.length} 支队伍
        </Button>
      </div>
      {form.error ? <FormAlert>{form.error}</FormAlert> : null}
    </div>
  );
}

/** 还差什么才能提交；某一行自己的错写在那一行上，这里只说有几行。 */
function batchProblem(
  lines: readonly RosterLine[],
  wrong: number,
  grant: CEETournamentGrant
): string | null {
  if (!lines.length) return "先填至少一个人";
  if (wrong) return `还有 ${wrong} 行要改`;
  if (lines.length > LIMITS.rosterPerCommand)
    return `一次最多加 ${LIMITS.rosterPerCommand} 人，剩下的下次再贴`;
  return grant.player || grant.staff.length ? null : "先选他们是什么身份";
}

function ImportForm({ onClose }: { onClose: () => void }) {
  const { view } = useCEETournamentScope();
  const id = useId();
  const [text, setText] = useState("");
  const [grant, setGrant] = useState<CEETournamentGrant>({ staff: [], player: true, teamId: null });
  const form = useCEETournamentForm(onClose);
  const lines = parseRoster(text, view.teams);
  const missing = missingTeams(lines);
  const wrong = lines.filter(({ problem }) => problem);
  const problem = batchProblem(lines, wrong.length, grant);
  const submit = async () => {
    const done = await form.submit("cee.tournament.rosterAdd", {
      tournamentId: view.id,
      entries: rosterEntries(lines, grant),
    });
    if (done) useCEEStore.getState().showToast(`已加入 ${lines.length} 人`, "success");
  };
  return (
    <CEETournamentStepFrame
      title="加人"
      description="一行一个：QQ 号、参赛名、队伍（可以不写）。还没注册的先占着位置，等他用这个 QQ 号登录。"
      problem={problem}
      error={form.error}
      busy={form.busy}
      submitLabel={problem ? "加入名单" : `加入 ${lines.length} 人`}
      onBack={null}
      onSubmit={submit}
    >
      <div>
        <Label htmlFor={id} className="sr-only">
          名单
        </Label>
        <Textarea
          id={id}
          rows={6}
          autoFocus
          value={text}
          onChange={(event) => setText(event.target.value)}
          placeholder={EXAMPLE}
          className="cee-sample tabular-nums"
        />
      </div>
      {missing.length ? <MissingTeams names={missing} /> : null}
      {/* 有错的紧跟在填的地方下面，不必从一长串里找；没错的放在最后。 */}
      <Preview label="要改的" lines={wrong} grant={grant} />
      <CEETournamentGrantFields
        grant={grant}
        onChange={setGrant}
        teamLabel="没写队伍的归到"
        noTeam="先不分队"
      />
      <Preview label="读出来的名单" lines={lines.filter((line) => !line.problem)} grant={grant} />
    </CEETournamentStepFrame>
  );
}

/** 一次贴进多行名单，逐行预览，改好再提交。 */
export function CEETournamentRosterImport({
  open,
  origin,
  onClose,
}: {
  open: boolean;
  origin: OriginPoint | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent framed>
        <ImportForm onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
