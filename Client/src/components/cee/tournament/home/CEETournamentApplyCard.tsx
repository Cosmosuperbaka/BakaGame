import { useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import type { CEETournamentInviteOffer, CEETournamentMemberView } from "@bakagame/shared";
import { CEE_TOURNAMENT_LIMITS } from "@bakagame/shared/values";
import { FormAlert } from "@/components/account/FormAlert";
import { ClientRequiredHint } from "@/components/ClientRequiredHint";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { SettingsFields } from "@/components/common/room/settings/Layout";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { Button } from "@/components/ui/Button";
import { PresenceBoundary } from "@/components/ui/PresenceBoundary";
import { Spinner } from "@/components/ui/Spinner";
import { useCEETournamentEnrollDraft } from "@/hooks/UseCEETournamentEnrollDraft";
import { useCEETournamentConfirm, useCEETournamentForm } from "@/hooks/UseCEETournamentForm";
import { useCEETournamentInvite, type InviteCheck } from "@/hooks/UseCEETournamentInvite";
import { useOriginTracker } from "@/hooks/UseOriginTracker";
import { useTabSearchParams } from "@/hooks/UseTabSearchParams";
import { isBakaClient } from "@/lib/BakaChannel";
import { phaseSwap } from "@/lib/motion/Choreography";
import {
  cleanInvite,
  DEAD_INVITE_TEXT,
  enrollmentOf,
  enrollmentShown,
  INVITE_PARAM,
  inviteProblem,
  REJOIN_TEXT,
  type Enrollment,
} from "@/lib/tournament/Enroll";
import { grantText } from "@/lib/tournament/Labels";
import { ownOutlook, withdrawBlock } from "@/lib/tournament/OwnMatches";
import { formatTournamentTime } from "@/lib/tournament/Time";
import { useAccountStore } from "@/stores/UseAccountStore";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentScope } from "../CEETournamentScope";

const toast = (text: string) => useCEEStore.getState().showToast(text, "success");

const LABEL = {
  label: "参赛名",
  placeholder: "赛程和比分里显示的名字",
  maxLength: CEE_TOURNAMENT_LIMITS.labelLength,
};

/**
 * 报名卡上的一格。填到一半的存进草稿，表重新挂上时接着填，几张表也共用；
 * 屏幕上的另留一份，交上去、草稿放下以后不会闪回原来的字。
 */
function useEnrollField(name: "label" | "team" | "code", fallback: string) {
  const { view } = useCEETournamentScope();
  const { draft, edit } = useCEETournamentEnrollDraft(view.id);
  const [typed, setTyped] = useState(draft[name]);
  const change = (next: string) => {
    setTyped(next);
    edit({ [name]: next });
  };
  return [typed ?? fallback, change] as const;
}
/** 参赛名先填好账号昵称；改报名时填上次交的。 */
function useLabel(member: CEETournamentMemberView | null) {
  const name = useAccountStore((store) => store.profile?.name ?? "");
  return useEnrollField("label", member?.label ?? name);
}

/** 公开报名，也用来改还没审核的那一份。 */
function ApplyForm({
  member,
  children,
}: {
  member: CEETournamentMemberView | null;
  /** 与提交并排的次要操作。 */
  children?: ReactNode;
}) {
  const { view } = useCEETournamentScope();
  const { approval } = view.info.registration;
  const form = useCEETournamentForm(useCEETournamentEnrollDraft(view.id).discard);
  const [label, setLabel] = useLabel(member);
  const [team, setTeam] = useEnrollField("team", member?.teamWish ?? "");
  const grouped = view.stages.some(({ unit }) => unit === "team");
  const submit = async () => {
    const done = await form.submit("cee.tournament.apply", {
      tournamentId: view.id,
      label: label.trim(),
      teamWish: team.trim() || null,
    });
    if (done) toast(approval ? "报名已提交，等主办方审核" : "报名成功");
  };
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <SettingsFields>
        <SettingTextField {...LABEL} value={label} onChange={setLabel} />
        {grouped ? (
          <SettingTextField
            label="想去的队伍"
            value={team}
            onChange={setTeam}
            placeholder="没有可以不填"
            maxLength={CEE_TOURNAMENT_LIMITS.teamNameLength}
            description="分队由主办方决定。"
          />
        ) : null}
      </SettingsFields>
      {form.error ? <FormAlert>{form.error}</FormAlert> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={form.busy} disabled={!label.trim()}>
          {member ? "重新提交" : "报名"}
        </Button>
        {children}
      </div>
    </form>
  );
}

/** 凭一次性邀请码加入，不用再审核。 */
function InviteForm({
  code: known,
  broken = "",
  offer,
  onDone,
  onDead,
  children,
}: {
  /** 邀请链接里带来的，已经问过还能用；自己填的为 null。 */
  code: string | null;
  /** 链接里带来的、写法就不对的：填在框里照着改。 */
  broken?: string;
  /** 这个码给什么位置。 */
  offer?: CEETournamentInviteOffer;
  /** 加入以后还要做的。 */
  onDone?: () => void;
  /** 交的时候才发现链接里的码用不了，给出原因；自己填的留在框里改。 */
  onDead?: (message: string) => void;
  children?: ReactNode;
}) {
  const { view, self } = useCEETournamentScope();
  const { discard } = useCEETournamentEnrollDraft(view.id);
  // 已在名单上的人用链接追加身份，沿用原名，不把还在改的报名草稿一起交出去。
  const member = known === null ? null : self?.member;
  const form = useCEETournamentForm(
    () => {
      if (!member || offer?.player) discard();
      onDone?.();
    },
    (refusal) => {
      const dead = DEAD_INVITE_TEXT[refusal];
      if (dead) onDead?.(dead);
    }
  );
  const [inputLabel, setLabel] = useLabel(self?.member ?? null);
  const label = member?.label ?? inputLabel;
  const [typed, setCode] = useEnrollField("code", broken);
  const code = known ?? typed;
  const [problem, setProblem] = useState(broken ? inviteProblem(broken) : null);
  const submit = async () => {
    const clean = cleanInvite(code);
    const wrong = inviteProblem(clean);
    setProblem(wrong);
    if (wrong) return;
    const done = await form.submit("cee.tournament.join", {
      tournamentId: view.id,
      code: clean,
      label: label.trim(),
    });
    if (done) toast(member ? "已接受邀请" : "已加入赛事");
  };
  const ignore = member ? (
    <Button type="button" variant="ghost" disabled={form.busy} onClick={onDone}>
      忽略邀请
    </Button>
  ) : null;
  if (
    member &&
    offer &&
    offer.staff.every((role) => member.staff.includes(role)) &&
    (!offer.player || member.player === "approved") &&
    (offer.team === null ||
      view.teams.some(({ id, name }) => id === member.teamId && name === offer.team))
  )
    return (
      <>
        <p className="text-sm text-muted-foreground">
          这份邀请没有新增身份或队伍，不需要使用这个邀请码。
        </p>
        {ignore}
      </>
    );
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      {offer ? (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {member ? "这份邀请包含的身份是" : "用这个邀请码加入，身份是"}
          <span className="text-foreground">{grantText(offer, null)}</span>
          {offer.team ? (
            <>
              ，代表 <span className="text-foreground">{offer.team}</span>
            </>
          ) : null}
          。
        </p>
      ) : null}
      <SettingsFields>
        {known === null ? (
          <SettingTextField
            label="邀请码"
            value={code}
            onChange={(next) => {
              setCode(next);
              setProblem(null);
            }}
            error={problem ?? undefined}
            placeholder="主办方发给你的邀请码"
            description="每个邀请码只能用一次。"
          />
        ) : null}
        {member ? (
          <p className="text-sm">沿用名单上的名字「{member.label}」。</p>
        ) : (
          <SettingTextField {...LABEL} value={label} onChange={setLabel} />
        )}
      </SettingsFields>
      {form.error ? <FormAlert>{form.error}</FormAlert> : null}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" loading={form.busy} disabled={!code.trim() || !label.trim()}>
          {member ? "接受邀请" : "加入赛事"}
        </Button>
        {ignore}
        {children}
      </div>
    </form>
  );
}

/** 撤回还没审核的报名，或退出已经通过的参赛。 */
function Withdraw({ joined }: { joined: boolean }) {
  const { view } = useCEETournamentScope();
  const [open, setOpen] = useState(false);
  const { origin, capture } = useOriginTracker();
  const confirm = useCEETournamentConfirm();
  const text = joined ? "退出参赛" : "撤回报名";
  return (
    <>
      <Button
        variant="ghost"
        className="text-muted-foreground"
        onClick={(event) => {
          capture(event);
          setOpen(true);
        }}
      >
        {text}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        origin={origin}
        title={`${text}？`}
        description={
          joined
            ? `${REJOIN_TEXT[view.info.registration.mode]}，已经排好的对局会缺一个人。`
            : "撤回后，报名截止前还可以重新报。"
        }
        confirmLabel={text}
        onConfirm={() => confirm("cee.tournament.withdraw", { tournamentId: view.id })}
      />
    </>
  );
}

const TITLE: Record<Enrollment, string> = {
  joined: "你已参赛",
  pending: "报名审核中",
  rejected: "报名没有通过",
  apply: "报名参赛",
  invite: "凭邀请码参赛",
  closed: "凭邀请码加入",
  ended: "凭邀请码加入",
};

function Joined({ member }: { member: CEETournamentMemberView }) {
  const { view, own, entrants } = useCEETournamentScope();
  const over = view.phase === "finished";
  const outlook = over ? null : ownOutlook(view, own, entrants);
  const block = withdrawBlock(view, member);
  const team = member.teamId ? entrants.get(member.teamId) : undefined;
  const mates = team?.members.filter((name) => name !== member.label) ?? [];
  return (
    <>
      <p className="text-sm leading-relaxed text-muted-foreground">
        参赛名 <span className="text-foreground">{member.label}</span>
        {team ? (
          <>
            ，代表 <span className="text-foreground">{team.name}</span>
          </>
        ) : null}
        {mates.length ? `，队友 ${mates.join("、")}` : null}。
      </p>
      {outlook ? <p className="leading-relaxed text-balance">{outlook.text}</p> : null}
      {outlook?.playing && !isBakaClient() ? (
        <ClientRequiredHint>上场要用 BakaGame 客户端</ClientRequiredHint>
      ) : null}
      {over ? null : block ? (
        <p className="text-xs text-muted-foreground">{block}</p>
      ) : (
        <div className="-ml-3">
          <Withdraw joined />
        </div>
      )}
    </>
  );
}

function Pending({ member }: { member: CEETournamentMemberView }) {
  const { view } = useCEETournamentScope();
  const { draft, edit, discard } = useCEETournamentEnrollDraft(view.id);
  if (draft.form === "edit")
    return (
      <ApplyForm member={member}>
        <Button type="button" variant="ghost" onClick={discard}>
          不改了
        </Button>
      </ApplyForm>
    );
  return (
    <>
      <p className="text-sm leading-relaxed text-muted-foreground">
        参赛名 <span className="text-foreground">{member.label}</span>
        {member.teamWish ? (
          <>
            ，想去 <span className="text-foreground">{member.teamWish}</span>
          </>
        ) : null}
        ，等主办方审核。
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => edit({ form: "edit" })}>
          修改报名
        </Button>
        <Withdraw joined={false} />
      </div>
    </>
  );
}

/** 公开报名的赛事：填了就能报，也可以改用邀请码跳过审核。 */
function Apply() {
  const { view } = useCEETournamentScope();
  const { until, approval } = view.info.registration;
  const { draft, edit } = useCEETournamentEnrollDraft(view.id);
  if (draft.form === "invite")
    return (
      <InviteForm code={null}>
        <Button type="button" variant="ghost" onClick={() => edit({ form: undefined })}>
          没有邀请码
        </Button>
      </InviteForm>
    );
  const terms = [
    ...(until ? [`${formatTournamentTime(until)} 截止`] : []),
    ...(approval ? ["由主办方审核"] : []),
  ];
  return (
    <>
      {terms.length ? (
        <p className="font-ui text-sm text-muted-foreground tabular-nums">{terms.join("，")}</p>
      ) : null}
      <ApplyForm member={null}>
        <Button
          type="button"
          variant="ghost"
          className="text-muted-foreground"
          onClick={() => edit({ form: "invite" })}
        >
          我有邀请码
        </Button>
      </ApplyForm>
    </>
  );
}

/** 点邀请链接进来的：先看这个码还能不能用，能用才给表填。 */
export function CEETournamentInvitation({
  code,
  check,
  onDone,
  onIgnore,
}: {
  code: string;
  check: InviteCheck;
  onDone: () => void;
  /** 不用这个码，照平常的办法报名；这项赛事不公开报名时没有。 */
  onIgnore: (() => void) | null;
}) {
  if (check.status === "checking")
    return (
      <p
        role="status"
        className="flex items-center gap-2 text-sm leading-relaxed text-muted-foreground"
      >
        <Spinner className="size-4" />
        正在看这个邀请码还能不能用
      </p>
    );
  if (check.status === "usable")
    return <InviteForm code={code} offer={check.offer} onDone={onDone} onDead={check.refuse} />;
  return (
    <>
      <FormAlert className="text-sm">{check.message}</FormAlert>
      {check.status === "failed" || onIgnore ? (
        <div className="flex flex-wrap items-center gap-2">
          {check.status === "failed" ? <Button onClick={check.retry}>再试一次</Button> : null}
          {onIgnore ? (
            <Button variant="outline" onClick={onIgnore}>
              直接报名
            </Button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

/** 没登录时只说能做什么，登录后再填。邀请码还能不能用登录了才问得到，写法不对的当场就说。 */
function LoginFirst({ code }: { code: string | null }) {
  const problem = code === null ? null : inviteProblem(code);
  return (
    <>
      {problem ? (
        <FormAlert className="text-sm">{problem}</FormAlert>
      ) : (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {code === null ? "报名要先登录，看比赛不用。" : "登录后看看这个邀请码还能不能用。"}
        </p>
      )}
      <Button onClick={() => useCEEStore.getState().promptLogin()}>登录</Button>
    </>
  );
}

/** 报名与参赛身份。没有可做的事、也不在名单上的人看不到这一块。 */
export function CEETournamentApplyCard() {
  const { view, self } = useCEETournamentScope();
  const signedIn = useAccountStore((store) => store.status === "signedIn");
  const [params, setParams] = useTabSearchParams();
  const given = params.get(INVITE_PARAM);
  const code = given === null ? null : cleanInvite(given);
  const broken = code === null ? null : inviteProblem(code);
  const step = enrollmentOf(view, self);
  const member = self?.member ?? null;
  const inviting = code !== null || step === "invite";
  const key = !signedIn ? "login" : inviting ? "invite" : step;
  const memberLink = key === "invite" && code !== null && member !== null;
  const check = useCEETournamentInvite(view.id, key === "invite" && !broken ? code : null);
  if (!enrollmentShown(step, code)) return null;
  const dropCode = () =>
    setParams(
      (current) => {
        current.delete(INVITE_PARAM);
        return current;
      },
      { replace: true }
    );
  const body = () => {
    if (key === "login") return <LoginFirst code={code} />;
    if (memberLink && broken) return <FormAlert>{broken}</FormAlert>;
    if (key === "invite")
      return code === null || broken ? (
        <InviteForm code={null} broken={code ?? undefined} onDone={dropCode}>
          {broken && step === "apply" ? (
            <Button type="button" variant="ghost" onClick={dropCode}>
              没有邀请码
            </Button>
          ) : null}
        </InviteForm>
      ) : (
        <CEETournamentInvitation
          code={code}
          check={check}
          onDone={dropCode}
          onIgnore={!memberLink && step === "apply" ? dropCode : null}
        />
      );
    if (step === "joined" && member) return <Joined member={member} />;
    if (step === "pending" && member) return <Pending member={member} />;
    if (step === "apply") return <Apply />;
    return (
      <p className="text-sm leading-relaxed text-muted-foreground">如需参赛，请直接联系主办方。</p>
    );
  };
  return (
    <section aria-label="报名" className="rounded-md border bg-panel p-5">
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={key}
          variants={phaseSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="space-y-3"
        >
          <PresenceBoundary>
            <h2 className="text-lg font-semibold">
              {memberLink ? "赛事邀请" : inviting ? TITLE.invite : TITLE[step]}
            </h2>
            {body()}
            {memberLink && (broken || check.status !== "usable") ? (
              <Button variant="ghost" onClick={dropCode}>
                忽略邀请
              </Button>
            ) : null}
          </PresenceBoundary>
        </motion.div>
      </AnimatePresence>
    </section>
  );
}
