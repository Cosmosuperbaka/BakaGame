import type { Meta, StoryObj } from "@storybook/react-vite";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import type { AdminQuery } from "@/hooks/UseAdminQuery";
import {
  AdminTable,
  AdminToolbar,
  Pager,
  QueryState,
  RowButton,
  Stat,
  SwitchingContent,
  UserCell,
} from "./AdminParts";

/** 一次读取的状态；故事按需覆盖其中几项。 */
const query = (patch: Partial<AdminQuery<unknown>>): AdminQuery<unknown> => ({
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
 * 管理后台各面板共用的零件：标题行、查询状态、表格、数字卡与分页。
 * 面板本身各接一套后台接口，这里先把共用零件的每种状态单独截图。
 */
const meta = {
  title: "Admin/AdminParts",
  component: AdminToolbar,
  args: { title: "用户" },
  decorators: [
    (Story) => (
      <div className="w-[56rem] max-w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof AdminToolbar>;

export default meta;
type Story = StoryObj<typeof meta>;

const USERS = [
  {
    name: "小布丁",
    qqNumber: "123456789",
    image: null,
    role: "管理员",
    games: 128,
    created: "2026-09-01",
  },
  {
    name: "一个昵称起得非常非常长的玩家",
    qqNumber: "2345678901",
    image: null,
    role: "玩家",
    games: 3,
    created: "2026-10-12",
  },
  {
    name: "路人甲",
    qqNumber: "345678",
    image: null,
    role: "玩家",
    games: 0,
    created: "2026-12-30",
  },
];

/** 标题行 + 数字卡 + 表格（头像昵称、可点名字、角色徽章、右对齐数字）+ 分页。 */
export const TableWithData: Story = {
  name: "表格有数据",
  render: () => (
    <div>
      <AdminToolbar title="用户" count={1234} onReload={() => {}}>
        <Input placeholder="搜索昵称或 QQ 号" className="h-9 w-56" />
      </AdminToolbar>
      <div className="mb-4 grid grid-cols-3 gap-3">
        <Stat label="注册用户" value={1234} detail="近 7 天 +56" />
        <Stat label="今日活跃" value={87} />
        <Stat label="封禁" value={2} />
      </div>
      <AdminTable label="用户列表">
        <thead>
          <tr>
            <th>用户</th>
            <th>角色</th>
            <th className="text-right">对局</th>
            <th>注册于</th>
          </tr>
        </thead>
        <tbody>
          {USERS.map((user) => (
            <tr key={user.qqNumber}>
              <td>
                <RowButton onClick={() => {}}>
                  <UserCell user={user} />
                </RowButton>
              </td>
              <td>
                <Badge variant={user.role === "管理员" ? "secondary" : "outline"} size="xs">
                  {user.role}
                </Badge>
              </td>
              <td className="text-right font-mono tabular-nums">{user.games}</td>
              <td className="font-mono text-xs text-muted-foreground">{user.created}</td>
            </tr>
          ))}
          <tr>
            <td>
              <UserCell user={null} />
            </td>
            <td />
            <td className="text-right font-mono tabular-nums">7</td>
            <td className="font-mono text-xs text-muted-foreground">2026-08-20</td>
          </tr>
        </tbody>
      </AdminTable>
      <Pager offset={20} limit={20} total={1234} onChange={() => {}} />
    </div>
  ),
};

export const Loading: Story = {
  name: "首次加载",
  render: () => (
    <div>
      <AdminToolbar title="用户" count={null} onReload={() => {}} loading />
      <QueryState query={query({ loading: true })} />
    </div>
  ),
};

export const Empty: Story = {
  name: "空列表",
  render: () => (
    <div>
      <AdminToolbar title="反作弊复核" count={0} onReload={() => {}} />
      <QueryState query={query({ data: [] })} empty emptyText="没有待复核的对局" />
    </div>
  ),
};

export const Failed: Story = {
  name: "读取失败",
  render: () => (
    <div>
      <AdminToolbar title="对局" count={null} onReload={() => {}} />
      <QueryState query={query({ error: "对局列表加载失败，请稍后重试" })} />
    </div>
  ),
};

const ROWS = (
  <AdminTable label="对局列表">
    <tbody>
      {USERS.map((user) => (
        <tr key={user.qqNumber}>
          <td>
            <UserCell user={user} />
          </td>
          <td className="text-right font-mono tabular-nums">{user.games}</td>
        </tr>
      ))}
    </tbody>
  </AdminTable>
);

/** 后台刷新失败：手上的内容照常看，只多一行小字说明它是几点的。 */
export const RefreshingFailed: Story = {
  name: "刷新失败，旧数据还在",
  render: () => (
    <div>
      <AdminToolbar title="对局" count={3} onReload={() => {}} />
      <QueryState
        query={query({
          data: USERS,
          error: "对局列表加载失败，请稍后重试",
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
    <div>
      <AdminToolbar title="对局" count={3} onReload={() => {}} loading />
      <SwitchingContent query={query({ data: USERS, refreshing: true, switching: true })}>
        {ROWS}
      </SwitchingContent>
    </div>
  ),
};
