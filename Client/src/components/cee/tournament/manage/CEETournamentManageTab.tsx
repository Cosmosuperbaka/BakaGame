import { useMemo } from "react";
import { useNavigate, useParams } from "react-router";
import { Tabs, TabsKeepAlive, TabsList, TabsTrigger } from "@/components/ui/Tabs";
import { useAddressMemory } from "@/hooks/UseAddressMemory";
import { useCEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import { useLastValue } from "@/hooks/UseLastValue";
import { useActiveTabIntoView, useScrollFade } from "@/hooks/UseScrollFade";
import { useTabShown } from "@/hooks/UseTabShown";
import {
  TOURNAMENT_MANAGE_PARTS,
  TOURNAMENT_MANAGE_TEXT,
  tournamentManagePath,
  type TournamentManagePart,
} from "@/lib/tournament/Labels";
import { teamDrafts } from "@/lib/tournament/Roster";
import { draftOf } from "@/lib/tournament/StageDraft";
import { CEETournamentChecklist } from "./CEETournamentChecklist";
import { CEETournamentInfoPanel } from "./CEETournamentInfoPanel";
import { CEETournamentMatchesPanel } from "./CEETournamentMatchesPanel";
import { CEETournamentPeoplePanel } from "../people/CEETournamentPeoplePanel";
import { CEETournamentPredictionPanel } from "../predictions/CEETournamentPredictionPanel";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentRulesPanel } from "./CEETournamentRulesPanel";
import { CEETournamentStageEditor } from "../stages/CEETournamentStageEditor";
import { CEETournamentStarsPanel } from "../stars/CEETournamentStarsPanel";
import {
  ceeTournamentDraftKey,
  useCEETournamentDraftStore,
} from "@/stores/UseCEETournamentDraftStore";

/** 往届赛事是抄来的记录，只有赛事信息能改。 */
function ChronicleInfo() {
  const { view } = useCEETournamentScope();
  return (
    <CEETournamentInfoPanel
      draft={useCEETournamentDraft(view.id, "info", view.info, view.revision)}
    />
  );
}

/** 赛制、规则、人员、对局、预测、奖项与赛事信息各一块。切走或离开赛事页再回来，没保存的草稿都还在。 */
function Parts() {
  const { view } = useCEETournamentScope();
  const navigate = useNavigate();
  const { part = "format" } = useParams();
  const shown = useTabShown();
  // 去了赛事页别的页签，地址里就没有这一段了：收着的这一页停在离开时的那一块。
  const asked = useLastValue(shown ? part : null);
  const active = TOURNAMENT_MANAGE_PARTS.find((entry) => entry === asked) ?? "format";
  const lastAddress = useAddressMemory(shown ? active : null);
  const saved = useMemo(() => draftOf(view.stages), [view.stages]);
  const stages = useCEETournamentDraft(view.id, "format", saved, view.revision);
  const rules = useCEETournamentDraft(view.id, "rules", view.rules, view.revision);
  const info = useCEETournamentDraft(view.id, "info", view.info, view.revision);
  const savedTeams = useMemo(() => teamDrafts(view.teams), [view.teams]);
  const teams = useCEETournamentDraft(view.id, "people", savedTeams, view.revision);
  // 进得了管理页的人一定看得到怎么评。
  const stars = useCEETournamentDraft(view.id, "stars", view.starRules!, view.revision);
  // 赛事通行证的数据只在开着那一块时才有，草稿归它自己管，这里只看有没有没保存的。
  const pickem = useCEETournamentDraftStore(
    ({ drafts }) => drafts[ceeTournamentDraftKey(view.id, "pickem")]?.dirty ?? false
  );
  const [scroller, scrollerRef] = useScrollFade<HTMLDivElement>("x");
  useActiveTabIntoView(scroller, active);
  const unsaved: Partial<Record<TournamentManagePart, boolean>> = {
    format: stages.dirty,
    rules: rules.dirty,
    people: teams.dirty,
    predictions: pickem,
    stars: stars.dirty,
    info: info.dirty,
  };
  return (
    <Tabs
      value={active}
      onValueChange={(next) =>
        void navigate(
          lastAddress(next) ?? tournamentManagePath(view.id, next as TournamentManagePart),
          { replace: true }
        )
      }
      className="cee-manage"
    >
      <CEETournamentChecklist />
      <div ref={scrollerRef} className="scrollbar-hidden scroll-fade-x">
        <TabsList indicator="tint" aria-label="管理赛事">
          {TOURNAMENT_MANAGE_PARTS.map((entry) => (
            <TabsTrigger key={entry} value={entry} className="cee-manage-tab gap-1.5 px-3 py-1.5">
              {TOURNAMENT_MANAGE_TEXT[entry]}
              {unsaved[entry] ? (
                <span className="size-1.5 rounded-full bg-primary">
                  <span className="sr-only">有修改还没保存</span>
                </span>
              ) : null}
            </TabsTrigger>
          ))}
        </TabsList>
      </div>
      <TabsKeepAlive value="format">
        <CEETournamentStageEditor draft={stages} />
      </TabsKeepAlive>
      <TabsKeepAlive value="rules">
        <CEETournamentRulesPanel draft={rules} stages={stages.value} />
      </TabsKeepAlive>
      <TabsKeepAlive value="people">
        <CEETournamentPeoplePanel teams={teams} />
      </TabsKeepAlive>
      <TabsKeepAlive value="matches">
        <CEETournamentMatchesPanel />
      </TabsKeepAlive>
      <TabsKeepAlive value="predictions">
        <CEETournamentPredictionPanel />
      </TabsKeepAlive>
      <TabsKeepAlive value="stars">
        <CEETournamentStarsPanel draft={stars} />
      </TabsKeepAlive>
      <TabsKeepAlive value="info">
        <CEETournamentInfoPanel draft={info} />
      </TabsKeepAlive>
    </Tabs>
  );
}

export default function CEETournamentManageTab() {
  const { view } = useCEETournamentScope();
  return view.chronicle ? <ChronicleInfo /> : <Parts />;
}
