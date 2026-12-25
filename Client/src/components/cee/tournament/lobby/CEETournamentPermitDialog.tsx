import { BrandIcon } from "@/components/common/BrandIcon";
import { Button } from "@/components/ui/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/Dialog";
import { QQ_GROUP_URL } from "@/data/PageMeta";
import type { OriginPoint } from "@/lib/motion/Origin";
import { useAccountStore } from "@/stores/UseAccountStore";
import { useCEEStore } from "@/stores/UseCEEStore";

/** 没有办赛权限的人点「新建赛事」：说明要什么、去哪里申请。 */
export function CEETournamentPermitDialog({
  open,
  origin,
  onClose,
}: {
  open: boolean;
  origin: OriginPoint | null;
  onClose: () => void;
}) {
  const signedIn = useAccountStore(({ status }) => status === "signedIn");
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())} origin={origin}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>还没有办赛权限</DialogTitle>
          <DialogDescription>
            新建赛事要有「共建者」徽章。进入官方 QQ 群申请权限，开通后就能在这里办赛。
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          {signedIn ? null : (
            <Button
              variant="outline"
              onClick={() => {
                onClose();
                useCEEStore.getState().promptLogin();
              }}
            >
              已有徽章，去登录
            </Button>
          )}
          <Button asChild>
            <a href={QQ_GROUP_URL} target="_blank" rel="noreferrer">
              <BrandIcon name="qq" />
              进入官方 QQ 群
            </a>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
