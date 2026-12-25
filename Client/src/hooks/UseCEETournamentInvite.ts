import { useEffect, useState } from "react";
import type { CEETournamentInviteOffer } from "@bakagame/shared";
import { protocolErrorCode } from "@bakagame/shared/values";
import { send } from "@/lib/CEEWs";
import { DEAD_INVITE_TEXT } from "@/lib/tournament/Enroll";
import { ceeErrorMessage } from "@/stores/UseCEEStore";

export type InviteCheck =
  | { status: "checking" }
  | {
      status: "usable";
      offer: CEETournamentInviteOffer;
      /** 填好交上去才发现用不了：刚被别人用掉，或刚被撤销。 */
      refuse: (message: string) => void;
    }
  /** 这个码用不了，换一个才行。 */
  | { status: "dead"; message: string }
  /** 没问到，可以再试。 */
  | { status: "failed"; message: string; retry: () => void };

/** 打开带邀请码的链接时先问一次：这个码还能不能用、给什么位置。没登录、写法就不对时 `code` 传 null，不问。 */
export function useCEETournamentInvite(tournamentId: string, code: string | null): InviteCheck {
  const [attempt, setAttempt] = useState(0);
  const key = `${tournamentId} ${code} ${attempt}`;
  const [answer, setAnswer] = useState<{ key: string; check: InviteCheck } | null>(null);
  useEffect(() => {
    if (code === null) return;
    let current = true;
    const settle = (check: InviteCheck) => {
      if (current) setAnswer({ key, check });
    };
    send("cee.tournament.inviteCheck", { tournamentId, code }).then(
      (offer) =>
        settle({
          status: "usable",
          offer,
          refuse: (message) => settle({ status: "dead", message }),
        }),
      (cause: unknown) => {
        const dead = DEAD_INVITE_TEXT[protocolErrorCode(cause) ?? ""];
        settle(
          dead
            ? { status: "dead", message: dead }
            : {
                status: "failed",
                message: ceeErrorMessage(cause),
                retry: () => setAttempt((count) => count + 1),
              }
        );
      }
    );
    return () => {
      current = false;
    };
  }, [tournamentId, code, key]);
  return answer?.key === key ? answer.check : { status: "checking" };
}
