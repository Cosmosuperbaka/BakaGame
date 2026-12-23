import { useState } from "react";
import type { AdminUserDetail } from "@bakagame/shared";
import { SettingSegmented } from "@/components/common/room/settings/ChoiceFields";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { AdminFormDialog } from "@/components/admin/AdminParts";
import { useAdminAction } from "@/hooks/UseAdminQuery";
import { BAN_DURATIONS, formatMoment } from "@/lib/AdminFormat";
import { adminWrites } from "@/lib/AdminWrites";
import { serverNow } from "@/stores/UseServerClock";

/** 填原因与期限的封禁弹窗。没写原因不能提交：过几个月再看，只有原因说得清当时为什么封。 */
export function BanDialog({
  user,
  open,
  onClose,
  onBanned,
}: {
  user: AdminUserDetail;
  open: boolean;
  onClose: () => void;
  onBanned: () => void;
}) {
  const [reason, setReason] = useState("");
  const [hours, setHours] = useState("24");
  const action = useAdminAction();
  const written = reason.trim();
  const submit = async () => {
    const banned = await action.run("ban", () =>
      adminWrites.banUser({
        userId: user.id,
        reason: written,
        ...(hours === "0" ? {} : { expiresInHours: Number(hours) }),
      })
    );
    if (!banned) return;
    onBanned();
    onClose();
  };
  return (
    <AdminFormDialog
      open={open}
      title="封禁用户"
      description={`「${user.name}」在所有设备上的登录会马上失效，解封之前不能再登录。人还在房间里的话，要到「房间」页移出。`}
      busy={action.busy !== null}
      error={action.error}
      submitLabel="封禁"
      submitDisabled={!written}
      destructive
      onClose={onClose}
      onSubmit={() => void submit()}
    >
      <SettingTextField
        label="封禁原因"
        value={reason}
        onChange={setReason}
        placeholder="只有管理员看得到"
        maxLength={200}
        autoFocus
      />
      <SettingSegmented
        label="封多久"
        value={hours}
        options={BAN_DURATIONS}
        onValueChange={setHours}
        description={
          hours === "0"
            ? "要管理员手动解封"
            : `${formatMoment(serverNow() + Number(hours) * 3_600_000)} 自动解封`
        }
      />
    </AdminFormDialog>
  );
}
