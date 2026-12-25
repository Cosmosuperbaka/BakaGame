import { Button } from "@/components/ui/Button";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentForceDialog } from "../CEETournamentForceDialog";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 站点管理员作废一轮抽签或排好的对阵：先问服务端会带掉哪些，点头了才真的作废。 */
export function CEETournamentVoidButton({
  stageId,
  round,
  title,
}: {
  stageId: string;
  round: string;
  /** 作废的是什么：第 1 轮抽签、第 2 轮对阵。 */
  title: string;
}) {
  const { view } = useCEETournamentScope();
  const { submit, loss, error, busy, reset } = useCEETournamentForm();
  const { origin, capture } = useOriginTracker();
  const send = async (force?: true) => {
    const done = await submit("cee.tournament.drawVoid", {
      tournamentId: view.id,
      stageId,
      round,
      force,
    });
    if (done) useCEEStore.getState().showToast(`${title}已作废`, "success");
  };
  return (
    <>
      <Button
        variant="ghost"
        size="sm"
        className="text-destructive hover:text-destructive"
        loading={busy}
        onClick={(event) => {
          capture(event);
          void send();
        }}
      >
        作废重来
      </Button>
      {error ? (
        <span role="alert" className="w-full text-right text-sm text-destructive">
          {error}
        </span>
      ) : null}
      <CEETournamentForceDialog
        loss={loss}
        origin={origin}
        title={`作废${title}？`}
        description="这一轮已经公布的结果会收回，要重新来过。"
        confirmLabel="作废"
        busy={busy}
        onCancel={reset}
        onConfirm={() => void send(true)}
      />
    </>
  );
}
