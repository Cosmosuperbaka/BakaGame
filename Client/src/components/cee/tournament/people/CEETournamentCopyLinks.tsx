import type { ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import { Button, type ButtonProps } from "@/components/ui/Button";
import { useCopyFeedback } from "@/hooks/UseCopyFeedback";
import { tournamentInviteUrl } from "@/lib/tournament/Labels";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";

/** 复制一个或一批邀请链接，一行一个。 */
export function CEETournamentCopyLinks({
  codes,
  children,
  ...props
}: Pick<ButtonProps, "variant" | "size" | "aria-label"> & {
  codes: readonly string[];
  children: ReactNode;
}) {
  const { view } = useCEETournamentScope();
  const { copied, copy } = useCopyFeedback();
  const share = async () => {
    const links = codes.map((code) => tournamentInviteUrl(view.id, code)).join("\n");
    if (!(await copy(links))) useCEEStore.getState().showToast("复制失败，请重试", "error");
  };
  return (
    <Button {...props} onClick={() => void share()}>
      {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span aria-live="polite">{copied ? "已复制" : children}</span>
    </Button>
  );
}
