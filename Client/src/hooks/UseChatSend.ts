import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react";
import { animate, useReducedMotion } from "framer-motion";
import type { SendThrowState, ThrowHandle, ThrowHandoff } from "@/components/common/chat/ChatThrow";
import { chatThrow, jitterShape, stepJitterAnimation } from "@/lib/motion/Throw";
import type { ChatMessage } from "@bakagame/shared";

interface SendAttempt {
  acked: boolean;
  restore: () => void;
  dismiss?: () => void;
}

/**
 * 聊天发送：文字凝成胶囊掷出输入框（`thrown`），回显到达后自己那条气泡从胶囊手里接过去（`handoffId`）。
 * 成败只看 `onSendMessage` 的 promise：正常返回即已发出，回显晚到不算失败；失败把原文收回输入框。
 *
 * 发送各自持有原草稿的收回方法。只有仍是最新一条的失败才借用胶囊播收回动画，
 * 旧的一条失败时直接回写原文，并且输入框里已有新草稿就不覆盖。
 */
export function useChatSend({
  messages,
  myPlayerId,
  text,
  setText,
  restoreDraft = (sent) => {
    setText((current) => current || sent);
    return () => setText((current) => (current === sent ? "" : current));
  },
  inputRef,
  sendIconRef,
  onSendMessage,
  onError,
  onSent,
}: {
  messages: ChatMessage[];
  myPlayerId: string | undefined;
  text: string;
  setText: Dispatch<SetStateAction<string>>;
  /** 恢复发出时的草稿，返回迟到的成功回执用来撤销本次恢复的函数。 */
  restoreDraft?: (sent: string) => () => void;
  inputRef: RefObject<HTMLInputElement | null>;
  /** 发送按钮里的图标：掷出时被反冲得逐格抖一下 */
  sendIconRef: RefObject<HTMLSpanElement | null>;
  onSendMessage: (text: string) => Promise<void> | void;
  onError?: (error: unknown) => void;
  /** 发出这一刻（清空输入框的同时）：提及候选在这时收起 */
  onSent?: () => void;
}) {
  const reducedMotion = useReducedMotion();
  const [thrown, setThrown] = useState<(SendThrowState & { attempt: SendAttempt }) | null>(null);
  const capsuleRef = useRef<ThrowHandle>(null);
  const [pendingEcho, setPendingEcho] = useState<{ baselineId: string | undefined } | null>(null);
  const [handoffId, setHandoffId] = useState<string | null>(null);
  const handoff = useMemo<ThrowHandoff>(
    () => ({ capsule: capsuleRef, onTake: () => setThrown(null) }),
    []
  );
  const attemptRef = useRef<SendAttempt | null>(null);
  const recallThrow = useCallback((attempt: SendAttempt) => {
    setThrown((current) =>
      current?.attempt === attempt ? { ...current, phase: "recall" } : current
    );
  }, []);
  // 收回播完前可能又发了一条。旧动画不能撤掉新胶囊，也不能借用新草稿的频道。
  const recalling = thrown?.phase === "recall" ? thrown.attempt : null;
  const finishRecall = useCallback(() => {
    if (!recalling || recalling !== attemptRef.current) return;
    setThrown(null);
    setPendingEcho(null);
    if (!recalling.acked) recalling.restore();
  }, [recalling]);

  // 本人最新一条消息：发送后它换了，就是这次发送的回显
  const lastMineId = useMemo(
    () => messages.findLast((message) => !message.system && message.playerId === myPlayerId)?.id,
    [messages, myPlayerId]
  );
  if (pendingEcho && lastMineId && lastMineId !== pendingEcho.baselineId) {
    setHandoffId(lastMineId);
    setPendingEcho(null);
  }

  // 胶囊悬停等回显。等不到时按业务回执分流：ACK 已到只是频道不回显，撤掉胶囊即可；
  // 没 ACK 才把内容收回输入框，别让玩家重打。
  const waiting = pendingEcho && thrown?.phase === "fly" ? thrown.attempt : null;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => recallThrow(waiting), chatThrow.waitMs);
    return () => window.clearTimeout(timer);
  }, [waiting, recallThrow]);

  /**
   * 记下发送这一刻的输入框位置，把文字掷出去等回显；发送按钮的图标被反冲得逐格抖一下。
   * 返回是否真的掷出：减弱动效或量不到输入框时没有胶囊可收回，失败要把内容直接写回输入框。
   */
  const startThrow = (sent: string, attempt: SendAttempt) => {
    const input = inputRef.current;
    if (reducedMotion || !input) return false;
    const rect = input.getBoundingClientRect();
    setThrown({
      attempt,
      key: performance.now(),
      text: sent,
      anchor: { left: rect.left, top: rect.top, height: rect.height, maxWidth: rect.width },
      phase: "fly",
    });
    setPendingEcho({ baselineId: lastMineId });
    const icon = sendIconRef.current;
    if (icon) {
      const { keyframes, transition } = stepJitterAnimation(jitterShape.sendRecoil);
      void animate(icon, keyframes, transition);
    }
    return true;
  };

  const handleSend = async () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    // 等待超时和稍后到达的拒绝共用一次恢复，不能在用户清空后又把旧草稿放回来。
    const attempt: SendAttempt = {
      acked: false,
      restore() {
        attempt.dismiss ??= restoreDraft(trimmed);
      },
    };
    attemptRef.current = attempt;
    // 先清输入框再 await：乐观清除是防重复提交，内容找回来看下面的业务回执
    const flying = startThrow(trimmed, attempt);
    setText("");
    onSent?.();
    try {
      await onSendMessage(trimmed);
      attempt.acked = true;
      if (attempt === attemptRef.current) attempt.dismiss?.();
    } catch (error) {
      // 掷出过且胶囊还是这一条的，就交给收回动画，落点把内容写回；
      // 没有动画可走（或胶囊已经换成后一条）时立刻写回，输入框里已有新草稿就不覆盖
      if (flying && attempt === attemptRef.current && inputRef.current) recallThrow(attempt);
      else attempt.restore();
      onError?.(error);
    }
  };

  return { thrown, capsuleRef, handoff, handoffId, finishRecall, handleSend };
}
