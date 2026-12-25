import { useState } from "react";
import type { CEETournamentMatchEntry } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { MINUTE_MS } from "@/lib/tournament/Schedule";
import { formatTournamentTime } from "@/lib/tournament/Time";
import { useCEEStore } from "@/stores/UseCEEStore";
import { serverNow } from "@/stores/UseServerClock";
import { useCEETournamentScope } from "../CEETournamentScope";
import { CEETournamentStepFrame } from "../CEETournamentStepFrame";
import { CEETournamentTimeField } from "../CEETournamentTimeField";

const LONGER = [
  { minutes: 30, label: "加 30 分钟" },
  { minutes: 60, label: "加 1 小时" },
  { minutes: 24 * 60, label: "加 1 天" },
];

/** 往后推迟结束时间；已经过了时间的，从现在起算。 */
export function CEETournamentExtendStep({
  match,
  title,
  onBack,
  onDone,
}: {
  match: CEETournamentMatchEntry;
  title: string;
  onBack: () => void;
  onDone: () => void;
}) {
  const { view } = useCEETournamentScope();
  const form = useCEETournamentForm(onDone);
  const [now] = useState(serverNow);
  const from = Math.max(match.endAt, Math.ceil(now / MINUTE_MS) * MINUTE_MS);
  const [endAt, setEndAt] = useState(from + 60 * MINUTE_MS);
  const submit = async () => {
    const done = await form.submit("cee.tournament.matchExtend", {
      tournamentId: view.id,
      matchId: match.id,
      endAt,
    });
    if (done)
      useCEEStore
        .getState()
        .showToast(`延长到 ${formatTournamentTime(endAt, serverNow())}`, "success");
  };
  return (
    <CEETournamentStepFrame
      title="延长时间"
      description={`${title}，原来最晚打到 ${formatTournamentTime(match.endAt, now)}。`}
      problem={endAt > match.endAt && endAt > now ? null : "要晚于原来的时间和现在"}
      error={form.error}
      busy={form.busy}
      submitLabel="延长"
      onBack={onBack}
      onSubmit={submit}
    >
      <CEETournamentTimeField label="最晚打完" value={endAt} onChange={setEndAt} />
      <div className="flex flex-wrap gap-2">
        {LONGER.map(({ minutes, label }) => (
          <Button
            key={minutes}
            variant="outline"
            size="sm"
            onClick={() => setEndAt(from + minutes * MINUTE_MS)}
          >
            {label}
          </Button>
        ))}
      </div>
    </CEETournamentStepFrame>
  );
}
