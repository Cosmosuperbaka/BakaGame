import { useEffect, useState } from "react";
import { Eye, MessageSquare, PenLine, Users } from "lucide-react";
import { ChatPanel } from "@/components/common/ChatPanel";
import { Seo } from "@/components/common/Seo";
import { ChatColumn, PlayerColumn, RoomShell } from "@/components/common/room/RoomShell";
import { useRoomSidebarCollapsed } from "@/components/common/room/RoomPanelLayout";
import { RoomJoinGate } from "@/components/common/room/RoomJoinGate";
import { RoomUtilityActions } from "@/components/common/room/RoomUtilityActions";
import { HeaderChip, HeaderCounter } from "@/components/common/room/RoomHeader";
import { CEEPlayerList } from "@/components/cee/CEEPlayerList";
import { CEEGameArea } from "@/components/cee/CEEGameArea";
import { useCEESecureScreen } from "@/components/cee/UseCEESecureScreen";
import { CEE_PASSWORD_ERROR_CODES, useCEERoomLifecycle } from "@/hooks/UseCEERoomLifecycle";
import { useMinWidth } from "@/hooks/UseMinWidth";
import { useUnreadCount } from "@/hooks/UseUnreadCount";
import { ceeErrorMessage, useCEEStore } from "@/stores/UseCEEStore";
import { CONNECTION_LOST_TEXT } from "@/lib/ConnectionCopy";
import { stickerNameOf } from "@/lib/Stickers";
import { CEE_SOURCE_LABELS, ceeDisplayRound, ceePerspective, ceeRoomPath } from "@/lib/CEESession";

export default function CEERoomPage() {
  const lifecycle = useCEERoomLifecycle();
  const snapshot = useCEEStore((state) => state.snapshot);
  const privateState = useCEEStore((state) => state.privateState);
  const seatActive = useCEEStore((state) => !state.exitPending && !state.seatSyncPending);
  const [panel, setPanel] = useState<"players" | "chat" | null>(null);
  const showError = (error: unknown) =>
    useCEEStore.getState().showToast(ceeErrorMessage(error), "error");
  const sendChat = async (text: string) => {
    // 原版网页看不到表情图，只能显示名字；名字在前端的表情清单里，随消息一起交给服务端转成原版留言。
    const sticker = snapshot?.source === "original" ? await stickerNameOf(text) : undefined;
    await useCEEStore
      .getState()
      .sendCommand("cee.chat.send", sticker ? { text, sticker } : { text });
  };
  const ready = snapshot && privateState && snapshot.roomId === lifecycle.roomId;
  const seat = snapshot?.players.find((player) => player.id === privateState?.playerId);
  // 保护本局参赛席位和已获准看到答案的视角。中途加入只看到保密占位时仍允许截图。
  useCEESecureScreen(
    Boolean(
      ready &&
      lifecycle.connected &&
      !lifecycle.joining &&
      seatActive &&
      seat?.online &&
      seat.membership !== "pendingSpectator" &&
      !privateState.spectatePending &&
      snapshot.bakaAntiCheat &&
      snapshot.phase === "guessing" &&
      (privateState.answer || (seat.status !== "observing" && seat.status !== "waiting"))
    )
  );
  // 聊天在宽屏且未收起时常驻；收进抽屉或桌面收起成窄栏时攒下的未读数挂在入口上。
  const chatCollapsed = useRoomSidebarCollapsed("chat");
  const chatDocked = useMinWidth("xl") && !chatCollapsed;
  const unreadChat = useUnreadCount(ready ? snapshot.chat : undefined, {
    open: chatDocked || panel === "chat",
    selfPlayerId: privateState?.playerId,
  });

  const seo = (
    <Seo
      path={lifecycle.roomId ? ceeRoomPath(lifecycle.roomId) : "/cee"}
      title="那个游戏 - BakaGame"
      description="这间那个游戏正在开局，进房看看谁的番没白看。"
      indexable={false}
    />
  );

  // 与本站断开用三款同一句；原版房上游断开是原版服务器那一侧的状态，保留自己的说法。
  const connectionIssue = !lifecycle.connected
    ? CONNECTION_LOST_TEXT
    : ready && !snapshot.upstreamConnected
      ? "原版重连中..."
      : null;

  // 密码步的失败写在密码框下（RoomJoinGate 的 passwordError）；其余加入失败（房间已满、已关闭等）以提示条报出。
  const passwordFailure = CEE_PASSWORD_ERROR_CODES.has(lifecycle.errorCode);
  useEffect(() => {
    if (lifecycle.error && !passwordFailure)
      useCEEStore.getState().showToast(lifecycle.error, "error");
  }, [lifecycle.error, passwordFailure]);

  if (!ready) {
    // 直链进房自动用本地用户名（没存过就取访客名）加入，不拦「设置用户名」弹窗；卧底与猜歌没存过名字时会弹名字框。
    // 只剩私密房要输密码这一步——是否私密取大厅列表（私密房带锁进大厅）；列表里查不到时
    // （刚转私密）由服务端的缺密码 / 密码错误应答（错误码）把人带到这一步。
    const needsPassword = lifecycle.needsJoin && passwordFailure;
    return (
      <RoomJoinGate
        roomId={lifecycle.roomId ?? ""}
        needsName={false}
        needsPassword={needsPassword}
        nameDraft={lifecycle.name}
        onNameDraftChange={lifecycle.setName}
        onConfirmName={() => void lifecycle.join()}
        passwordDraft={lifecycle.password}
        onPasswordDraftChange={lifecycle.setPassword}
        onConfirmPassword={() => void lifecycle.join()}
        onExit={() => void lifecycle.leave()}
        nameMaxLength={32}
        pending={lifecycle.joining}
        // 刚到密码步时的「需要密码」不算失败，不标红；密码错误与尝试过多写在框下。
        passwordError={
          passwordFailure && lifecycle.errorCode !== "PASSWORD_REQUIRED"
            ? { message: lifecycle.error, invalid: lifecycle.errorCode === "PASSWORD_INCORRECT" }
            : null
        }
      >
        {seo}
      </RoomJoinGate>
    );
  }

  const chatPanel = (
    <ChatPanel
      messages={snapshot.chat}
      players={snapshot.players}
      myPlayerId={privateState.playerId}
      onSendMessage={sendChat}
      onRepeatMessage={sendChat}
      onError={showError}
      maxLength={500}
      // 原版房的聊天只在增强版玩家之间互通，上游的原版玩家看不到，要在频道里交代清楚。
      notice={snapshot.source === "original" ? "聊天仅增强版玩家可见" : undefined}
    />
  );
  const displayRound = ceeDisplayRound(snapshot.phase, snapshot.roundNumber);
  const perspective = ceePerspective(snapshot, privateState.playerId);

  return (
    <>
      {seo}
      <RoomShell
        onLeave={() => void lifecycle.leave()}
        title={snapshot.name || "那个游戏"}
        roomId={lifecycle.roomId}
        // 与大厅卡片同口径：增强房是默认，只给原版房挂来源标签；放在房号旁，中栏留给局数与视角。
        roomTag={snapshot.source === "original" ? CEE_SOURCE_LABELS.original : undefined}
        center={
          <>
            {displayRound > 0 ? <HeaderCounter>第 {displayRound} 局</HeaderCounter> : null}
            {perspective === "setter" ? <HeaderChip icon={PenLine} label="出题人" /> : null}
            {perspective === "observer" ? <HeaderChip icon={Eye} label="旁观" muted /> : null}
          </>
        }
        actions={<RoomUtilityActions agentsBlocked={snapshot.settings.allowAgents !== true} />}
        connectionIssue={connectionIssue}
        player={
          <PlayerColumn>
            <CEEPlayerList snapshot={snapshot} privateState={privateState} />
          </PlayerColumn>
        }
        game={<CEEGameArea snapshot={snapshot} privateState={privateState} />}
        chat={<ChatColumn>{chatPanel}</ChatColumn>}
        openDrawer={panel}
        onDrawerChange={(key) => setPanel(key as "players" | "chat" | null)}
        drawers={[
          {
            key: "players",
            icon: Users,
            label: "玩家列表",
            side: "left",
            title: "玩家",
            closeFrom: "md",
            content: <CEEPlayerList snapshot={snapshot} privateState={privateState} />,
          },
          {
            key: "chat",
            icon: MessageSquare,
            label: "聊天",
            side: "right",
            title: "聊天",
            closeFrom: "xl",
            badge: unreadChat,
            content: chatPanel,
          },
        ]}
      />
    </>
  );
}
