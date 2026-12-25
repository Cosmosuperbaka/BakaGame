import { useState } from "react";
import type { CEETournamentGrant } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { SettingStepper } from "@/components/common/room/settings/NumberFields";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import type { OriginPoint } from "@/lib/motion/Origin";
import { CEETournamentCopyLinks } from "./CEETournamentCopyLinks";
import { CEETournamentGrantFields } from "./CEETournamentGrantFields";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 多数赛事一队两三人，先给几个够发一两队的。 */
const USUAL_COUNT = 8;

/** 生成好了：趁这一步把链接整批复制走。 */
function Created({ codes, onClose }: { codes: readonly string[]; onClose: () => void }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle className="tabular-nums">生成了 {codes.length} 个邀请码</DialogTitle>
        <DialogDescription>
          一人发一个，打开链接就能加入。之后在列表里也能再复制。
        </DialogDescription>
      </DialogHeader>
      <ul className="scrollbar-hidden grid cee-short-list grid-cols-2 gap-x-4 gap-y-1 overflow-y-auto rounded-md border px-3 py-2 font-mono text-sm">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          完成
        </Button>
        <CEETournamentCopyLinks codes={codes}>
          复制{codes.length > 1 ? "全部" : ""}链接
        </CEETournamentCopyLinks>
      </DialogFooter>
    </>
  );
}

function InviteForm({ onClose }: { onClose: () => void }) {
  const { view } = useCEETournamentScope();
  const [codes, setCodes] = useState<readonly string[] | null>(null);
  const form = useCEETournamentForm(() => {});
  const [count, setCount] = useState(USUAL_COUNT);
  const [grant, setGrant] = useState<CEETournamentGrant>({ staff: [], player: true, teamId: null });
  if (codes) return <Created codes={codes} onClose={onClose} />;
  const closed = view.info.registration.mode === "closed" && grant.player;
  const submit = async () => {
    const done = await form.submit("cee.tournament.inviteCreate", {
      tournamentId: view.id,
      count,
      grant,
    });
    if (done) setCodes(done.codes);
  };
  return (
    <form
      className="grid min-w-0 grid-cols-1 gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>生成邀请码</DialogTitle>
        <DialogDescription>每个码只能用一次，用它加入的人不用再审核。</DialogDescription>
      </DialogHeader>
      <SettingStepper
        label="生成几个"
        value={count}
        minimum={1}
        maximum={LIMITS.invitesPerCommand}
        onChange={setCount}
      />
      <CEETournamentGrantFields grant={grant} onChange={setGrant} />
      {closed ? (
        <FormAlert>
          现在设的是不收报名，选手请直接加进名单；要发选手邀请码，先改报名方式。
        </FormAlert>
      ) : null}
      {form.error ? <FormAlert>{form.error}</FormAlert> : null}
      <DialogFooter>
        <Button
          type="submit"
          loading={form.busy}
          disabled={closed || (!grant.player && !grant.staff.length)}
        >
          生成
        </Button>
      </DialogFooter>
    </form>
  );
}

/** 一次生成若干个邀请码，再把链接复制走。 */
export function CEETournamentInviteDialog({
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
      <DialogContent>
        <InviteForm onClose={onClose} />
      </DialogContent>
    </Dialog>
  );
}
