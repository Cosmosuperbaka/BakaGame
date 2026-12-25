import { admin, renderPanel } from "@/test/AdminKit";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { AdminRuntimeSetting } from "@bakagame/shared";
import { LONG_NAME, runtimeSetting } from "@/stories/fixtures/Admin";
import { RuntimeSettingsPanel } from "./RuntimeSettingsPanel";

const settings: AdminRuntimeSetting[] = [
  runtimeSetting("clientMinDesktopVersion", {
    kind: "version",
    envVar: "CLIENT_MIN_DESKTOP_VERSION",
    defaultValue: "0.1.1",
    effectiveValue: "0.1.1",
  }),
  runtimeSetting("clientMinMobileVersion", {
    kind: "version",
    envVar: "CLIENT_MIN_MOBILE_VERSION",
    defaultValue: "",
    storedValue: "0.2.0",
    effectiveValue: "0.2.0",
    updatedAt: "2026-10-18T10:05:00.000Z",
    updatedBy: LONG_NAME,
  }),
  runtimeSetting("enableGeneralUnblock", { envVar: "ENABLE_GENERAL_UNBLOCK" }),
  runtimeSetting("enableFakerEntry", {
    storedValue: "false",
    effectiveValue: "false",
    updatedAt: "2026-11-07T10:05:00.000Z",
    updatedBy: "Alice",
  }),
];

/** 服务端回执：整份列表，其中一项换成改过之后的样子。 */
const receipt = (key: AdminRuntimeSetting["key"], value: string) => ({
  items: settings.map((item) =>
    item.key === key
      ? { ...item, storedValue: value, effectiveValue: value, updatedBy: "Alice" }
      : item
  ),
});

const rowOf = (title: string) => {
  const row = screen.getByText(title).closest("li");
  if (!row) throw new Error(`没有「${title}」这一行`);
  return within(row);
};

beforeEach(() => {
  admin.settings.list.mockResolvedValue({ items: settings });
});

describe("功能开关", () => {
  it("按用途分组，只写名字与现在的状态，不露存储里的写法", async () => {
    renderPanel(<RuntimeSettingsPanel />);
    const entry = within(await screen.findByRole("region", { name: "玩法入口" }));
    expect(entry.getByRole("switch", { name: "谁是卧底" })).not.toBeChecked();
    const music = within(screen.getByRole("region", { name: "音乐来源" }));
    expect(music.getByRole("switch", { name: "网易云受限歌曲" })).toBeChecked();
    expect(rowOf("桌面客户端").getByText("0.1.1 以上")).toBeInTheDocument();
    // 没有成员的分组整组不出现。
    expect(screen.queryByRole("region", { name: "测试" })).toBeNull();
    expect(document.body).not.toHaveTextContent(/true|false|CLIENT_MIN|ENABLE_/);
  });

  it("玩法入口的后果在组名下说一次；排位赛与锦标赛只关入口，说明跟在自己名字下面", async () => {
    admin.settings.list.mockResolvedValue({
      items: [
        ...settings,
        runtimeSetting("enableCeeRankedEntry", { envVar: "ENABLE_CEE_RANKED_ENTRY" }),
        runtimeSetting("enableCeeTournamentEntry"),
      ],
    });
    renderPanel(<RuntimeSettingsPanel />);
    const entry = within(await screen.findByRole("region", { name: "玩法入口" }));
    expect(
      entry.getByText("关掉后首页入口变灰，也不能再开新的；正在玩的不受影响。")
    ).toBeInTheDocument();
    expect(rowOf("谁是卧底").queryByText(/首页入口变灰/)).toBeNull();
    expect(rowOf("那个游戏排位赛").getByText(/只关入口/)).toBeInTheDocument();
    expect(rowOf("那个游戏锦标赛").getByText(/只关入口/)).toBeInTheDocument();
  });

  it("改动的人名字顶满时也写全，修改按钮照常可用", async () => {
    const events = renderPanel(<RuntimeSettingsPanel />);
    await screen.findByText("手机客户端");
    const row = rowOf("手机客户端");
    expect(row.getByText(LONG_NAME).parentElement).toHaveTextContent(
      new RegExp(`由 ${LONG_NAME} 修改$`)
    );
    await events.click(row.getByRole("button", { name: "修改手机客户端最低版本" }));
    expect(await screen.findByRole("dialog", { name: "手机客户端最低版本" })).toBeInTheDocument();
  });

  it("拨开关先问一遍：取消什么都不发，确认后按回执显示，不重读", async () => {
    admin.settings.set.mockResolvedValue(receipt("enableGeneralUnblock", "false"));
    const events = renderPanel(<RuntimeSettingsPanel />);
    const toggle = await screen.findByRole("switch", { name: "网易云受限歌曲" });

    await events.click(toggle);
    let dialog = await screen.findByRole("dialog", { name: "关掉网易云受限歌曲？" });
    await events.click(within(dialog).getByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(admin.settings.set).not.toHaveBeenCalled();
    expect(toggle).toBeChecked();

    await events.click(toggle);
    dialog = await screen.findByRole("dialog", { name: "关掉网易云受限歌曲？" });
    await events.click(within(dialog).getByRole("button", { name: "关掉" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(admin.settings.set).toHaveBeenCalledExactlyOnceWith({
      key: "enableGeneralUnblock",
      value: "false",
    });
    expect(toggle).not.toBeChecked();
    expect(admin.settings.list).toHaveBeenCalledTimes(1);
  });

  it("没关成时原因留在确认框里，开关不动", async () => {
    admin.settings.set.mockRejectedValue(new Error("boom"));
    const events = renderPanel(<RuntimeSettingsPanel />);
    const toggle = await screen.findByRole("switch", { name: "谁是卧底" });
    await events.click(toggle);
    const dialog = await screen.findByRole("dialog", { name: "打开谁是卧底？" });
    await events.click(within(dialog).getByRole("button", { name: "打开" }));
    expect(await within(dialog).findByText("没有打开成功，请稍后重试")).toBeInTheDocument();
    expect(toggle).not.toBeChecked();
  });

  it("改最低版本：失败留在弹窗里，成功后按回执显示，不重读", async () => {
    admin.settings.set
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(receipt("clientMinDesktopVersion", "0.3.0"));
    const events = renderPanel(<RuntimeSettingsPanel />);
    await events.click(await screen.findByRole("button", { name: "修改桌面客户端最低版本" }));

    const dialog = await screen.findByRole("dialog", { name: "桌面客户端最低版本" });
    const input = within(dialog).getByLabelText("最低版本");
    expect(input).toHaveValue("0.1.1");
    await events.clear(input);
    await events.type(input, "0.3.0");
    await events.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(await within(dialog).findByText("没有保存成功，请稍后重试")).toBeInTheDocument();
    expect(rowOf("桌面客户端").getByText("0.1.1 以上")).toBeInTheDocument();

    await events.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(admin.settings.set).toHaveBeenLastCalledWith({
      key: "clientMinDesktopVersion",
      value: "0.3.0",
    });
    expect(rowOf("桌面客户端").getByText("0.3.0 以上")).toBeInTheDocument();
    expect(admin.settings.list).toHaveBeenCalledTimes(1);
  });

  it("清空版本就是不限制；恢复默认只填回输入框，保存后才发出", async () => {
    admin.settings.set.mockResolvedValue(receipt("clientMinMobileVersion", ""));
    const events = renderPanel(<RuntimeSettingsPanel />);
    await events.click(await screen.findByRole("button", { name: "修改手机客户端最低版本" }));
    const dialog = await screen.findByRole("dialog");
    await events.click(within(dialog).getByRole("button", { name: "恢复默认" }));
    expect(within(dialog).getByLabelText("最低版本")).toHaveValue("");
    expect(admin.settings.set).not.toHaveBeenCalled();
    await events.click(within(dialog).getByRole("button", { name: "保存" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(admin.settings.set).toHaveBeenCalledExactlyOnceWith({
      key: "clientMinMobileVersion",
      value: "",
    });
    expect(rowOf("手机客户端").getByText("不限制")).toBeInTheDocument();
  });

  it("之前存的值读不懂时说清现在按默认执行", async () => {
    admin.settings.list.mockResolvedValue({
      items: [
        runtimeSetting("clientMinDesktopVersion", {
          kind: "version",
          defaultValue: "0.1.1",
          storedValue: "abc",
          effectiveValue: "0.1.1",
          updatedAt: "2026-10-18T10:05:00.000Z",
        }),
      ],
    });
    renderPanel(<RuntimeSettingsPanel />);
    expect(await screen.findByText("之前保存的值读不懂，现在按默认执行")).toBeInTheDocument();
    expect(rowOf("桌面客户端").getByText("0.1.1 以上")).toBeInTheDocument();
  });
});
