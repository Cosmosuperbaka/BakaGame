import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertTriangle,
  ArrowDown,
  Eye,
  Gavel,
  Globe,
  Lock,
  MessageSquare,
  Send,
  Tv,
} from "lucide-react";
import type {
  ChatMessage,
  CEETournamentChatMessage,
  CEETournamentMatchView,
} from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS as LIMITS, protocolErrorCode } from "@bakagame/shared/values";
import { MessageShell, SendThrow } from "@/components/common/chat/ChatThrow";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import { Input } from "@/components/ui/Input";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { ScrollArea } from "@/components/ui/ScrollArea";
import { useChatSend } from "@/hooks/UseChatSend";
import { useStickToBottom } from "@/hooks/UseStickToBottom";
import { send } from "@/lib/CEEWs";
import { popover } from "@/lib/motion/Choreography";
import { headerTappable } from "@/lib/motion/Feedback";
import { receiptMark, statusGlyphSwap } from "@/lib/motion/NamedMoves";
import { chatMessageLaunch } from "@/lib/motion/Throw";
import {
  adoptChatChannel,
  chatDraftGuard,
  chatMessageMeta,
  chatScopeDescriptor,
  editChatDraft,
  EMPTY_CHAT_DRAFT,
  formatChatTime,
  type TournamentChatChannel,
  type TournamentChatDraft,
  type TournamentChatGuard,
} from "@/lib/tournament/MatchChat";
import { reportTournamentError } from "@/lib/tournament/Practice";
import { cn } from "@/lib/Utils";

function ChannelIcon({ channel }: { channel: TournamentChatChannel | null }) {
  if (channel === "team") return <Lock aria-hidden="true" className="size-3 shrink-0" />;
  if (channel === "all") return <Globe aria-hidden="true" className="size-3 shrink-0" />;
  return <Eye aria-hidden="true" className="size-3 shrink-0" />;
}

function RoleBadge({ role, label }: { role: CEETournamentChatMessage["role"]; label: string }) {
  const Icon = role === "referee" ? Gavel : Tv;
  return (
    <Badge variant="subtle" size="xs" className="gap-0.5 font-ui">
      <Icon aria-hidden="true" className="size-2.5" />
      {label}
    </Badge>
  );
}

function ChatGuardBanner({
  guard,
  onClear,
  onAdopt,
}: {
  guard: TournamentChatGuard | null;
  onClear: () => void;
  onAdopt: () => void;
}) {
  const isLeakRisk = guard?.from === "team" && guard.to === "all";
  return (
    <CollapsibleRegion open={guard !== null}>
      <div
        role="alert"
        className={cn(
          "flex flex-wrap items-center justify-between gap-2 border-t px-3 py-2 text-xs",
          isLeakRisk
            ? "border-warning/50 bg-warning/10 text-foreground"
            : "bg-muted/40 text-foreground"
        )}
      >
        <p className="flex min-w-0 flex-1 items-start gap-1.5 leading-snug">
          <AlertTriangle
            aria-hidden="true"
            className={cn(
              "mt-0.5 size-3.5 shrink-0",
              isLeakRisk ? "text-warning" : "text-muted-foreground"
            )}
          />
          <span>
            {isLeakRisk
              ? "当前已切为全场可见，刚写的队聊草稿已暂停发送，避免误发全场。"
              : "当前已进入答题，发言仅队内及裁判导播可见。"}
          </span>
        </p>
        <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" variant="outline" size="xs" onClick={onClear}>
            清空草稿
          </Button>
          <Button type="button" variant="secondary" size="xs" onClick={onAdopt}>
            {isLeakRisk ? "确认改为全场" : "改为队内发送"}
          </Button>
        </div>
      </div>
    </CollapsibleRegion>
  );
}

function MatchChatMessageItem({
  message,
  match,
  selfMemberId,
  handoff,
}: {
  message: CEETournamentChatMessage;
  match: CEETournamentMatchView;
  selfMemberId: string | null;
  handoff: ReturnType<typeof useChatSend>["handoff"] | undefined;
}) {
  const { isSelf, roleBadge, entrantName } = chatMessageMeta(message, match, selfMemberId);
  const isTeam = message.channel === "team";
  const showEntrant = isTeam && entrantName !== null && (match.seatId === null || !isSelf);

  return (
    <motion.div
      layout="position"
      variants={chatMessageLaunch}
      initial={handoff ? false : "initial"}
      animate="animate"
      exit="exit"
      style={{ originX: isSelf ? 1 : 0, originY: 1 }}
      className={cn("flex w-full min-w-0 flex-col", isSelf ? "items-end" : "items-start")}
    >
      <MessageShell isMe={isSelf} handoff={handoff}>
        <div
          className={cn(
            "mb-0.5 flex max-w-full flex-wrap items-center gap-1 px-1 text-2xs text-muted-foreground select-none",
            isSelf && "justify-end"
          )}
        >
          <span className="truncate font-sans font-medium text-foreground/85">{message.label}</span>
          {roleBadge ? <RoleBadge role={message.role} label={roleBadge} /> : null}
          {isTeam ? (
            <span className="inline-flex items-center gap-0.5 rounded-sm border border-dashed border-primary/40 bg-primary/8 px-1 font-ui text-foreground/85">
              <Lock aria-hidden="true" className="size-2.5 shrink-0" />
              队内{showEntrant ? ` · ${entrantName}` : ""}
            </span>
          ) : null}
          <span className="font-mono tabular-nums">{formatChatTime(message.createdAt)}</span>
        </div>
        <div
          data-testid="tournament-chat-bubble"
          data-channel={message.channel}
          data-selectable=""
          className={cn(
            "min-w-0 max-w-full whitespace-pre-wrap rounded-xl px-3 py-1.5 text-sm leading-relaxed [overflow-wrap:anywhere]",
            isTeam
              ? isSelf
                ? "rounded-br-sm border border-dashed border-primary/50 bg-primary/10 text-foreground"
                : "rounded-bl-sm border border-dashed border-border bg-muted/60 text-foreground"
              : isSelf
                ? "rounded-br-sm bg-bubble-self text-bubble-self-foreground shadow-2xs selection:bg-bubble-self-foreground selection:text-bubble-self"
                : "rounded-bl-sm bg-muted text-foreground"
          )}
        >
          {message.text}
        </div>
      </MessageShell>
    </motion.div>
  );
}

function toCommonMessages(messages: readonly CEETournamentChatMessage[]): ChatMessage[] {
  return messages.map((message) => ({
    id: message.id,
    playerId: message.memberId,
    playerName: message.label,
    text: message.text,
    createdAt: message.createdAt,
    system: false,
  }));
}

export type TournamentChatSendHandler = (payload: {
  matchId: string;
  channel: TournamentChatChannel;
  text: string;
}) => Promise<void>;

function MatchChatBody({
  match,
  selfMemberId,
  draft,
  setDraft,
  onSend,
}: {
  match: CEETournamentMatchView;
  selfMemberId: string | null;
  draft: TournamentChatDraft;
  setDraft: Dispatch<SetStateAction<TournamentChatDraft>>;
  onSend?: TournamentChatSendHandler;
}) {
  const { messages, channel } = match.chat;
  const scope = chatScopeDescriptor(match);
  const recalledChannelsRef = useRef(new Map<string, TournamentChatChannel>());
  const latestChannelRef = useRef<TournamentChatChannel | null>(channel);
  const inputRef = useRef<HTMLInputElement>(null);
  const sendIconRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    latestChannelRef.current = channel;
  }, [channel]);

  const commonMessages = useMemo(() => toCommonMessages(messages), [messages]);
  const lastMessage = messages.at(-1);
  const myPlayerId = match.seatId ?? selfMemberId ?? undefined;
  const isLastMine = Boolean(lastMessage && myPlayerId && lastMessage.memberId === myPlayerId);
  const { viewportRef, contentRef, unseen, scrollToBottom } = useStickToBottom(
    lastMessage?.id,
    isLastMine
  );

  // 供 useChatSend 复用发送抛掷与失败收回；收回时若曾因频道变化被拒，原样恢复锁定的旧频道。
  const setDraftText = useCallback(
    (action: SetStateAction<string>) => {
      setDraft((prev) => {
        const nextText = typeof action === "function" ? action(prev.text) : action;
        if (!nextText.trim()) return EMPTY_CHAT_DRAFT;
        const recalled =
          !prev.text.trim() && recalledChannelsRef.current.has(nextText)
            ? recalledChannelsRef.current.get(nextText)!
            : null;
        if (recalled) {
          recalledChannelsRef.current.delete(nextText);
          return { text: nextText, composedChannel: recalled };
        }
        return editChatDraft(prev, nextText, latestChannelRef.current);
      });
    },
    [setDraft]
  );

  const guard = chatDraftGuard(draft, channel);
  const sendBlocked = scope.readOnly || guard !== null;

  const onSendMessage = useCallback(
    async (raw: string) => {
      const targetChannel = draft.composedChannel ?? channel;
      if (!targetChannel) return;
      const payload = {
        matchId: match.id,
        channel: targetChannel,
        text: raw,
      };
      try {
        if (onSend) {
          await onSend(payload);
        } else {
          await send("cee.tournament.chat", payload);
        }
      } catch (error) {
        if (protocolErrorCode(error) === "INVALID_PHASE") {
          recalledChannelsRef.current.set(raw, targetChannel);
        }
        throw error;
      }
    },
    [channel, draft.composedChannel, match.id, onSend]
  );

  const { thrown, capsuleRef, handoff, handoffId, finishRecall, handleSend } = useChatSend({
    messages: commonMessages,
    myPlayerId,
    text: draft.text,
    setText: setDraftText,
    inputRef,
    sendIconRef,
    onSendMessage,
    onError: (error) => {
      if (protocolErrorCode(error) === "INVALID_PHASE") return;
      reportTournamentError(error);
    },
  });

  const remaining = LIMITS.chatLength - draft.text.length;

  return (
    <>
      <div className="relative h-64 min-h-48 overflow-hidden border-t px-3 py-3 sm:h-72">
        <ScrollArea ref={viewportRef} className="h-full min-w-0">
          <div
            ref={contentRef}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            className="min-w-0 space-y-2.5 overflow-x-clip"
          >
            <p className="py-0.5 text-center text-xs text-muted-foreground">{scope.hint}</p>
            <PresenceBoundary>
              <AnimatePresence initial={false}>
                {messages.length === 0 ? (
                  <motion.p
                    key="empty"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    className="py-6 text-center text-xs text-muted-foreground"
                  >
                    还没有人说话
                  </motion.p>
                ) : (
                  messages.map((message) => (
                    <MatchChatMessageItem
                      key={message.id}
                      message={message}
                      match={match}
                      selfMemberId={selfMemberId}
                      handoff={handoffId === message.id ? handoff : undefined}
                    />
                  ))
                )}
              </AnimatePresence>
            </PresenceBoundary>
          </div>
        </ScrollArea>
        <AnimatePresence>
          {unseen ? (
            <motion.div
              variants={popover}
              initial="initial"
              animate="animate"
              exit="exit"
              style={{ originY: 1 }}
              className="pointer-events-none absolute inset-x-0 bottom-3 z-panel flex justify-center"
            >
              <Button
                size="sm"
                variant="secondary"
                className="pointer-events-auto shadow-md"
                onClick={scrollToBottom}
              >
                <ArrowDown aria-hidden="true" />
                有新消息
              </Button>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <ChatGuardBanner
        guard={guard}
        onClear={() => setDraft(EMPTY_CHAT_DRAFT)}
        onAdopt={() => setDraft((prev) => adoptChatChannel(prev, channel))}
      />

      {scope.readOnly ? (
        <div className="flex items-center gap-1.5 border-t bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
          <Eye aria-hidden="true" className="size-3.5 shrink-0" />
          <span>{scope.hint}</span>
        </div>
      ) : (
        <div className="relative flex items-center gap-2 border-t bg-background p-2.5">
          <Input
            ref={inputRef}
            value={draft.text}
            maxLength={LIMITS.chatLength}
            aria-label="对局聊天消息"
            placeholder={scope.placeholder}
            className="min-w-0 flex-1"
            onChange={(event) => setDraftText(event.target.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Enter" && !sendBlocked) void handleSend();
            }}
          />
          {remaining <= 30 ? (
            <span className="shrink-0 font-mono text-2xs text-muted-foreground tabular-nums">
              {remaining}
            </span>
          ) : null}
          {thrown ? (
            <SendThrow
              key={thrown.key}
              ref={capsuleRef}
              text={thrown.text}
              anchor={thrown.anchor}
              phase={thrown.phase}
              onRecalled={finishRecall}
            />
          ) : null}
          <Button
            type="button"
            size="icon"
            className="shrink-0"
            disabled={sendBlocked || !draft.text.trim()}
            aria-label="发送对局聊天"
            onClick={() => {
              if (!sendBlocked) void handleSend();
            }}
          >
            <span ref={sendIconRef} className="inline-flex">
              <Send aria-hidden="true" className="size-4" />
            </span>
          </Button>
        </div>
      )}
    </>
  );
}

function MatchChatShell({
  match,
  selfMemberId,
  onSend,
}: {
  match: CEETournamentMatchView;
  selfMemberId: string | null;
  onSend?: TournamentChatSendHandler;
}) {
  const scope = chatScopeDescriptor(match);
  const { messages, channel } = match.chat;
  const lastMessage = messages.at(-1);
  const myPlayerId = match.seatId ?? selfMemberId ?? undefined;
  const isLastMine = Boolean(lastMessage && myPlayerId && lastMessage.memberId === myPlayerId);

  const [manualOpen, setManualOpen] = useState<boolean | null>(null);
  const [draft, setDraft] = useState<TournamentChatDraft>(EMPTY_CHAT_DRAFT);
  const [unreadState, setUnreadState] = useState<{
    seenLastId: string | undefined;
    count: number;
  }>(() => ({ seenLastId: lastMessage?.id, count: 0 }));

  const open = manualOpen ?? (channel !== null || messages.length > 0);

  if (lastMessage?.id !== unreadState.seenLastId) {
    setUnreadState({
      seenLastId: lastMessage?.id,
      count: open || isLastMine ? 0 : unreadState.count + 1,
    });
  } else if (open && unreadState.count !== 0) {
    setUnreadState({ seenLastId: unreadState.seenLastId, count: 0 });
  }

  const unreadCount = open ? 0 : unreadState.count;

  const toggleOpen = () => {
    const next = !open;
    setManualOpen(next);
    if (next) setUnreadState({ seenLastId: lastMessage?.id, count: 0 });
  };

  return (
    <section aria-label="对局聊天" className="overflow-hidden rounded-md border bg-panel">
      <motion.button
        type="button"
        {...headerTappable}
        aria-expanded={open}
        onClick={toggleOpen}
        className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left transition-colors hover:bg-accent/40"
      >
        <MessageSquare aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="shrink-0 font-ui text-sm font-medium">对局聊天</span>
        <AnimatePresence initial={false} mode="wait">
          <motion.span
            key={channel ?? "readonly"}
            variants={statusGlyphSwap}
            initial="initial"
            animate="animate"
            exit="exit"
            className="inline-flex shrink-0"
          >
            <Badge
              variant={channel === "team" ? "active" : "subtle"}
              size="xs"
              className="gap-1 font-ui"
            >
              <ChannelIcon channel={channel} />
              {scope.badge}
            </Badge>
          </motion.span>
        </AnimatePresence>
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {!open && lastMessage ? `${lastMessage.label}：${lastMessage.text}` : scope.hint}
        </span>
        <AnimatePresence initial={false}>
          {unreadCount > 0 ? (
            <motion.span
              key={unreadCount}
              aria-label={`${unreadCount} 条未读消息`}
              initial={receiptMark.initial}
              animate={receiptMark.animate}
              transition={receiptMark.transition}
              className="inline-flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1.5 font-mono text-2xs font-medium text-primary-foreground tabular-nums"
            >
              {unreadCount > 99 ? "99+" : unreadCount}
            </motion.span>
          ) : null}
        </AnimatePresence>
        <DisclosureChevron open={open} />
      </motion.button>
      <CollapsibleRegion open={open}>
        <MatchChatBody
          match={match}
          selfMemberId={selfMemberId}
          draft={draft}
          setDraft={setDraft}
          onSend={onSend}
        />
      </CollapsibleRegion>
    </section>
  );
}

/**
 * 锦标赛正式对局与练习房共用的局内聊天面板。
 * 严格按服务端 `match.chat` 渲染可见范围与只读态；撰写期间锁定频道，避免队聊草稿在阶段切换后误发全场。
 * 折叠期间保留草稿并累计未读消息；绝不挂载在对外直播画面或回放页面中。
 */
export function CEETournamentMatchChat({
  match,
  selfMemberId = null,
  onSend,
}: {
  match: CEETournamentMatchView;
  selfMemberId?: string | null;
  onSend?: TournamentChatSendHandler;
}) {
  return (
    <MatchChatShell key={match.id} match={match} selfMemberId={selfMemberId} onSend={onSend} />
  );
}
