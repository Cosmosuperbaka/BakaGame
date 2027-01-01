import { useMemo, useState, type ReactNode } from "react";
import { CalendarClock } from "lucide-react";
import { useNavigate } from "react-router";
import type { CEETournamentStaffRole } from "@bakagame/shared";
import { ClampedText } from "@/components/ui/ClampedText";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { enrollmentOf, enrollmentShown, INVITE_PARAM } from "@/lib/tournament/Enroll";
import {
  TOURNAMENT_MATCH_STATUS_TEXT,
  TOURNAMENT_REGISTRATION_TEXT,
  TOURNAMENT_VISIBILITY_TEXT,
  tournamentPath,
} from "@/lib/tournament/Labels";
import { locateMatch } from "@/lib/tournament/Locate";
import { matchup, nodeMatchup } from "@/lib/tournament/Matchup";
import { ownMatches } from "@/lib/tournament/OwnMatches";
import { boardPodium } from "@/lib/tournament/Podium";
import { spotlightMatches, upcomingMatches } from "@/lib/tournament/Spotlight";
import { looseExhibitions, stageCards } from "@/lib/tournament/StageCards";
import { finalEntrants, finalOwnIds } from "@/lib/tournament/Substitutions";
import { formatTournamentTime } from "@/lib/tournament/Time";
import { cn } from "@/lib/Utils";
import { CEETournamentApplyCard } from "./CEETournamentApplyCard";
import { CEETournamentColumns } from "./CEETournamentColumns";
import { CEETournamentDrawCards } from "../draw/CEETournamentDrawCards";
import { CEETournamentLiveCard } from "./CEETournamentLiveCard";
import { CEETournamentFact } from "../CEETournamentFact";
import { CEETournamentMatchCard } from "../CEETournamentMatchCard";
import { CEETournamentMore as More } from "./CEETournamentMore";
import { CEETournamentOwnMatch } from "./CEETournamentOwnMatch";
import { CEETournamentPracticeList } from "./CEETournamentPracticeList";
import { CEETournamentPodium } from "../CEETournamentPodium";
import { CEETournamentRoster } from "./CEETournamentRoster";
import { CEETournamentRulesSheet } from "./CEETournamentRulesSheet";
import { useCEETournamentScope, type TournamentMatchTarget } from "../CEETournamentScope";
import { CEETournamentStars } from "../stars/CEETournamentStars";
import { CEETournamentEmpty, CEETournamentSection } from "../CEETournamentShell";
import {
  CEETournamentExhibitionTag,
  CEETournamentStageChart,
} from "../bracket/CEETournamentStageChart";

/** 主页上放几场接下来的对局，宽屏正好一行。 */
const NEXT = 4;

/** 打完了先看谁赢了。 */
function Results() {
  const { view, self, entrants, own } = useCEETournamentScope();
  const displayEntrants = useMemo(() => finalEntrants(view, entrants), [view, entrants]);
  const displayOwn = useMemo(() => finalOwnIds(view, self, own), [view, self, own]);
  // 不公开的赛事，外人的赛况是空的。
  if (!view.boards.length) return null;
  return (
    <CEETournamentSection title="最终成绩" action={<More tab="standings">完整排名</More>}>
      <div className={cn("grid gap-8", view.boards.length > 1 && "lg:grid-cols-2")}>
        {view.boards.map((board) => (
          <div key={board.stageIds.join()} className="flex flex-col gap-4">
            {board.title ? (
              <h3 className="text-center text-sm font-semibold text-muted-foreground">
                {board.title}
              </h3>
            ) : null}
            <CEETournamentPodium steps={boardPodium(board, displayEntrants, displayOwn)} />
          </div>
        ))}
      </div>
    </CEETournamentSection>
  );
}

function UpcomingCard({ target }: { target: TournamentMatchTarget }) {
  const { view, entrants, own, now, openMatch } = useCEETournamentScope();
  const found = locateMatch(view, target);
  if (!found) return null;
  const { node, stage, match } = found;
  const shown =
    node && stage
      ? nodeMatchup(node, match, stage, view.stages, entrants, now)
      : match && matchup(match, entrants, now);
  if (!shown) return null;
  return (
    <li>
      <CEETournamentMatchCard
        matchup={shown}
        title={found.full}
        heading={found.name}
        own={own}
        onOpen={(event) => openMatch(target, event)}
      />
    </li>
  );
}

/**
 * 正在打的整块摆出比分，接下来的只列谁对谁、什么时候。
 * 开赛以后报名与参赛身份摆在旁边：点邀请链接进来的窄屏上先办这件事，别人先看比赛。
 */
function Matches({ before, after }: { before?: ReactNode; after?: ReactNode }) {
  const { view, self, own } = useCEETournamentScope();
  const { live, next, mine } = useMemo(() => {
    // 轮到本人的那一场已经在最上面，不再摆一遍。
    const [mine] = ownMatches(view.matches, self, own);
    const { live, next } = spotlightMatches(view.matches.filter((match) => match !== mine?.match));
    return { mine, live, next: upcomingMatches(next, view.stages) };
  }, [view.matches, view.stages, self, own]);
  const quiet = !live.length && !next.length;
  if (quiet && !before && !after) return null;
  return (
    <CEETournamentColumns before={before} after={after}>
      {quiet ? (
        <CEETournamentEmpty icon={CalendarClock}>
          现在没有{mine ? "别的" : ""}对局。
        </CEETournamentEmpty>
      ) : null}
      {live.length ? (
        <CEETournamentSection title={TOURNAMENT_MATCH_STATUS_TEXT.live}>
          <ul className="cee-lives grid gap-3">
            {live.map((match) => (
              <li key={match.id}>
                <CEETournamentLiveCard match={match} size={live.length > 1 ? "md" : "lg"} />
              </li>
            ))}
          </ul>
        </CEETournamentSection>
      ) : null}
      {next.length ? (
        <CEETournamentSection
          title="接下来的对局"
          action={next.length > NEXT ? <More tab="bracket">全部 {next.length} 场</More> : null}
        >
          <ul className="cee-matches grid gap-3">
            {next.slice(0, NEXT).map((target) => (
              <UpcomingCard key={target.matchId ?? `plan-${target.nodeId}`} target={target} />
            ))}
          </ul>
        </CEETournamentSection>
      ) : null}
    </CEETournamentColumns>
  );
}

/** 谁办的、怎么参加、谁能看、谁来执裁；什么时候办页首写着。 */
function Facts() {
  const { view, self } = useCEETournamentScope();
  const { info, staff } = view;
  const { mode, until } = info.registration;
  const crew = (role: CEETournamentStaffRole) =>
    staff.filter(({ roles }) => roles.includes(role)).map(({ label }) => label);
  const [referees, directors] = [crew("referee"), crew("director")];
  return (
    <dl aria-label="赛事信息" className="divide-y border-y font-ui text-sm">
      <CEETournamentFact className="py-2" term="主办">
        {view.owner}
      </CEETournamentFact>
      <CEETournamentFact className="py-2" term="报名">
        {TOURNAMENT_REGISTRATION_TEXT[mode]}
        {until && mode !== "closed" ? (
          <>
            ，<span className="whitespace-nowrap">{formatTournamentTime(until)} 截止</span>
          </>
        ) : null}
      </CEETournamentFact>
      {/* 已经参赛的人，要上场时另有提醒。 */}
      {enrollmentOf(view, self) === "joined" ? null : (
        <CEETournamentFact className="py-2" term="比赛">
          选手须用 BakaGame 客户端
        </CEETournamentFact>
      )}
      <CEETournamentFact className="py-2" term="观看">
        {TOURNAMENT_VISIBILITY_TEXT[info.visibility]}，网页和客户端都能看
      </CEETournamentFact>
      {referees.length ? (
        <CEETournamentFact className="py-2" term="裁判">
          {referees.join("、")}
        </CEETournamentFact>
      ) : null}
      {directors.length ? (
        <CEETournamentFact className="py-2" term="导播">
          {directors.join("、")}
        </CEETournamentFact>
      ) : null}
    </dl>
  );
}

/** 赛制图占满一整行，窄屏换成小卡；图上没挂着的表演赛另放一排。 */
function Format() {
  const { view, entrants } = useCEETournamentScope();
  const navigate = useNavigate();
  const wide = useMinWidth("sm");
  const cards = useMemo(() => stageCards(view, entrants), [view, entrants]);
  const loose = wide
    ? looseExhibitions(view.matches)
    : view.matches.filter(({ exhibition }) => exhibition);
  if (!cards.length && !loose.length) return null;
  return (
    <CEETournamentSection title="赛制" action={<More tab="bracket">看对阵图</More>}>
      {cards.length ? (
        <CEETournamentStageChart
          cards={cards}
          compact={!wide}
          onSelect={(stageId) =>
            void navigate(`${tournamentPath(view.id, "bracket")}?stage=${stageId}`, {
              replace: true,
            })
          }
        />
      ) : null}
      {loose.length ? (
        <div className="flex flex-wrap gap-2">
          {loose.map((match) => (
            <CEETournamentExhibitionTag key={match.id} match={match} className="rounded-md" />
          ))}
        </div>
      ) : null}
    </CEETournamentSection>
  );
}

/** 公告与规则，旁边是赛事信息；没有开打的还有报名。 */
function About({ enroll = null }: { enroll?: ReactNode }) {
  const { view } = useCEETournamentScope();
  const { notice } = view.info;
  return (
    <CEETournamentColumns before={enroll} after={<Facts />}>
      {notice ? (
        <CEETournamentSection title="公告">
          <ClampedText
            label="公告"
            clampClassName="cee-notice"
            className="text-base leading-relaxed whitespace-pre-wrap break-words"
          >
            {notice}
          </ClampedText>
        </CEETournamentSection>
      ) : null}
      <CEETournamentRulesSheet />
    </CEETournamentColumns>
  );
}

/**
 * 赛事主页：轮到本人的事最靠前。开赛前先看公告、规则与报名；
 * 开打后先看谁在赢、谁赢了，再往下是赛制走到哪、公告与规则和名单。
 */
export function CEETournamentHomeTab() {
  const { view, self } = useCEETournamentScope();
  const { phase } = view;
  const [params] = useTabSearchParams();
  const code = params.get(INVITE_PARAM);
  // 进来时认一次：加入后地址里的码清掉了，这一块也不挪位置。
  const [invited] = useState(code !== null);
  const enroll = enrollmentShown(enrollmentOf(view, self), code) ? (
    <CEETournamentApplyCard />
  ) : null;
  return (
    <div className="space-y-10">
      <CEETournamentOwnMatch />
      {phase === "finished" ? <Results /> : <CEETournamentDrawCards />}
      <CEETournamentStars />
      {phase === "upcoming" ? <About enroll={enroll} /> : null}
      {phase === "upcoming" ? <Matches /> : null}
      {phase === "running" ? (
        <Matches before={invited ? enroll : null} after={invited ? null : enroll} />
      ) : null}
      <CEETournamentPracticeList />
      <Format />
      {phase === "upcoming" ? null : <About enroll={phase === "finished" ? enroll : null} />}
      <CEETournamentRoster />
    </div>
  );
}
