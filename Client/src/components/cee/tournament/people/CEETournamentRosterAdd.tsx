import { useId, useLayoutEffect, useRef, useState } from "react";
import { motion, useIsPresent } from "framer-motion";
import { Check, CircleAlert } from "lucide-react";
import type { CEETournamentGrant, CEETournamentRosterEntry } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { Button } from "@/components/ui/Button";
import { Dialog, DialogContent } from "@/components/ui/Dialog";
import { Label } from "@/components/ui/Label";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Textarea } from "@/components/ui/Textarea";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { listItem, playerRelayout } from "@/lib/motion/Choreography";
import type { OriginPoint } from "@/lib/motion/Origin";
import {
  isWrongQqNumber,
  missingTeams,
  parseRoster,
  personProblem,
  rosterEntries,
  teamDrafts,
  type RosterLine,
  type RosterPerson,
} from "@/lib/tournament/Roster";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentGrantFields } from "./CEETournamentGrantFields";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";

const EXAMPLE = "例如：\n10001，雾切，青空文库\n10002，Baka Cirno，青空文库\n10003，阿绫";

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
function batchProblem(lines: readonly RosterLine[]): string | null {
  const wrong = lines.filter(({ problem }) => problem).length;
  if (!lines.length) return "先填至少一个人";
  if (wrong) return `还有 ${wrong} 行要改`;
  return lines.length > LIMITS.rosterPerCommand
    ? `一次最多加 ${LIMITS.rosterPerCommand} 人，剩下的下次再贴`
    : null;
}

/** 一个一个填：填好一个按回车就加进去，身份与队伍留给下一个接着用。 */
function PersonFields({
  person,
  onChange,
}: {
  person: RosterPerson;
  onChange: (person: RosterPerson) => void;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <SettingTextField
        label="QQ 号"
        value={person.qqNumber}
        onChange={(qqNumber) => onChange({ ...person, qqNumber })}
        placeholder="他登录用的那个"
        inputMode="numeric"
        autoFocus
        error={isWrongQqNumber(person) ? "QQ 号是 5 到 11 位数字" : null}
      />
      <SettingTextField
        label="参赛名"
        value={person.label}
        onChange={(label) => onChange({ ...person, label })}
        placeholder="赛程和比分里显示的名字"
        maxLength={LIMITS.labelLength}
      />
    </div>
  );
}

/** 这一趟加进去的人，最近的在最前。 */
function Added({ names }: { names: readonly string[] }) {
  if (!names.length) return null;
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted-foreground tabular-nums">刚加了 {names.length} 人</p>
      <ul aria-label="刚加进名单的" className="flex flex-wrap gap-1.5">
        {names.map((name, index) => (
          <motion.li
            key={names.length - index}
            layout="position"
            variants={listItem}
            initial="initial"
            animate="animate"
            transition={playerRelayout}
            className="flex max-w-full items-center gap-1 rounded-full border bg-background px-2.5 py-1 text-xs"
          >
            <Check aria-hidden="true" className="size-3 shrink-0 text-success" />
            <span className="truncate">{name}</span>
          </motion.li>
        ))}
      </ul>
    </div>
  );
}

/** 一行一个地贴：逐行预览，改好再一起提交。 */
function BatchFields({
  text,
  onText,
  lines,
  grant,
  onGrant,
}: {
  text: string;
  onText: (text: string) => void;
  lines: readonly RosterLine[];
  grant: CEETournamentGrant;
  onGrant: (grant: CEETournamentGrant) => void;
}) {
  const id = useId();
  const missing = missingTeams(lines);
  return (
    <>
      <div>
        <Label htmlFor={id} className="sr-only">
          名单
        </Label>
        <Textarea
          id={id}
          rows={6}
          autoFocus
          value={text}
          onChange={(event) => onText(event.target.value)}
          placeholder={EXAMPLE}
          className="cee-sample tabular-nums"
        />
      </div>
      {missing.length ? <MissingTeams names={missing} /> : null}
      {/* 有错的紧跟在填的地方下面，不必从一长串里找；没错的放在最后。 */}
      <Preview label="要改的" lines={lines.filter(({ problem }) => problem)} grant={grant} />
      <CEETournamentGrantFields
        grant={grant}
        onChange={onGrant}
        teamLabel="没写队伍的归到"
        noTeam="先不分队"
      />
      <Preview label="读出来的名单" lines={lines.filter((line) => !line.problem)} grant={grant} />
    </>
  );
}

type Mode = "single" | "batch";
const MODES: { value: Mode; label: string }[] = [
  { value: "single", label: "逐个填" },
  { value: "batch", label: "批量粘贴" },
];
const MODE_TEXT: Record<Mode, string> = {
  single: "按回车接着填下一个。没注册的先占位，等他用这个 QQ 号登录。",
  batch: "一行一个：QQ 号、参赛名、队伍（可以不写），用逗号隔开，从表格里复制也行。",
};
const NOBODY: RosterPerson = { qqNumber: "", label: "" };

function AddForm({ onClose }: { onClose: () => void }) {
  const { view } = useCEETournamentScope();
  const [mode, setMode] = useState<Mode>("single");
  const [person, setPerson] = useState(NOBODY);
  const [added, setAdded] = useState<readonly string[]>([]);
  const [text, setText] = useState("");
  const [grant, setGrant] = useState<CEETournamentGrant>({ staff: [], player: true, teamId: null });
  const fields = useRef<HTMLDivElement>(null);
  const form = useCEETournamentForm();
  // 退场动画还会保留表单。上一次打开时提交的名单不能再关掉新窗口。
  const present = useIsPresent();
  const session = useRef<symbol | null>(null);
  useLayoutEffect(() => {
    if (!present) return;
    session.current = Symbol("roster");
    return () => {
      session.current = null;
    };
  }, [present, view.id]);
  // 输入框要等成功后解锁了才能重新聚焦。
  useLayoutEffect(() => {
    if (added.length) fields.current?.querySelector("input")?.focus();
  }, [added]);
  const editGrant = (next: CEETournamentGrant) => {
    if (!form.busy) setGrant(next);
  };
  const single = mode === "single";
  const lines = parseRoster(text, view.teams);
  const identity = grant.player || grant.staff.length ? null : "先选是什么身份";
  const problem = (single ? personProblem(person) : batchProblem(lines)) ?? identity;
  const add = async (entries: CEETournamentRosterEntry[]) => {
    const owner = session.current;
    if (!owner) return false;
    const done = await form.submit("cee.tournament.rosterAdd", { tournamentId: view.id, entries });
    return done && session.current === owner;
  };
  const submit = async () => {
    if (!single) {
      if (!(await add(rosterEntries(lines, grant)))) return;
      useCEEStore.getState().showToast(`已加入 ${lines.length} 人`, "success");
      onClose();
      return;
    }
    const entry = { qqNumber: person.qqNumber.trim(), label: person.label.trim(), teamId: null };
    if (!(await add(rosterEntries([entry], grant)))) return;
    setAdded((names) => [entry.label, ...names]);
    setPerson(NOBODY);
  };
  return (
    <CEETournamentStepFrame
      title="加人"
      description={MODE_TEXT[mode]}
      problem={problem}
      error={form.error}
      busy={form.busy}
      submitLabel={single || problem ? "加入名单" : `加入 ${lines.length} 人`}
      onBack={null}
      onSubmit={submit}
    >
      <fieldset disabled={form.busy} className="grid min-w-0 grid-cols-1 gap-4">
        <SegmentedControl
          aria-label="怎么加"
          value={mode}
          options={MODES}
          onValueChange={(next) => {
            form.reset();
            setMode(next);
          }}
        />
        {single ? (
          <>
            <div ref={fields}>
              <PersonFields person={person} onChange={setPerson} />
            </div>
            <CEETournamentGrantFields grant={grant} onChange={editGrant} />
            <Added names={added} />
          </>
        ) : (
          <BatchFields
            text={text}
            onText={setText}
            lines={lines}
            grant={grant}
            onGrant={editGrant}
          />
        )}
      </fieldset>
    </CEETournamentStepFrame>
  );
}

/** 往名单里加人：一个一个填，或把现成的名单一次贴进来。 */
export function CEETournamentRosterAdd({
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
        <AddForm onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
