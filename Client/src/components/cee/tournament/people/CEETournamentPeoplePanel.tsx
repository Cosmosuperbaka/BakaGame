import { useState } from "react";
import { Ticket, UserPlus } from "lucide-react";
import { Link } from "react-router";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import type { CEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { originOfEvent } from "@/hooks/UseOriginTracker";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import type { OriginPoint } from "@/lib/motion/Origin";
import { TOURNAMENT_REGISTRATION_TEXT, tournamentManagePath } from "@/lib/tournament/Labels";
import type { TeamDraft } from "@/lib/tournament/Roster";
import { formatTournamentTime } from "@/lib/tournament/Time";
import { CEETournamentInviteDialog } from "./CEETournamentInviteDialog";
import { CEETournamentInviteList } from "./CEETournamentInviteList";
import { CEETournamentRosterImport } from "./CEETournamentRosterImport";
import { CEETournamentRosterPanel } from "./CEETournamentRosterPanel";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentTeamEditor } from "./CEETournamentTeamEditor";

const VIEWS = ["roster", "teams", "invites"] as const;
type View = (typeof VIEWS)[number];
const VIEW_TEXT: Record<View, string> = { roster: "名单", teams: "队伍", invites: "邀请码" };

type Trigger = { currentTarget: EventTarget | null };
/** 一个弹窗：开没开、从哪个按钮里出来。 */
function useDialog() {
  const [state, setState] = useState<{ open: boolean; origin: OriginPoint | null }>({
    open: false,
    origin: null,
  });
  return {
    props: { ...state, onClose: () => setState((current) => ({ ...current, open: false })) },
    show: (event: Trigger) => setState({ open: true, origin: originOfEvent(event) }),
  };
}

/** 现在怎么收报名；要改去信息页。 */
function RegistrationNote() {
  const { view } = useCEETournamentScope();
  const { mode, approval, until } = view.info.registration;
  const facts = [
    TOURNAMENT_REGISTRATION_TEXT[mode],
    ...(mode === "open" && approval ? ["要审核"] : []),
    ...(mode !== "closed" && until !== null ? [`${formatTournamentTime(until)} 截止`] : []),
  ];
  return (
    <div className="flex min-w-0 items-center justify-between gap-3 max-sm:w-full">
      {/* 日期不从中间断开：放不下时整段换到下一行。 */}
      <p className="flex min-w-0 flex-wrap text-sm text-muted-foreground tabular-nums">
        {facts.map((fact, index) => (
          <span key={fact} className="whitespace-nowrap">
            {fact}
            {index < facts.length - 1 ? "，" : ""}
          </span>
        ))}
      </p>
      <Button asChild variant="outline" size="xs" className="shrink-0">
        <Link to={tournamentManagePath(view.id, "info")} aria-label="更改报名方式">
          更改
        </Link>
      </Button>
    </div>
  );
}

/** 人员：谁在名单上、有哪些队伍、发了哪些邀请码。 */
export function CEETournamentPeoplePanel({ teams }: { teams: CEETournamentDraft<TeamDraft[]> }) {
  const { view } = useCEETournamentScope();
  const [params, setParams] = useTabSearchParams();
  const active = VIEWS.find((entry) => entry === params.get("view")) ?? "roster";
  const adding = useDialog();
  const inviting = useDialog();
  const count: Record<View, number> = {
    roster: view.members.length,
    teams: view.teams.length,
    invites: view.invites.filter(({ memberId }) => memberId === null).length,
  };
  return (
    <div className="space-y-4 pt-4">
      <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-3">
        <SegmentedControl
          aria-label="人员"
          value={active}
          options={VIEWS.map((value) => ({
            value,
            label: (
              <>
                {VIEW_TEXT[value]}
                {count[value] ? (
                  <span className="ml-1.5 text-muted-foreground tabular-nums">{count[value]}</span>
                ) : null}
              </>
            ),
          }))}
          onValueChange={(next) =>
            setParams(next === "roster" ? {} : { view: next }, { replace: true })
          }
        />
        <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <RegistrationNote />
          {active === "roster" ? (
            <Button className="shrink-0" onClick={adding.show}>
              <UserPlus aria-hidden="true" />
              加人
            </Button>
          ) : null}
          {active === "invites" ? (
            <Button className="shrink-0" onClick={inviting.show}>
              <Ticket aria-hidden="true" />
              生成邀请码
            </Button>
          ) : null}
        </div>
      </div>
      {active === "roster" ? <CEETournamentRosterPanel onAdd={adding.show} /> : null}
      {active === "teams" ? <CEETournamentTeamEditor draft={teams} /> : null}
      {active === "invites" ? <CEETournamentInviteList onAdd={inviting.show} /> : null}
      <CEETournamentRosterImport {...adding.props} />
      <CEETournamentInviteDialog {...inviting.props} />
    </div>
  );
}
