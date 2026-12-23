import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { Users } from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import type { AdminQuery } from "@/hooks/UseAdminQuery";
import { LONG_NAME } from "@/stories/fixtures/Admin";
import {
  AdminLedger,
  AdminLedgerRow,
  AdminPanelHeader,
  AdminSearchField,
  AdminSegmentedFilter,
  Pager,
  QueryState,
  RowButton,
  SwitchingContent,
  UserCell,
} from "./AdminParts";

/** 一次读取的状态；故事按需覆盖其中几项。 */
const query = (patch: Partial<AdminQuery<unknown>> = {}): AdminQuery<unknown> => ({
  data: null,
  loading: false,
  refreshing: false,
  switching: false,
  outdated: false,
  error: null,
  updatedAt: 0,
  reload: () => {},
  ...patch,
});

/**
 * 管理后台各面板共用的零件：标题行、筛选、列表、读取状态与分页。
 * 面板本身各接一套后台接口，这里先把共用零件的每种状态单独截图。
 */
const meta = {
  title: "Admin/AdminParts",
  component: AdminPanelHeader,
  args: { title: "用户", query: query() },
  decorators: [
    (Story) => (
      <div className="w-[56rem] max-w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AdminPanelHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

const USERS = [
  { name: "小布丁", qqNumber: "123456789", image: null, admin: true, created: "9 月 1 日" },
  { name: LONG_NAME, qqNumber: "2345678901", image: null, admin: false, created: "10 月 12 日" },
  { name: "路人甲", qqNumber: "345678", image: null, admin: false, created: "昨天" },
];

const ROWS = (
  <AdminLedger label="用户" columns="md:grid-cols-[minmax(0,1fr)_auto_auto_auto]">
    {USERS.map((user) => (
      <AdminLedgerRow key={user.qqNumber}>
        <RowButton onClick={() => {}}>
          <UserCell user={user} />
        </RowButton>
        <span>{user.admin ? <Badge size="xs">管理员</Badge> : null}</span>
        <span className="text-xs text-muted-foreground">{user.created}</span>
        <Button type="button" variant="ghost" size="sm" className="relative">
          下线
        </Button>
      </AdminLedgerRow>
    ))}
  </AdminLedger>
);

function Filters() {
  const [role, setRole] = useState("");
  const [search, setSearch] = useState("");
  return (
    <>
      <AdminSegmentedFilter
        label="身份"
        value={role}
        options={[
          { value: "", label: "全部" },
          { value: "admin", label: "管理员" },
          { value: "banned", label: "封禁中" },
        ]}
        onChange={setRole}
      />
      <AdminSearchField label="QQ 号或昵称" value={search} onChange={setSearch} />
    </>
  );
}

/** 标题行（总数、筛选、主操作、刷新）、整行可点且行内另有按钮的列表、分页。昵称顶满 24 个字。 */
export const WithData: Story = {
  name: "列表有数据",
  render: () => (
    <div>
      <AdminPanelHeader
        title="用户"
        count={1234}
        query={query({ data: USERS, updatedAt: Date.parse("2027-01-01T12:03:00+08:00") })}
        action={<Button size="sm">主要操作</Button>}
      >
        <Filters />
      </AdminPanelHeader>
      {ROWS}
      <Pager offset={20} limit={20} total={1234} onChange={() => {}} />
    </div>
  ),
};

export const Loading: Story = {
  name: "首次加载",
  render: () => (
    <div>
      <AdminPanelHeader title="用户" count={null} query={query({ loading: true })} />
      <QueryState query={query({ loading: true })} />
    </div>
  ),
};

export const Empty: Story = {
  name: "空列表",
  render: () => (
    <div className="grid gap-6">
      <QueryState query={query({ data: [] })} empty emptyIcon={Users} emptyText="还没有用户" />
      <QueryState
        query={query({ data: [] })}
        empty
        emptyIcon={Users}
        emptyText="没有符合条件的用户"
        onClearFilters={() => {}}
      />
    </div>
  ),
};

export const Failed: Story = {
  name: "读取失败",
  render: () => <QueryState query={query({ error: "用户列表没有读出来" })} />,
};

/** 后台刷新失败：手上的内容照常看，只多一行小字说明它是几点的。 */
export const RefreshingFailed: Story = {
  name: "刷新失败，旧数据还在",
  render: () => (
    <div>
      <QueryState
        query={query({
          data: USERS,
          error: "用户列表没有读出来",
          updatedAt: Date.parse("2027-01-01T12:03:00+08:00"),
        })}
      />
      {ROWS}
    </div>
  ),
};

/** 换筛选、翻页：新结果到之前上一批行压暗留着。 */
export const Switching: Story = {
  name: "换筛选时压暗上一批",
  render: () => (
    <SwitchingContent query={query({ data: USERS, refreshing: true, switching: true })}>
      {ROWS}
    </SwitchingContent>
  ),
};
