/* eslint-disable react-refresh/only-export-components -- 打开登录弹窗与弹窗本体共用同一份入口状态，拆文件会让状态定义漂到别处。 */
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import * as Popover from "@radix-ui/react-popover";
import { create } from "zustand";
import { Clapperboard, LogOut, MessageSquareText, ShieldCheck, UserRound } from "lucide-react";
import type { GameId } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Hint } from "@/components/ui/Tooltip";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import { PlayerActionButton } from "@/components/common/PlayerRow";
import { FeedbackDialog } from "@/components/account/FeedbackDialog";
import type { FeedbackDraft } from "@/components/account/FeedbackForm";
import { FormAlert } from "@/components/account/FormAlert";
import { LoginDialog } from "@/components/account/LoginDialog";
import { MatchHistoryDialog } from "@/components/account/MatchHistoryDialog";
import { ProfileDialog } from "@/components/account/ProfileDialog";
import { prefetchAdminPage } from "@/config/AdminClient";
import { originOfEvent, useOriginTracker } from "@/hooks/UseOriginTracker";
import { usePageNavigate } from "@/hooks/UsePageTransition";
import { headerTappable } from "@/lib/motion/Feedback";
import { popover } from "@/lib/motion/Choreography";
import { type OriginPoint } from "@/lib/motion/Origin";
import { cn } from "@/lib/Utils";
import { useAccountStore } from "@/stores/UseAccountStore";

type DialogKind = "login" | "profile" | "matches" | "feedback" | null;

/** 三个入口共用的弹窗状态，以及游客「登录并提交」时跨弹窗保留的反馈草稿。 */
const useEntryStore = create<{
  dialog: DialogKind;
  origin: OriginPoint | null;
  /** 打开「我的对局」时默认按哪款游戏筛选。 */
  matchesGame: GameId | null;
  /** 登录成功后接着打开的弹窗。 */
  afterLogin: DialogKind;
  feedbackDraft: FeedbackDraft | null;
  /** 登录成功后自动提交草稿；取消登录时为 false，草稿回填到匿名表单。 */
  submitAfterLogin: boolean;
}>(() => ({
  dialog: null,
  origin: null,
  matchesGame: null,
  afterLogin: null,
  feedbackDraft: null,
  submitAfterLogin: false,
}));

const openDialog = (dialog: DialogKind, origin: OriginPoint | null) =>
  useEntryStore.setState({
    dialog,
    origin,
    matchesGame: null,
    afterLogin: null,
    feedbackDraft: null,
    submitAfterLogin: false,
  });

const openMatches = (origin: OriginPoint | null, game: GameId | null = null) =>
  useEntryStore.setState({
    dialog: "matches",
    origin,
    matchesGame: game,
    afterLogin: null,
    feedbackDraft: null,
    submitAfterLogin: false,
  });

const loginForFeedback = (draft: FeedbackDraft) =>
  useEntryStore.setState({
    dialog: "login",
    afterLogin: "feedback",
    feedbackDraft: draft,
    submitAfterLogin: false,
  });

const clearFeedbackDraft = () =>
  useEntryStore.setState({ feedbackDraft: null, submitAfterLogin: false });

/**
 * 从非账号入口（如反作弊房被服务端要求登录）请求打开登录弹窗。
 * 依赖当前页挂载过 `<AccountDialogs/>`——CEE 布局与首页都挂了；账号服务不可用时弹窗照常打开，
 * 由登录接口给出错误提示。
 */
export function requestLogin(): void {
  openDialog("login", null);
}

/** 未读回复的小红点：只作提示，数量由按钮的可访问名与菜单项读出。 */
function UnreadDot({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn("h-2 w-2 rounded-full bg-destructive ring-2 ring-background", className)}
    />
  );
}

/** 首页顶栏在窄屏只放得下一排图标：带文字的入口收成与图标钮同尺寸的方块，名称走 aria-label。 */
const NARROW_ICON_ONLY = "max-sm:w-9 max-sm:px-0";

/**
 * 主页右上角的账号入口：未登录为「账号」按钮（点了才谈登录），登录后为头像菜单
 * （资料、对局、反馈、后台、退出）。账号服务不可用时入口照常可见，登录失败由接口给出提示；
 * 首屏读取中用同尺寸的禁用按钮占位，页头不跳。
 */
export function AccountButton() {
  const status = useAccountStore((state) => state.status);
  const profile = useAccountStore((state) => state.profile);
  const unread = useAccountStore((state) => state.unreadFeedback);
  const signOut = useAccountStore((state) => state.signOut);
  const navigate = usePageNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  // 与 state 同步的镜像：点击与 Popover 的关闭回调在同一个事件里，state 此时还是旧值。
  const signingOutRef = useRef(false);
  // 退出失败要让人看见：公共设备上以为退出了、实际还登录着是隐私风险。下次重试或重开菜单即清除。
  const [signOutFailed, setSignOutFailed] = useState(false);
  // 菜单项被点时浮层已在关闭，弹窗从菜单按钮处展开。
  const { origin: menuOrigin, capture: captureMenuOrigin } = useOriginTracker();

  return (
    <>
      {status === "signedIn" && profile ? (
        <Popover.Root
          open={menuOpen}
          onOpenChange={(open) => {
            // 菜单项自带「点了就关」：退出请求在途时不接这次关闭，失败的提示才有地方显示；
            // 成功后账号状态变为未登录，整个菜单随之卸载。
            if (!open && signingOutRef.current) return;
            setMenuOpen(open);
            setSignOutFailed(false);
          }}
        >
          <Popover.Trigger asChild>
            <motion.button
              data-agent-sensitive
              type="button"
              {...headerTappable}
              aria-label={`账号菜单：${profile.name}${unread ? `，${unread} 条未读回复` : ""}`}
              onClick={captureMenuOrigin}
              className="relative flex h-9 max-w-44 items-center gap-2 rounded-md px-1.5 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <PlayerAvatar name={profile.name} image={profile.image} className="h-7 w-7" />
              <span className="hidden truncate sm:inline">{profile.name}</span>
              {unread ? <UnreadDot className="absolute left-6 top-1" /> : null}
            </motion.button>
          </Popover.Trigger>
          <AnimatePresence>
            {menuOpen ? (
              <Popover.Portal forceMount>
                <Popover.Content
                  forceMount
                  side="bottom"
                  align="end"
                  sideOffset={6}
                  collisionPadding={12}
                  asChild
                >
                  <motion.div
                    variants={popover}
                    initial="initial"
                    animate="animate"
                    exit="exit"
                    className="z-popover w-56 origin-(--radix-popover-content-transform-origin) overflow-hidden floating-surface shadow-md"
                  >
                    <div className="border-b px-4 py-3">
                      <Hint label={profile.name}>
                        <div className="truncate font-semibold">{profile.name}</div>
                      </Hint>
                      <div className="mt-0.5 text-xs text-muted-foreground">
                        QQ <span className="font-mono">{profile.qqNumber}</span>
                      </div>
                    </div>
                    <div className="flex flex-col">
                      <PlayerActionButton
                        icon={<UserRound className="h-3.5 w-3.5" />}
                        label="账号资料"
                        onClick={() => openDialog("profile", menuOrigin)}
                      />
                      <PlayerActionButton
                        icon={<Clapperboard className="h-3.5 w-3.5" />}
                        label="我的对局"
                        onClick={() => openDialog("matches", menuOrigin)}
                      />
                      <PlayerActionButton
                        icon={<MessageSquareText className="h-3.5 w-3.5" />}
                        label={unread ? `我的反馈（${unread} 条新回复）` : "我的反馈"}
                        onClick={() => openDialog("feedback", menuOrigin)}
                      />
                      {profile.role === "admin" ? (
                        <PlayerActionButton
                          icon={<ShieldCheck className="h-3.5 w-3.5" />}
                          label="管理后台"
                          onClick={() => void navigate("/admin")}
                          onIntent={prefetchAdminPage}
                        />
                      ) : null}
                      <PlayerActionButton
                        icon={<LogOut className="h-3.5 w-3.5" />}
                        label="退出登录"
                        destructive
                        disabled={signingOut}
                        onClick={() => {
                          signingOutRef.current = true;
                          setSigningOut(true);
                          setSignOutFailed(false);
                          void signOut()
                            .catch(() => setSignOutFailed(true))
                            .finally(() => {
                              signingOutRef.current = false;
                              setSigningOut(false);
                            });
                        }}
                      />
                      {signOutFailed ? (
                        <FormAlert className="px-4 py-2">退出登录失败，请重试</FormAlert>
                      ) : null}
                    </div>
                  </motion.div>
                </Popover.Content>
              </Popover.Portal>
            ) : null}
          </AnimatePresence>
        </Popover.Root>
      ) : (
        // 窄屏顶栏只放得下一排图标：名称收进 aria-label，按钮收成与设置、反馈同尺寸的方块。
        <Button
          data-agent-sensitive
          variant="ghost"
          aria-label="账号"
          disabled={status === "loading"}
          className={NARROW_ICON_ONLY}
          onClick={(event) => openDialog("login", originOfEvent(event))}
        >
          <UserRound aria-hidden="true" />
          <span className="max-sm:hidden">账号</span>
        </Button>
      )}
    </>
  );
}

/**
 * 顶栏的反馈入口：始终可见；未登录也能提交匿名反馈。
 * `compact` 为 `true` 时处处只留图标，供房间顶栏这类窄位置使用；为 `"narrow"` 时只在窄屏收成图标，供首页顶栏使用。
 */
export function FeedbackButton({ compact = false }: { compact?: boolean | "narrow" }) {
  const unread = useAccountStore((state) => state.unreadFeedback);
  const narrow = compact === "narrow";
  return (
    <Button
      data-agent-sensitive
      variant="ghost"
      size={compact === true ? "icon" : "default"}
      className={cn("relative", narrow && NARROW_ICON_ONLY)}
      aria-label={unread ? `反馈（${unread} 条新回复）` : "反馈"}
      onClick={(event) => openDialog("feedback", originOfEvent(event))}
    >
      <MessageSquareText aria-hidden="true" />
      {/* 矮屏（横屏手机）上页头本来就挤：只留图标，名称走 aria-label。
          首页顶栏与账号入口并排，按宽度统一收放，不单独在矮屏收起，免得两个入口一个有字一个没有。 */}
      {compact === true ? null : (
        <span className={narrow ? "max-sm:hidden" : "[@media(max-height:680px)]:hidden"}>反馈</span>
      )}
      {unread ? <UnreadDot className="absolute right-1 top-1" /> : null}
    </Button>
  );
}

/**
 * 游戏大厅顶栏的「我的对局」入口：仅已登录玩家可见，点开后默认按当前游戏筛选。
 * 窄屏收成图标，宽屏显示图标与文字，与首页顶栏入口保持同一尺寸规则。
 */
export function MatchHistoryButton({ game, className }: { game?: GameId; className?: string }) {
  const signedIn = useAccountStore((state) => state.status === "signedIn");
  return (
    <AnimatePresence initial={false}>
      {signedIn ? (
        <motion.div
          key="matches-entry"
          variants={popover}
          initial="initial"
          animate="animate"
          exit="exit"
          className="inline-flex"
        >
          <Button
            data-agent-sensitive
            variant="ghost"
            aria-label="我的对局"
            className={cn(NARROW_ICON_ONLY, className)}
            onClick={(event) => openMatches(originOfEvent(event), game ?? null)}
          >
            <Clapperboard aria-hidden="true" />
            <span className="max-sm:hidden">我的对局</span>
          </Button>
        </motion.div>
      ) : null}
    </AnimatePresence>
  );
}

/** 账号入口共用的弹窗，每页挂一次；账号服务不可用时仍要挂反馈弹窗。 */
export function AccountDialogs() {
  const dialog = useEntryStore((state) => state.dialog);
  const origin = useEntryStore((state) => state.origin);
  const matchesGame = useEntryStore((state) => state.matchesGame);
  const feedbackDraft = useEntryStore((state) => state.feedbackDraft);
  const submitAfterLogin = useEntryStore((state) => state.submitAfterLogin);
  // 切到没有这一层的页面时一并关掉，避免回到首页又弹出上一次的弹窗。
  useEffect(
    () => () =>
      useEntryStore.setState({
        dialog: null,
        matchesGame: null,
        afterLogin: null,
        feedbackDraft: null,
        submitAfterLogin: false,
      }),
    []
  );
  const close = (open: boolean) => {
    if (!open)
      useEntryStore.setState({
        dialog: null,
        matchesGame: null,
        afterLogin: null,
        feedbackDraft: null,
        submitAfterLogin: false,
      });
  };
  const closeLogin = (open: boolean) => {
    if (open) return;
    const { afterLogin } = useEntryStore.getState();
    if (!afterLogin) {
      close(false);
      return;
    }
    // 登录成功才自动提交；取消则回到反馈表单，保留草稿。
    const signedIn = useAccountStore.getState().status === "signedIn";
    useEntryStore.setState({
      dialog: afterLogin,
      afterLogin: null,
      submitAfterLogin: signedIn,
    });
  };

  return (
    <>
      <LoginDialog open={dialog === "login"} onOpenChange={closeLogin} origin={origin} />
      <ProfileDialog open={dialog === "profile"} onOpenChange={close} origin={origin} />
      <MatchHistoryDialog
        open={dialog === "matches"}
        onOpenChange={close}
        origin={origin}
        initialGame={matchesGame}
      />
      <FeedbackDialog
        open={dialog === "feedback"}
        onOpenChange={close}
        origin={origin}
        draft={feedbackDraft}
        autoSubmit={submitAfterLogin && feedbackDraft !== null}
        onAutoSubmitted={clearFeedbackDraft}
        onRequestLogin={loginForFeedback}
      />
    </>
  );
}
