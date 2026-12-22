# CEE 私有赛事候选：本地复验

这是 **本地合成数据验收**，不是可开放报名的赛事站。测试另外启动仅绑定本机回环地址的前端和后端，使用临时目录、随机本地端口、模拟 QQ 登录和少量虚构题库。**不要**填真实账号、导入生产数据、把监听地址改为公网，或用现有赛事数据库尝试。正常线上入口、旧预览和已有房间不需要启动、暂停或重启。

## 站点接入边界

赛事接口只在站点显式注入受信任的赛事组合时挂载；默认站点保持原有游戏与账户行为，不对外开放赛事。组合复用现有账户服务和来源校验，创建赛事由部署方规定的专门授权决定。报名名册和对局日志必须使用独立存储，并由组合方负责排空后关闭。题库及系列目录只能由受信任的部署方提供；本地合成目录不能用于真实比赛。客户端的独立入口开关也不是授权。未配置任一方时不应开放报名。
## 启动与停止

在候选仓库根目录按照本仓库 `README.md` 安装 Node、pnpm 和 Bun 依赖（根目录只需运行一次 `pnpm install --frozen-lockfile`）。Chrome 验收另需本机安装 Google Chrome；通过 Playwright 启动独立的无头实例，不使用现有浏览器登录。

先在 `Server/` 验证建赛、批准与名册存储（PowerShell）：

```powershell
Set-Location Server
bun test test/CEEPrivateMatchProvisionService.test.ts test/CEEPrivateMatchProvisionStore.test.ts
$env:CEE_PRIVATE_BROWSER = '1'
try {
  bun test test/CEEPrivateMatchBrowserFixtureSmoke.test.ts
} finally {
  Remove-Item Env:CEE_PRIVATE_BROWSER -ErrorAction SilentlyContinue
}
```

从同一个 `Server/` 目录启动完整报名链与职务的 Chrome 复验：

```powershell
$env:CEE_CHROME_ACCEPTANCE = '1'
try {
  bun test test/CEEPrivateMatchEnrollmentChrome.test.ts test/CEEPrivateMatchStaffChrome.test.ts
} finally {
  Remove-Item Env:CEE_CHROME_ACCEPTANCE -ErrorAction SilentlyContinue
}
```

这两个开关是测试开关，不是产品设置；不设置会跳过对应浏览器测试。正常结束时测试关闭自己启动的 Chrome、前端、后端和临时 SQLite，不会保留长期可访问的 URL。要提前停止就中断本次测试；若是强制终止而未执行清理，只清理由本次测试明确创建的临时目录，**不要**批量删除系统临时目录或关闭所有 Bun/Chrome 进程。无意重用遗留临时数据时无需导入或恢复，可重新执行生成新实例。

## 可验证的边界

- 本地已复跑存储和建赛服务 5 项、94 条断言，并单独启用回环 smoke 5 项、40 条断言，均通过。Chrome 验收是另外一层，不能用 smoke 结果代替；以对应命令当次结果为准。
- 赛前路径覆盖授权建赛、本人申请、名单审批、固定席位、封存后原生房接入及限定职务。样例目录、名单、候选题和登录均为合成测试数据；系列归属审核样例不是可用于正式赛事的完整题库。
- 未在生产环境、真实账号或完整数据上运行；这里也不证明 Linux CI、真实 OBS 采集或线上部署已经通过。
- **完整办赛候选 != 首个拟议上游 PR。** 第一批建议只提交原生增强房默认关闭的独立线索开关，不包含报名、职务、专用赛房、赛制或恢复层。这一候选是分阶段回归的集成验证树，不作为一批提交，也没有推送、开 PR 或合入上游。

## 同一新建赛事的完整 Chrome 用例

从 Server 运行：

```powershell
$env:CEE_CHROME_ACCEPTANCE = '1'
try {
  bun --no-env-file test test/CEEPrivateMatchOfficialChrome.test.ts
} finally {
  Remove-Item Env:CEE_CHROME_ACCEPTANCE -ErrorAction SilentlyContinue
}
```

同一新建赛事使用合成登录，按浏览器操作建赛、报名分席、封存、保存双队规则、原生猜测、暂停重连和正式结算；房主显式公布，本题转播才显示答案。独立服务测试在真正重开同一 SQLite 并换新写入代次后回到本题和比分。该恢复测试不是在 Chrome 中杀系统进程。
