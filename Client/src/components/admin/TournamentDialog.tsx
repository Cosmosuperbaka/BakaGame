import { useState } from "react";
import { ArrowUpRight, Trash2 } from "lucide-react";
import type { AdminTournament, AdminTournamentDetail, CEETournamentInfo } from "@bakagame/shared";
import { AdminFormDialog, QueryState } from "@/components/admin/AdminParts";
import { CEETournamentInfoFields } from "@/components/cee/tournament/manage/CEETournamentInfoFields";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import { SettingSwitchRow } from "@/components/common/room/settings/ChoiceFields";
import { SettingReveal, SettingsFields } from "@/components/common/room/settings/Layout";
import { SearchCombobox } from "@/components/common/SearchCombobox";
import { SearchOptionContent } from "@/components/common/search/SearchPanel";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import { useDebouncedValue } from "@/hooks/UseAdminList";
import { useAdminAction, useAdminQuery } from "@/hooks/UseAdminQuery";
import { usePageLinkClick } from "@/hooks/UsePageTransition";
import { formatDay } from "@/lib/AdminFormat";
import { ADMIN_PAGE_SIZE, adminQueries } from "@/lib/AdminQueries";
import { adminWrites } from "@/lib/AdminWrites";
import { apiErrorMessage } from "@/lib/Api";
import { CHRONICLE_TIME_HINT } from "@/lib/tournament/Chronicle";
import { infoProblems, readyInfo } from "@/lib/tournament/Info";
import {
  TOURNAMENT_PHASE_TEXT,
  tournamentManagePath,
  tournamentPath,
} from "@/lib/tournament/Labels";
import { newTournamentInfo } from "@/lib/tournament/Lobby";
import { useAccountStore } from "@/stores/UseAccountStore";
import { serverNow } from "@/stores/UseServerClock";

type Owner = NonNullable<AdminTournament["owner"]>;

interface Draft {
  info: CEETournamentInfo;
  official: boolean;
  /** 原来的账号注销了就空着，要另选一位才能存。 */
  owner: Owner | null;
}
const draftOf = ({ info, official, owner }: AdminTournamentDetail): Draft => ({
  info,
  official,
  owner,
});
/** 要交上去的样子；还有没填好的就没有。 */
const readyDraft = ({ info, official, owner }: Draft) =>
  owner && !infoProblems(info).length
    ? { info: readyInfo(info), official, ownerUserId: owner.id }
    : null;
/** 标题还空着时按钮按不动就够了，不必一打开就报错。 */
const problemOf = ({ info }: Draft): string | null =>
  info.title.trim() ? (infoProblems(info)[0]?.message ?? null) : null;

// ---------- 创建者 ----------

function OwnerSearch({ onSelect }: { onSelect: (owner: Owner) => void }) {
  const [text, setText] = useState("");
  const keyword = useDebouncedValue(text.trim());
  const query = useAdminQuery(
    adminQueries.users({
      ...(keyword ? { query: keyword } : {}),
      limit: ADMIN_PAGE_SIZE,
      offset: 0,
    }),
    "没有查到用户"
  );
  const users = query.data?.items ?? [];
  const status = query.error
    ? ({ tone: "error", text: query.error } as const)
    : query.loading
      ? ({ tone: "busy", text: "正在查用户" } as const)
      : users.length
        ? null
        : ({ tone: "info", text: "没有找到这样的用户" } as const);
  return (
    <SearchCombobox
      label="换一位创建者"
      placeholder="QQ 号或昵称"
      value={text}
      onValueChange={setText}
      busy={query.refreshing}
      options={users}
      getKey={({ id }) => id}
      renderOption={({ name, image, qqNumber }) => (
        <SearchOptionContent
          media={<PlayerAvatar name={name} image={image} className="size-8 text-xs" />}
          title={name}
          subtitle={`QQ ${qqNumber}`}
        />
      )}
      onSelect={({ id, name, image, qqNumber }) => onSelect({ id, name, image, qqNumber })}
      listKey={keyword}
      status={status}
    />
  );
}

function OwnerFields({
  owner,
  onChange,
}: {
  owner: Owner | null;
  onChange: (owner: Owner) => void;
}) {
  const [searching, setSearching] = useState(false);
  const open = searching || !owner;
  return (
    <>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
        <div className="min-w-0 grow-[999] basis-56">
          <p className="font-serif text-sm leading-snug">创建者</p>
          <p className="mt-0.5 text-xs leading-snug text-muted-foreground">
            能改这个赛事的一切，没开打时还能删除它。
          </p>
        </div>
        {owner ? (
          <div className="flex min-w-0 grow items-center gap-2.5">
            <PlayerAvatar name={owner.name} image={owner.image} className="size-8 text-xs" />
            <div className="min-w-0 max-w-40 flex-1">
              <p className="truncate text-sm font-medium">{owner.name}</p>
              <p className="font-mono text-2xs text-muted-foreground">{owner.qqNumber}</p>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="ml-auto"
              aria-expanded={open}
              onClick={() => setSearching(!searching)}
            >
              {searching ? "不换了" : "换人"}
            </Button>
          </div>
        ) : (
          <span className="text-sm text-muted-foreground">账号已注销，请另选一位</span>
        )}
      </div>
      <SettingReveal open={open}>
        <OwnerSearch
          onSelect={(next) => {
            onChange(next);
            setSearching(false);
          }}
        />
      </SettingReveal>
    </>
  );
}

function TournamentFields({
  draft,
  chronicle = null,
  busy,
  onChange: update,
}: {
  draft: Draft;
  busy: boolean;
  /** 往届赛事的记录：没有报名可言，时间也未必准到日子。 */
  chronicle?: AdminTournament["chronicle"];
  onChange: (draft: Draft) => void;
}) {
  // 保存成功后会关闭或切到详情，浮层里的选择也不能再改动刚交出去的草稿。
  const onChange = (next: Draft) => {
    if (!busy) update(next);
  };
  const info = {
    info: draft.info,
    onChange: (next: CEETournamentInfo) => onChange({ ...draft, info: next }),
  };
  return (
    <fieldset disabled={busy} className="min-w-0">
      <SettingsFields>
        <CEETournamentInfoFields section="basic" {...info} />
        <SettingSwitchRow
          label="官方赛事"
          description="标题旁带官方标记，大厅里另有一个页签专门放。"
          checked={draft.official}
          onCheckedChange={(official) => onChange({ ...draft, official })}
        />
        <OwnerFields owner={draft.owner} onChange={(owner) => onChange({ ...draft, owner })} />
        <CEETournamentInfoFields section="time" {...info} />
        {chronicle ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            {CHRONICLE_TIME_HINT[chronicle.precision]}
          </p>
        ) : (
          <div className="border-t pt-4">
            <CEETournamentInfoFields headed section="registration" {...info} />
          </div>
        )}
        <div className="border-t pt-4">
          <CEETournamentInfoFields headed section="visibility" {...info} />
        </div>
      </SettingsFields>
    </fieldset>
  );
}

// ---------- 修改 ----------

/** 「进行中，17 名选手，12 场对局打完 5 场，今天创建」。 */
const factsOf = (tournament: AdminTournament, detail: AdminTournamentDetail | null) =>
  [
    tournament.chronicle ? "往届赛事的记录" : TOURNAMENT_PHASE_TEXT[tournament.phase],
    tournament.players === null ? null : `${tournament.players} 名选手`,
    detail && !tournament.chronicle
      ? detail.matches
        ? `${detail.matches} 场对局打完 ${detail.finishedMatches} 场`
        : "还没排对局"
      : null,
    tournament.champions.length ? `冠军 ${tournament.champions.join("、")}` : null,
    `${formatDay(tournament.createdAt)}创建`,
  ]
    .filter(Boolean)
    .join("，");

/** 名单、赛制、规则和对局都在赛事自己的管理页里改，站点管理员进得去；往届的记录没有这些可改。 */
function PageLinks({ tournament: { id, chronicle } }: { tournament: AdminTournament }) {
  const link = usePageLinkClick();
  const pages = [
    { text: "看赛事页", path: tournamentPath(id) },
    ...(chronicle
      ? []
      : [{ text: "改名单、赛制和对局", path: tournamentManagePath(id, "format") }]),
  ];
  return (
    <div className="flex flex-wrap gap-2">
      {pages.map(({ text, path }) => (
        <Button key={path} asChild variant="outline" size="sm">
          <a href={path} onClick={link(path)}>
            {text}
            <ArrowUpRight aria-hidden="true" />
          </a>
        </Button>
      ))}
    </div>
  );
}

function RemoveTournament({
  tournament: { id, title, phase, chronicle },
  disabled,
  onRemoved,
}: {
  tournament: AdminTournament;
  disabled: boolean;
  onRemoved: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const remove = async () => {
    try {
      await adminWrites.removeTournament({ tournamentId: id });
    } catch (cause) {
      return apiErrorMessage(cause, "没有删除成功，请稍后重试");
    }
    onRemoved();
    return null;
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        <Trash2 />
        删除这个赛事
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="删除这个赛事？"
        description={`「${title}」的${
          chronicle ? "对阵与名次" : "对局记录、选手数据和立刻捡钱"
        }都会一起删掉，找不回来。${
          phase === "running" ? "赛事还在进行中，大家开着的页面会马上失效。" : ""
        }`}
        confirmLabel="删除"
        onConfirm={remove}
      />
    </>
  );
}

function FieldSkeleton({ height = "h-9" }: { height?: string }) {
  return (
    <div className="grid gap-3">
      <Skeleton className="h-4 w-16" />
      <Skeleton className={height} />
    </div>
  );
}
function RowSkeleton() {
  return (
    <div className="flex h-11 items-center justify-between gap-6">
      <div className="grid flex-1 gap-2">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-3 w-full max-w-60" />
      </div>
      <Skeleton className="h-6 w-10" />
    </div>
  );
}
function ChoicesSkeleton({ height }: { height: string }) {
  return (
    <div className="grid gap-3">
      <Skeleton className="h-4 w-16" />
      <div className="grid gap-2 sm:grid-cols-3">
        <Skeleton className={height} />
        <Skeleton className={height} />
        <Skeleton className={height} />
      </div>
    </div>
  );
}
/** 和 `TournamentFields` 逐段对应，读出来时弹窗不跳。 */
function FieldsSkeleton({ chronicle }: { chronicle: boolean }) {
  return (
    <div className="grid gap-4">
      <FieldSkeleton />
      <FieldSkeleton height="h-36" />
      <RowSkeleton />
      <RowSkeleton />
      <div className="grid gap-4 sm:grid-cols-2">
        <FieldSkeleton />
        <FieldSkeleton />
      </div>
      {chronicle ? (
        <Skeleton className="h-4 w-full" />
      ) : (
        <div className="grid gap-4 border-t pt-4">
          <ChoicesSkeleton height="h-20" />
          <RowSkeleton />
          <RowSkeleton />
        </div>
      )}
      <div className="border-t pt-4">
        <ChoicesSkeleton height="h-20 sm:h-28" />
      </div>
    </div>
  );
}

function EditDialog({ tournament, onClose }: { tournament: AdminTournament; onClose: () => void }) {
  const query = useAdminQuery(adminQueries.tournament(tournament.id), "赛事没有读出来");
  const action = useAdminAction();
  const { data } = query;
  const [edit, setEdit] = useState<{ base: AdminTournamentDetail; draft: Draft } | null>(null);
  const dirty = edit !== null && JSON.stringify(edit.draft) !== JSON.stringify(draftOf(edit.base));
  // 没动过就跟着最新的走；动过以后留着自己填的，由下面的提示决定要不要换。
  if (data && data !== edit?.base && !dirty) setEdit({ base: data, draft: draftOf(data) });
  const behind = dirty && data !== null && data.revision !== edit.base.revision;
  const ready = edit && readyDraft(edit.draft);

  const save = async () => {
    if (!edit || !ready) return;
    const { id, revision } = edit.base;
    const saved = await action.run(
      "save",
      () => adminWrites.updateTournament({ tournamentId: id, revision, ...ready }),
      "没有保存成功，请稍后重试"
    );
    if (saved) onClose();
    // 多半是别处刚改过：读一份最新的，才换得过去。
    else query.reload();
  };
  const latest = () => {
    if (!data) return;
    action.clearError();
    setEdit({ base: data, draft: draftOf(data) });
  };
  return (
    <AdminFormDialog
      title={tournament.title}
      description={factsOf(data ?? tournament, data)}
      busy={action.busy !== null}
      error={action.error ?? (edit && problemOf(edit.draft))}
      submitLabel="保存"
      submitDisabled={!dirty || behind || !ready}
      onClose={onClose}
      onSubmit={() => void save()}
    >
      <PageLinks tournament={tournament} />
      <QueryState
        query={query}
        skeleton={<FieldsSkeleton chronicle={tournament.chronicle !== null} />}
      />
      {edit ? (
        <>
          {behind ? (
            <div
              role="status"
              className="flex flex-wrap items-center gap-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm"
            >
              <span className="min-w-0 flex-1">赛事页那边刚改过，换成最新的才能接着改。</span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={action.busy !== null}
                onClick={latest}
              >
                换成最新的
              </Button>
            </div>
          ) : null}
          <TournamentFields
            draft={edit.draft}
            busy={action.busy !== null}
            chronicle={tournament.chronicle}
            onChange={(draft) => setEdit({ base: edit.base, draft })}
          />
        </>
      ) : null}
      <RemoveTournament
        tournament={tournament}
        disabled={action.busy !== null}
        onRemoved={onClose}
      />
    </AdminFormDialog>
  );
}

// ---------- 新建 ----------

function CreateDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (tournament: AdminTournament) => void;
}) {
  const action = useAdminAction();
  const [draft, setDraft] = useState<Draft>(() => {
    const { id, name, qqNumber, image } = useAccountStore.getState().profile!;
    return {
      info: newTournamentInfo(serverNow()),
      official: true,
      owner: { id, name, qqNumber, image },
    };
  });
  const ready = readyDraft(draft);
  const create = () =>
    action.run(
      "create",
      async () => onCreated(await adminWrites.createTournament(ready!)),
      "没有新建成功，请稍后重试"
    );
  return (
    <AdminFormDialog
      title="新建赛事"
      description="赛制、规则和名单建好以后再排，随时能改。"
      busy={action.busy !== null}
      error={action.error ?? problemOf(draft)}
      submitLabel="新建"
      submitDisabled={!ready}
      onClose={onClose}
      onSubmit={() => void create()}
    >
      <TournamentFields draft={draft} busy={action.busy !== null} onChange={setDraft} />
    </AdminFormDialog>
  );
}

/** 新建与修改共用一套字段；`tournament` 为空就是新建，建好了接着停在它的详情上。 */
export function TournamentDialog({
  tournament,
  onClose,
}: {
  tournament: AdminTournament | null;
  onClose: () => void;
}) {
  const [created, setCreated] = useState<AdminTournament | null>(null);
  const shown = tournament ?? created;
  return shown ? (
    <EditDialog tournament={shown} onClose={onClose} />
  ) : (
    <CreateDialog onClose={onClose} onCreated={setCreated} />
  );
}
