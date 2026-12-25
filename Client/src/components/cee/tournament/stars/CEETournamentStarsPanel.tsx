import { useMemo, useState } from "react";
import { TriangleAlert, UserRound } from "lucide-react";
import type {
  CEETournamentStarRules,
  CEETournamentStarTitle,
  CEETournamentStatsView,
} from "@bakagame/shared";
import {
  CEE_TOURNAMENT_EVP_PICKED as EVP_PICKED,
  CEE_TOURNAMENT_RATING_GOOD as GOOD,
  CEE_TOURNAMENT_STAR_LIMITS as LIMITS,
  pickCEETournamentStars,
  totalCEETournamentStats,
  unpackCEETournamentLines,
} from "@bakagame/shared/values";
import { ToggleChip } from "@/components/ui/ToggleChip";
import type { CEETournamentDraft } from "@/hooks/UseCEETournamentDraft";
import {
  giveStars,
  STAR_TITLES,
  starCandidates,
  toggleStar,
  type StarCandidate,
} from "@/lib/tournament/Stars";
import { metricValue } from "@/lib/tournament/Stats";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentChoiceCards } from "../manage/CEETournamentChoiceCards";
import { CEETournamentDraftBar } from "../manage/CEETournamentDraftBar";
import { CEETournamentFieldSection } from "../manage/CEETournamentFieldSection";
import { CEETournamentPanel } from "../CEETournamentPanel";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSearchInput } from "../CEETournamentSearchInput";
import { CEETournamentEmpty } from "../CEETournamentShell";
import { CEETournamentMetricValue } from "../stats/CEETournamentMetricValue";
import { CEETournamentMedal } from "./CEETournamentMedal";

type Way = CEETournamentStarRules[CEETournamentStarTitle]["by"];
const ways = (data: string, host: string, title: CEETournamentStarTitle) =>
  [
    { value: "data", title: "系统评选", note: data },
    { value: "host", title: "手动颁发", note: host },
    { value: "none", title: "不设", note: `这个赛事不评 ${title}` },
  ] as const satisfies readonly { value: Way; title: string; note: string }[];
const FIELDS = {
  MVP: {
    hint: "这个赛事最有价值的选手，只有一位。",
    ways: ways("冠亚军里 Rating 最高的选手", "自己挑一位", "MVP"),
  },
  EVP: {
    hint: "MVP 以外打得出色的选手。得了 MVP 的人不会再列进来。",
    ways: ways(
      `名次在前一半、Rating 到了 ${metricValue("rating", GOOD)} 的选手，最多 ${EVP_PICKED} 位`,
      `自己挑，最多 ${LIMITS.EVP} 位`,
      "EVP"
    ),
  },
};
const BY_DATA: CEETournamentStarRules = { MVP: { by: "data" }, EVP: { by: "data" } };
/** 选手多到一眼找不着时，才给按名字找的框。 */
const SEARCHABLE = 16;

const Rated = ({ person: { name, rating } }: { person: StarCandidate }) => (
  <>
    {name}
    {rating === null ? null : (
      <span className="ml-1.5 font-ui font-semibold tabular-nums">
        <CEETournamentMetricValue metric="rating" value={rating} />
      </span>
    )}
  </>
);

/** 系统照现在的数据会评出谁。 */
function Preview({
  title,
  people,
  undecided,
}: {
  title: CEETournamentStarTitle;
  people: readonly StarCandidate[];
  /** 赛事结束了，名次却没全部决出。 */
  undecided: boolean;
}) {
  if (undecided)
    return (
      <p role="status" className="flex items-start gap-1.5 text-sm text-warning">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        赛事结束了，名次却没有全部决出，系统评不出来。要颁的话改成手动颁发。
      </p>
    );
  return (
    <div className="space-y-2 text-sm">
      <p className="text-muted-foreground">
        {people.length ? "照现在的数据是：" : `照现在的数据，还没有人够得上 ${title}。`}
      </p>
      {people.length ? (
        <ul className="flex flex-wrap gap-x-5 gap-y-2">
          {people.map((person) => (
            <li key={person.id} className="font-serif text-base font-semibold">
              <Rated person={person} />
              {person.team ? (
                <span className="ml-1.5 text-sm font-normal text-muted-foreground">
                  {person.team}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const pickedText = (title: CEETournamentStarTitle, count: number) => {
  if (!count) return "还没挑人，先这样保存也行，到时候不会自动评。";
  if (title === "MVP") return "再点别人就换成那一位。";
  return count < LIMITS.EVP
    ? `挑了 ${count} 位，最多 ${LIMITS.EVP} 位。`
    : `挑满 ${count} 位了，先点掉一位才能再加。`;
};

/** 手动颁发：从选手里挑，打过的按 Rating 从高到低排。 */
function Picker({
  title,
  chosen,
  candidates,
  searchable,
  onToggle,
}: {
  title: CEETournamentStarTitle;
  chosen: readonly string[];
  candidates: readonly StarCandidate[];
  searchable: boolean;
  onToggle: (memberId: string) => void;
}) {
  const [query, setQuery] = useState("");
  const wanted = query.trim().toLowerCase();
  const shown = candidates.filter(
    ({ id, name, team }) =>
      chosen.includes(id) || `${name} ${team ?? ""}`.toLowerCase().includes(wanted)
  );
  return (
    <div className="space-y-3">
      {searchable ? (
        <div className="flex max-w-xs">
          <CEETournamentSearchInput label="按名字或队伍找选手" value={query} onChange={setQuery} />
        </div>
      ) : null}
      <div role="group" aria-label={`把 ${title} 颁给谁`} className="flex flex-wrap gap-1.5">
        {shown.map((person) => (
          <ToggleChip
            key={person.id}
            pressed={chosen.includes(person.id)}
            onPressedChange={() => onToggle(person.id)}
          >
            <Rated person={person} />
          </ToggleChip>
        ))}
      </div>
      <p className="text-xs text-muted-foreground">{pickedText(title, chosen.length)}</p>
    </div>
  );
}

function Fields({
  draft,
  stats,
}: {
  draft: CEETournamentDraft<CEETournamentStarRules>;
  stats: CEETournamentStatsView;
}) {
  const { view } = useCEETournamentScope();
  const { value, change, form, revision } = draft;
  const matches = useMemo(
    () => stats.matches.map(({ lines }) => ({ lines: unpackCEETournamentLines(lines) })),
    [stats]
  );
  const candidates = useMemo(
    () => starCandidates(view, totalCEETournamentStats(matches)),
    [view, matches]
  );
  // 两个奖项按数据各会评出谁。EVP 要让开得了 MVP 的，所以随 MVP 现在怎么定走。
  const rated = useMemo(() => {
    const pick = (rules: CEETournamentStarRules, title: CEETournamentStarTitle) =>
      pickCEETournamentStars(rules, matches, view.boards)
        .filter((star) => star.title === title)
        .map(({ memberId }) => memberId);
    return { MVP: pick(BY_DATA, "MVP"), EVP: pick({ ...BY_DATA, MVP: value.MVP }, "EVP") };
  }, [value.MVP, matches, view.boards]);
  const best = value.MVP.by === "host" ? value.MVP.memberIds : [];
  const finished = view.phase === "finished";
  const setWay = (title: CEETournamentStarTitle, by: Way) => {
    if (by === value[title].by) return;
    // 改成手动时先填上系统评的，多半只要换掉一两个。
    change(by === "host" ? giveStars(value, title, rated[title]) : { ...value, [title]: { by } });
  };
  const save = async () => {
    const done = await form.submit("cee.tournament.stars", {
      tournamentId: view.id,
      revision,
      stars: value,
    });
    if (done) useCEEStore.getState().showToast("奖项已保存", "success");
  };
  return (
    <div>
      <CEETournamentDraftBar draft={draft} subject="奖项" onSave={() => void save()}>
        <p className="cee-toolbar-note px-2 text-sm text-muted-foreground">
          {finished ? "保存后，赛事主页上马上就换。" : "赛事打完后公布在赛事主页。"}
        </p>
      </CEETournamentDraftBar>
      <div className="divide-y">
        {STAR_TITLES.map((title) => {
          const rule = value[title];
          const picked = rated[title];
          return (
            <CEETournamentFieldSection key={title} title={title} hint={FIELDS[title].hint}>
              <div className="flex items-start gap-5">
                <CEETournamentMedal title={title} className="h-24 w-auto max-sm:hidden" />
                <div className="min-w-0 flex-1 space-y-4">
                  <CEETournamentChoiceCards
                    label={`${title} 怎么评`}
                    value={rule.by}
                    options={FIELDS[title].ways}
                    onChange={(by) => setWay(title, by)}
                  />
                  {rule.by === "data" ? (
                    <Preview
                      title={title}
                      people={candidates.filter(({ id }) => picked.includes(id))}
                      undecided={
                        finished &&
                        picked.length > 0 &&
                        !view.stars.some((star) => star.by === "data") &&
                        view.starRules?.[title].by === "data"
                      }
                    />
                  ) : null}
                  {rule.by === "host" ? (
                    <Picker
                      title={title}
                      chosen={rule.memberIds}
                      searchable={candidates.length > SEARCHABLE}
                      candidates={
                        title === "EVP"
                          ? candidates.filter(({ id }) => !best.includes(id))
                          : candidates
                      }
                      onToggle={(memberId) => change(toggleStar(value, title, memberId))}
                    />
                  ) : null}
                </div>
              </div>
            </CEETournamentFieldSection>
          );
        })}
      </div>
    </div>
  );
}

/** 奖项：MVP 与 EVP 各由系统按数据评、自己颁，还是不设。 */
export function CEETournamentStarsPanel({
  draft,
}: {
  draft: CEETournamentDraft<CEETournamentStarRules>;
}) {
  const { view } = useCEETournamentScope();
  if (!view.players.length)
    return (
      <CEETournamentEmpty icon={UserRound}>名单里还没有选手，有了选手才能颁奖。</CEETournamentEmpty>
    );
  return (
    <CEETournamentPanel panel="stats">
      {(stats) => <Fields draft={draft} stats={stats} />}
    </CEETournamentPanel>
  );
}
