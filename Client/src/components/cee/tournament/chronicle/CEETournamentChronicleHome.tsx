import type { CEETournamentChronicle } from "@bakagame/shared";
import { ClampedText } from "@/components/ui/ClampedText";
import { chroniclePodium } from "@/lib/tournament/Podium";
import { CEETournamentFact } from "../CEETournamentFact";
import { CEETournamentPodium } from "../CEETournamentPodium";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentSection } from "../CEETournamentShell";
import { CEETournamentColumns } from "../home/CEETournamentColumns";
import { CEETournamentMore } from "../home/CEETournamentMore";
import { CEETournamentRoster } from "../home/CEETournamentRoster";
import { CEETournamentStars } from "../stars/CEETournamentStars";

/** 怎么打的；什么时候、多少人页首写着。 */
const Facts = ({ format }: Pick<CEETournamentChronicle, "format">) => (
  <dl aria-label="赛事信息" className="divide-y border-y font-ui text-sm">
    <CEETournamentFact className="py-2" term="赛制">
      {format}
    </CEETournamentFact>
  </dl>
);

/** 往届赛事的主页：先看谁赢了，再看这一届是怎么回事、有谁参加。 */
export function CEETournamentChronicleHome({ chronicle }: { chronicle: CEETournamentChronicle }) {
  const { view, entrants } = useCEETournamentScope();
  const steps = chroniclePodium(chronicle, entrants);
  const { notice } = view.info;
  return (
    <div className="space-y-10">
      {steps.length ? (
        <CEETournamentSection
          title="最终成绩"
          action={<CEETournamentMore tab="standings">完整排名</CEETournamentMore>}
        >
          <CEETournamentPodium steps={steps} />
        </CEETournamentSection>
      ) : null}
      <CEETournamentStars />
      <CEETournamentColumns before={<Facts format={chronicle.format} />}>
        {notice ? (
          <CEETournamentSection
            title="赛事介绍"
            action={<CEETournamentMore tab="bracket">看对阵图</CEETournamentMore>}
          >
            <ClampedText
              label="赛事介绍"
              clampClassName="cee-notice"
              className="text-base leading-relaxed whitespace-pre-wrap break-words"
            >
              {notice}
            </ClampedText>
          </CEETournamentSection>
        ) : null}
      </CEETournamentColumns>
      <CEETournamentRoster hint={chronicle.rosterNote} />
    </div>
  );
}
