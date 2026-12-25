import { useState } from "react";
import type { CEETournamentMemberView } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS, QQ_NUMBER_PATTERN } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { useCEETournamentConfirm, useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import type { OriginPoint } from "@/lib/motion/Origin";
import { isOwnAdminRow, lockedAdminText, memberChange } from "@/lib/tournament/Roster";
import { useCEEStore } from "@/stores/UseCEEStore";
import { CEETournamentGrantFields } from "./CEETournamentGrantFields";
import { useCEETournamentScope } from "../CEETournamentScope";

const accountText = ({ awaiting, seated }: CEETournamentMemberView) => {
  if (awaiting) return `现在填的是 ${awaiting}，等他登录。填错了在这里改。`;
  return seated ? "已经上过场，不能换成别人的账号。" : "换了账号才需要填，不改就空着。";
};

function MemberForm({ member, onClose }: { member: CEETournamentMemberView; onClose: () => void }) {
  const { view, self } = useCEETournamentScope();
  const form = useCEETournamentForm(onClose);
  const confirm = useCEETournamentConfirm();
  const [label, setLabel] = useState(member.label);
  const [qqNumber, setQqNumber] = useState("");
  const [grant, setGrant] = useState({
    player: member.player === "approved",
    staff: member.staff,
    teamId: member.teamId,
  });
  const [removing, setRemoving] = useState(false);
  const { origin, capture } = useOriginTracker();
  const qq = qqNumber.trim();
  const wrong = qq !== "" && !QQ_NUMBER_PATTERN.test(qq);
  const lockedIn = isOwnAdminRow(self, member);
  // 这两种人的账号与去留都不在这里改。
  const fixed = member.creator || lockedIn;
  const submit = async () => {
    // 没通过的人不点回「选手」就仍旧是没通过。
    const player = grant.player ? "approved" : member.player === "rejected" ? "rejected" : "none";
    const done = await form.submit("cee.tournament.member", {
      tournamentId: view.id,
      ...memberChange(member, { ...grant, player, label: label.trim(), qqNumber: qq || null }),
    });
    if (done) useCEEStore.getState().showToast("已保存", "success");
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
        <DialogTitle>{member.label}</DialogTitle>
        <DialogDescription>
          {lockedIn
            ? "你自己的管理员身份要由创建者或别的管理员来撤。"
            : member.seated
              ? "上过场的人只能改名字、队伍与身份。"
              : "改好后马上在名单里生效。"}
        </DialogDescription>
      </DialogHeader>
      <SettingTextField
        label="参赛名"
        value={label}
        onChange={setLabel}
        placeholder="赛程和比分里显示的名字"
        maxLength={LIMITS.labelLength}
      />
      <CEETournamentGrantFields
        grant={grant}
        onChange={setGrant}
        noTeam="没分队"
        lockedAdmin={lockedAdminText(self, member)}
      />
      {fixed ? null : (
        <SettingTextField
          label="绑定的 QQ 号"
          value={qqNumber}
          onChange={setQqNumber}
          placeholder={member.awaiting ?? "已经绑定"}
          inputMode="numeric"
          disabled={member.seated}
          description={accountText(member)}
          error={wrong ? "QQ 号是 5 到 11 位数字" : null}
        />
      )}
      {form.error ? <FormAlert>{form.error}</FormAlert> : null}
      <DialogFooter className="sm:items-center">
        {fixed || member.seated ? null : (
          <Button
            variant="ghost"
            className="text-destructive hover:text-destructive cee-footer-start"
            onClick={(event) => {
              capture(event);
              setRemoving(true);
            }}
          >
            移出名单
          </Button>
        )}
        <Button type="submit" loading={form.busy} disabled={!label.trim() || wrong}>
          保存
        </Button>
      </DialogFooter>
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        origin={origin}
        title={`把「${member.label}」移出名单？`}
        description="他的报名与身份都会取消，想回来要重新报名或由你再加一次。"
        confirmLabel="移出名单"
        onConfirm={async () => {
          const failure = await confirm("cee.tournament.memberRemove", {
            tournamentId: view.id,
            memberId: member.id,
          });
          if (failure === null) onClose();
          return failure;
        }}
      />
    </form>
  );
}

/** 改名单上的一个人：参赛名、身份、队伍、绑定的 QQ 号，或移出名单。 */
export function CEETournamentMemberDialog({
  open,
  memberId,
  origin,
  onClose,
}: {
  open: boolean;
  memberId: string | null;
  origin: OriginPoint | null;
  onClose: () => void;
}) {
  const { view } = useCEETournamentScope();
  const member = view.members.find(({ id }) => id === memberId);
  return (
    <Dialog open={open} origin={origin} onOpenChange={(next) => next || onClose()}>
      <DialogContent>
        {member ? (
          <MemberForm key={member.id} member={member} onClose={onClose} />
        ) : (
          <DialogTitle>这个人已经不在名单里了</DialogTitle>
        )}
      </DialogContent>
    </Dialog>
  );
}
