import { useState } from "react";
import { Users } from "lucide-react";
import type { AdminUser } from "@bakagame/shared";
import { BadgeList } from "@/components/common/BadgeList";
import { PlayerAvatar } from "@/components/common/PlayerAvatar";
import {
  AdminLedger,
  AdminLedgerRow,
  AdminLedgerSkeleton,
  AdminPanelHeader,
  AdminSearchField,
  AdminSegmentedFilter,
  Pager,
  QueryState,
  RowButton,
  SwitchingContent,
} from "@/components/admin/AdminParts";
import { UserDetailDialog } from "@/components/admin/UserDetailDialog";
import { UserFlags } from "@/components/admin/UserFlags";
import { useAdminList, useDebouncedValue } from "@/hooks/UseAdminList";
import { usePanelDialog } from "@/hooks/UsePanelDialog";
import { knownOption, useTabFilters } from "@/hooks/UseTabJump";
import { formatDay } from "@/lib/AdminFormat";
import { ADMIN_PAGE_SIZE, adminQueries } from "@/lib/AdminQueries";

type Group = "all" | "admin" | "banned";

const GROUPS: Array<{ value: Group; label: string }> = [
  { value: "all", label: "全部" },
  { value: "admin", label: "管理员" },
  { value: "banned", label: "封禁中" },
];

/** 接口的角色与封禁是两组独立条件，界面上一次只看一群人。 */
const GROUP_FILTERS = {
  all: {},
  admin: { role: "admin" },
  banned: { banned: true },
} as const;

function UserRow({ user, onOpen }: { user: AdminUser; onOpen: () => void }) {
  return (
    <AdminLedgerRow>
      <div className="flex min-w-0 items-center gap-2.5 max-md:col-span-full">
        <PlayerAvatar name={user.name} image={user.image} className="size-7 text-xs" />
        <RowButton onClick={onOpen} className="truncate">
          {user.name}
        </RowButton>
      </div>
      {/* 窄屏收成一行接在名字下面，宽屏各占一列。 */}
      <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-9.5 md:contents">
        <span className="flex gap-1.5 empty:hidden md:empty:flex">
          <UserFlags user={user} />
        </span>
        {/* 徽章点开就有，窄屏不为它多占一行。 */}
        <span className="flex justify-end max-md:hidden">
          <BadgeList badges={user.badges} />
        </span>
        <span className="text-xs text-muted-foreground max-md:order-first">
          QQ <span className="font-mono">{user.qqNumber}</span>
        </span>
        <span className="text-xs tabular-nums text-muted-foreground max-md:-order-1 md:text-right">
          {formatDay(user.createdAt)}注册
        </span>
      </div>
    </AdminLedgerRow>
  );
}

/** 用户：找到一个人，看看资料，再给徽章、封禁或设为管理员。 */
export function UsersPanel() {
  const [keyword, setKeyword] = useState("");
  const [filters, setFilters] = useTabFilters("users", { group: "all" });
  const group = knownOption(GROUPS, filters.group, "all");
  const detail = usePanelDialog<AdminUser>();
  // 停止输入后再查，连续敲字不逐字请求。
  const query = useDebouncedValue(keyword.trim());
  const list = useAdminList({
    query: adminQueries.users,
    filters: { ...(query ? { query } : {}), ...GROUP_FILTERS[group] },
    limit: ADMIN_PAGE_SIZE,
    fallback: "用户列表没有读出来",
  });
  const { items } = list;
  const filtered = Boolean(query) || group !== "all";
  const emptyText = query
    ? "没有找到这样的用户"
    : group === "banned"
      ? "现在没有被封禁的用户"
      : "还没有用户";

  return (
    <div>
      <AdminPanelHeader title="用户" count={list.count} query={list.query}>
        <AdminSegmentedFilter
          label="看哪些人"
          value={group}
          options={GROUPS}
          onChange={(value) => setFilters({ group: value })}
        />
        <AdminSearchField label="QQ 号或昵称" value={keyword} onChange={setKeyword} />
      </AdminPanelHeader>
      <SwitchingContent query={list.query}>
        <QueryState
          query={list.query}
          empty={!items.length}
          emptyIcon={Users}
          emptyText={emptyText}
          onClearFilters={
            filtered
              ? () => {
                  setKeyword("");
                  setFilters({ group: "all" });
                }
              : undefined
          }
          skeleton={<AdminLedgerSkeleton rows={10} />}
        />
        {items.length ? (
          <AdminLedger
            label="用户"
            columns="minmax(0,1fr) auto auto auto auto"
            className="md:gap-x-6"
          >
            {items.map((user) => (
              <UserRow key={user.id} user={user} onOpen={() => detail.show(user)} />
            ))}
          </AdminLedger>
        ) : null}
      </SwitchingContent>
      <Pager {...list.pager} />
      <UserDetailDialog key={detail.key} user={detail.value} onClose={detail.close} />
    </div>
  );
}
