import { useState } from "react";
import type {
  CEEResponse,
  CEETournamentCommand,
  CEETournamentLoss,
  CEETournamentPayload,
} from "@bakagame/shared";
import { protocolErrorCode } from "@bakagame/shared/values";
import { tournamentErrorMessage } from "@/lib/tournament/Practice";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentAction } from "./UseCEETournamentAction";

export interface CEETournamentForm {
  /** 成功时给回应，失败时为空。 */
  submit: <K extends CEETournamentCommand>(
    type: K,
    payload: CEETournamentPayload<K>
  ) => Promise<CEEResponse<K> | undefined>;
  /** 上一次提交失败的原因，留在弹窗里；草稿不丢，改完可以直接再交。 */
  error: string | null;
  /** 挡着这次提交的那一场对局，说明旁边给个直达；没有为 null。 */
  blocking: string | null;
  /** 站点管理员强行改动会作废哪些已经定下的赛程：不算失败，点头之后带上 `force` 再交一次；不用问为 null。 */
  loss: CEETournamentLoss | null;
  busy: boolean;
  /** 撤下失败原因：几个弹窗或步骤共用一个提交器时，离开这一处就不该再带着它。 */
  reset: () => void;
}

const NO_FAILURE = { error: null, blocking: null, loss: null };
const blockingMatch = (cause: unknown): string | null => {
  const { details } = cause as { details?: { matchId?: unknown } | null };
  return typeof details?.matchId === "string" ? details.matchId : null;
};

/** 提交一条赛事命令：成功后 `onDone`，失败把原因留在原处，要照原因换个样子的另外告诉 `onRefused`。 */
export function useCEETournamentForm(
  onDone?: () => void,
  onRefused?: (code: string) => void
): CEETournamentForm {
  const { run, busy } = useCEETournamentAction();
  const [failure, setFailure] =
    useState<Pick<CEETournamentForm, "error" | "blocking" | "loss">>(NO_FAILURE);
  return {
    submit: (type, payload) => {
      setFailure(NO_FAILURE);
      return run(type, payload as never, {
        onSuccess: onDone,
        onError: (cause) => {
          const code = protocolErrorCode(cause) ?? "";
          setFailure(
            code === "FORCE_REQUIRED"
              ? { ...NO_FAILURE, loss: (cause as { details: CEETournamentLoss }).details }
              : {
                  ...NO_FAILURE,
                  error: tournamentErrorMessage(cause),
                  blocking: blockingMatch(cause),
                }
          );
          onRefused?.(code);
          if (code === "LOGIN_REQUIRED") useCEEStore.getState().promptLogin();
        },
      });
    },
    ...failure,
    busy,
    reset: () => setFailure(NO_FAILURE),
  };
}

/** 确认框里的一条赛事命令：成功给空，失败给出原因，由 `ConfirmDialog` 留在原处显示。 */
export function useCEETournamentConfirm() {
  const { run } = useCEETournamentAction();
  return async <K extends CEETournamentCommand>(
    type: K,
    payload: CEETournamentPayload<K>
  ): Promise<string | null> => {
    let failure: string | null = null;
    await run(type, payload as never, {
      onError: (cause) => {
        failure = tournamentErrorMessage(cause);
        if (protocolErrorCode(cause) === "LOGIN_REQUIRED") useCEEStore.getState().promptLogin();
      },
    });
    return failure;
  };
}
