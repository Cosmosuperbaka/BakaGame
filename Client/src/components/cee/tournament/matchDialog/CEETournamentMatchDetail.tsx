import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { FormAlert } from "@/components/account/FormAlert";
import { Button } from "@/components/ui/Button";
import {
  DialogBody,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { matchActions, PLAN_NOTICE, type MatchAction } from "@/lib/tournament/Arrange";
import {
  heatNote,
  TOURNAMENT_MATCH_STATUS_TEXT,
  tournamentMatchPath,
  tournamentWatchPath,
} from "@/lib/tournament/Labels";
import { begunAfter, locateMatch } from "@/lib/tournament/Locate";
import {
  awardText,
  matchDetailLines,
  matchup,
  nodeMatchup,
  type Matchup,
} from "@/lib/tournament/Matchup";
import {
  applyRules,
  matchRules,
  matchRuleVariants,
  ruleVariants,
  splitWinRule,
  stageContest,
  winText,
} from "@/lib/tournament/Rules";
import { formatSubstitutionPair } from "@/lib/tournament/Substitutions";
import { tournamentTimeZone } from "@/lib/tournament/Time";
import { cn } from "@/lib/Utils";
import { CEETournamentFact as Fact } from "../CEETournamentFact";
import { CEETournamentDialogTitle } from "../CEETournamentDialogTitle";
import { CEETournamentLiveDot } from "../CEETournamentMatchCard";
import { CEETournamentReplayButton } from "../replay/CEETournamentReplayButton";
import { CEETournamentRuleVariant } from "../CEETournamentRuleMarks";
import { useCEETournamentScope, type TournamentMatchTarget } from "../CEETournamentScope";
import { CEETournamentSpan } from "../CEETournamentSpan";
import { CEETournamentFinishedStats } from "./CEETournamentFinishedStats";
import { CEETournamentMatchScore } from "./CEETournamentMatchScore";

function useMatchDetail(target: TournamentMatchTarget) {
  const { view, entrants, now } = useCEETournamentScope();
  const found = locateMatch(view, target);
  if (!found) return null;
  const { match, stage, node } = found;
  const shown =
    stage && node
      ? nodeMatchup(node, match, stage, view.stages, entrants, now)
      : match && matchup(match, entrants, now);
  if (!shown) return null;
  const plan = match ? undefined : node?.plan;
  const draft = plan?.draft;
  const base = matchRules(view.rules, stage?.rules, match);
  const variants = match
    ? matchRuleVariants(match, view.rules, view.stages)
    : draft && stage
      ? {
          bestOf: draft.bestOf ? `BO${draft.bestOf}` : null,
          variants: ruleVariants(base, draft.rules, stageContest(stage)),
        }
      : null;
  return {
    ...found,
    plan,
    matchup: shown,
    rules: draft ? applyRules(base, draft.rules) : base,
    variants,
  };
}

/** 几局几胜、怎么算赢，与这一场单独改过的规则；没改过的不写。 */
function RuleFacts({ match, node, plan, matchup: { bestOf }, rules, variants }: Detail) {
  const { win } = rules.scoring;
  const special = variants && splitWinRule(variants, win);
  const heat = node
    ? heatNote({ ...node, bestOf: plan?.draft?.bestOf ?? match?.bestOf ?? node.bestOf })
    : `BO${bestOf}`;
  return (
    <>
      <Fact term="胜负">
        {[heat, winText(win)].filter(Boolean).join("，")}
        {match?.begun ? (
          <span className="whitespace-nowrap text-muted-foreground">（开赛时规则）</span>
        ) : special?.winning ? (
          <span className="whitespace-nowrap text-muted-foreground">（另有规定）</span>
        ) : null}
      </Fact>
      {special?.rest.length ? (
        <Fact term={match?.begun ? "与现行规则的差异" : "另有规定"}>
          <ul className="space-y-1">
            {special.rest.map((variant) => (
              <CEETournamentRuleVariant key={variant.section} variant={variant} />
            ))}
          </ul>
        </Fact>
      ) : null}
    </>
  );
}

/** 时间另有一行，这里只说打到哪了。 */
const statusOf = ({ status, caption }: Matchup, match: CEETournamentMatchEntry | undefined) =>
  match && status !== "live" ? TOURNAMENT_MATCH_STATUS_TEXT[match.status] : caption;

type Detail = NonNullable<ReturnType<typeof useMatchDetail>>;

function Headline({ title, place, match, matchup: shown }: Detail) {
  return (
    <DialogHeader>
      <CEETournamentDialogTitle title={title} />
      <DialogDescription className="flex flex-wrap items-center gap-x-2 tabular-nums">
        <span>{place}</span>
        <span
          className={cn(
            "flex items-center gap-1.5",
            shown.status === "live" && "text-primary",
            shown.status === "expired" && "text-warning"
          )}
        >
          {shown.status === "live" ? <CEETournamentLiveDot /> : null}
          {statusOf(shown, match)}
        </span>
      </DialogDescription>
    </DialogHeader>
  );
}

const ACTION_TEXT: Record<MatchAction, string> = {
  arrange: "修改安排",
  substitute: "替补",
  crew: "裁判与导播",
  extend: "延长时间",
  award: "裁定赛果",
  remove: "删除",
};
type MatchActionHandler = (
  action: MatchAction,
  event: { currentTarget: EventTarget | null }
) => void;

/** 能管理的人在详情里能做的事，次于进场与观战；等着裁定的一场，裁定就是最要紧的那一件。 */
function ManageActions({
  match,
  busy,
  error,
  onAction,
}: {
  match: CEETournamentMatchEntry | undefined;
  busy: boolean;
  error: string | null;
  onAction: MatchActionHandler;
}) {
  const { view, self, openMatch } = useCEETournamentScope();
  const admin = self?.admin ?? false;
  const next = match?.result && match.nodeId ? begunAfter(view, match.nodeId) : null;
  const actions: MatchAction[] = match ? matchActions(match, admin) : ["arrange", "crew", "remove"];
  if (next && !admin)
    return (
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t pt-4">
        <p className="min-w-0 flex-1 basis-56 text-sm text-muted-foreground">
          「{next.title}」已经按这个赛果开打，这一场不能再改判。
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={(event) => openMatch({ nodeId: null, matchId: next.matchId }, event)}
        >
          打开那一场
        </Button>
      </div>
    );
  return (
    <div role="group" aria-label="管理这一场" className="flex flex-wrap gap-2 border-t pt-4">
      {actions.map((action) => (
        <Button
          key={action}
          size="sm"
          loading={busy && action === "remove"}
          variant={
            action === "remove"
              ? "ghost"
              : action === "award" && match?.status === "expired"
                ? "default"
                : "outline"
          }
          className={action === "remove" ? "text-destructive hover:text-destructive" : undefined}
          onClick={(event) => onAction(action, event)}
        >
          {!match && action === "remove"
            ? "撤销预排"
            : action === "award" && match?.result
              ? "改判"
              : ACTION_TEXT[action]}
        </Button>
      ))}
      {error ? <FormAlert className="w-full text-sm">{error}</FormAlert> : null}
    </div>
  );
}

/** 谁执裁、谁导播，只给能管理的人看。 */
function CrewFacts({ crew }: { crew: NonNullable<CEETournamentMatchEntry["crew"]> }) {
  const { view } = useCEETournamentScope();
  const names = (ids: string[] | null) =>
    ids?.map((id) => view.staff.find((person) => person.id === id)?.label ?? "已离开").join("、") ??
    "名单上的都可以";
  return (
    <>
      <Fact term="裁判">{names(crew.refereeIds)}</Fact>
      <Fact term="导播">
        {names(crew.directorIds)}
        {crew.pauseWithoutDirector ? "，不在场就暂停" : ""}
      </Fact>
    </>
  );
}

function OfficialDoors({
  match,
  enter,
  onGo,
}: {
  match: CEETournamentMatchEntry;
  enter: boolean;
  onGo: (path: string) => void;
}) {
  const { view } = useCEETournamentScope();
  const live = match.status === "live";
  const played = match.result !== null && match.begun;
  return (
    <>
      {live ? (
        <Button
          variant={enter ? "outline" : "default"}
          onClick={() => onGo(tournamentWatchPath(view.id, match.id))}
        >
          观战
        </Button>
      ) : null}
      {enter ? (
        <Button
          variant={match.result ? "outline" : "default"}
          onClick={() => onGo(tournamentMatchPath(view.id, match.id))}
        >
          {match.result ? "打开对局页" : "进场"}
        </Button>
      ) : null}
      {played ? <CEETournamentReplayButton tournamentId={view.id} matchId={match.id} /> : null}
    </>
  );
}

/** 能去哪里：正在打的可以观战，轮到自己的可以进场；打完的以看回放为主，对局页退到其次。 */
function Doors({
  match,
  onClose,
}: {
  match: CEETournamentMatchEntry | undefined;
  onClose: () => void;
}) {
  const { self } = useCEETournamentScope();
  const navigate = usePageNavigate();
  const enter = Boolean(match && self?.enter.includes(match.id));
  const official = Boolean(
    match && (enter || match.status === "live" || (match.result !== null && match.begun))
  );
  if (!match || !official) return null;
  const go = (path: string) => {
    onClose();
    void navigate(path);
  };
  return (
    <DialogFooter>
      <OfficialDoors match={match} enter={enter} onGo={go} />
    </DialogFooter>
  );
}

/** 谁对谁、各局比分、什么时候打、这一场单独改过的规则、打完的各人数据，以及能去哪里、能做什么。 */
export function CEETournamentMatchDetail({
  target,
  onClose,
  busy = false,
  error = null,
  onAction,
}: {
  target: TournamentMatchTarget;
  onClose: () => void;
  /** 正在删这一场。 */
  busy?: boolean;
  /** 上一次没删成的原因。 */
  error?: string | null;
  /** 能管理的人才有。 */
  onAction: MatchActionHandler | null;
}) {
  const { entrants } = useCEETournamentScope();
  const detail = useMatchDetail(target);
  if (!detail) return <DialogTitle>这场对局已经被删除</DialogTitle>;
  const { match, plan, matchup: shown } = detail;
  const scheduled = match ?? plan;
  const lines = matchDetailLines(match, shown, entrants);
  const zone = scheduled ? tournamentTimeZone(scheduled.startAt) : null;
  const subs = match?.substitutions ?? [];
  return (
    <>
      <Headline {...detail} />
      <DialogBody>
        <CEETournamentMatchScore matchup={shown} lines={lines} games={match?.result?.games ?? []} />
        <dl className="space-y-2 border-t pt-4 font-ui text-sm">
          {scheduled && zone ? (
            <Fact term={plan ? "预排时间" : "时间"}>
              <CEETournamentSpan startAt={scheduled.startAt} endAt={scheduled.endAt} />
              <span className="ml-1.5 text-xs text-muted-foreground">{zone.offset}</span>
            </Fact>
          ) : null}
          {subs.length ? (
            <Fact term="替补">
              {subs.map(formatSubstitutionPair).join("、")}
              {onAction && match?.begun ? (
                <span className="ml-1.5 text-xs text-muted-foreground">（开题后已锁定）</span>
              ) : null}
            </Fact>
          ) : null}
          <RuleFacts {...detail} />
          {match?.result?.reason === "awarded" ? (
            <Fact term="裁定">{awardText(shown, match.result.note)}</Fact>
          ) : null}
          {onAction && scheduled?.crew && !match?.result ? (
            <CrewFacts crew={scheduled.crew} />
          ) : null}
        </dl>
        {plan ? <p className="text-sm text-muted-foreground">{PLAN_NOTICE}</p> : null}
        {match?.result && match.begun ? <CEETournamentFinishedStats match={match} /> : null}
        {(match || plan?.draft) && onAction ? (
          <ManageActions match={match} busy={busy} error={error} onAction={onAction} />
        ) : null}
      </DialogBody>
      <Doors match={match} onClose={onClose} />
    </>
  );
}
