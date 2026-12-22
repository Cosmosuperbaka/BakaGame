import { admin, renderPanel } from "@/test/AdminKit";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import type { AdminRuntimeSetting } from "@bakagame/shared";
import { RuntimeSettingsPanel } from "./RuntimeSettingsPanel";

/** 每个旋钮给一种典型状态：跟随缺省、库内覆盖、布尔项、没有环境变量的模式开关。 */
const runtimeSettings: AdminRuntimeSetting[] = [
  {
    key: "clientMinDesktopVersion",
    title: "桌面壳最低准入版本",
    note: "低于该版本的桌面壳不能进反作弊房。",
    envVar: "CLIENT_MIN_DESKTOP_VERSION",
    kind: "version",
    defaultValue: "0.1.1",
    storedValue: null,
    effectiveValue: "0.1.1",
    updatedAt: null,
    updatedBy: null,
  },
  {
    key: "clientMinMobileVersion",
    title: "移动壳最低准入版本",
    note: "同桌面项，作用于移动壳。",
    envVar: "CLIENT_MIN_MOBILE_VERSION",
    kind: "version",
    defaultValue: "",
    storedValue: "0.2.0",
    effectiveValue: "0.2.0",
    updatedAt: "2026-10-18T10:05:00.000Z",
    updatedBy: "Alice",
  },
  {
    key: "enableGeneralUnblock",
    title: "网易云全局解灰",
    note: "关闭后受限曲目不再换取完整音频。",
    envVar: "ENABLE_GENERAL_UNBLOCK",
    kind: "boolean",
    defaultValue: "true",
    storedValue: null,
    effectiveValue: "true",
    updatedAt: null,
    updatedBy: null,
  },
  {
    key: "enableFakerEntry",
    title: "谁是卧底",
    note: "临时关闭后首页入口置灰并标注「暂时关闭」，不能新开房间。",
    envVar: null,
    kind: "boolean",
    defaultValue: "true",
    storedValue: "false",
    effectiveValue: "false",
    updatedAt: "2026-11-07T10:05:00.000Z",
    updatedBy: "Alice",
  },
];

beforeEach(() => {
  admin.settings.list.mockResolvedValue({ items: runtimeSettings });
  admin.settings.set.mockResolvedValue({ items: runtimeSettings });
});

describe("运行期旋钮", () => {
  it("三行给出生效值、取值来源与环境变量缺省", async () => {
    renderPanel(<RuntimeSettingsPanel />);
    const table = await screen.findByRole("table", { name: "运行期旋钮" });
    const rows = within(table).getAllByRole("row");
    const [, desktop, mobile, unblock] = rows;
    const cells = (row: HTMLElement) => within(row).getAllByRole("cell");
    // 没有覆盖时，生效值就是环境变量缺省。
    expect(cells(desktop)[1]).toHaveTextContent("0.1.1");
    expect(cells(desktop)[2]).toHaveTextContent("环境变量缺省");
    // 移动壳：库内 0.2.0 盖过「不设门槛」的环境变量缺省，并写明谁改的。
    expect(cells(mobile)[1]).toHaveTextContent("0.2.0");
    expect(cells(mobile)[2]).toHaveTextContent("库内覆盖");
    expect(cells(mobile)[3]).toHaveTextContent("不设门槛");
    expect(cells(mobile)[4]).toHaveTextContent("Alice");
    // 布尔项只显示开/关，true 与 false 不露给管理员。
    expect(cells(unblock)[1]).toHaveTextContent("开");
    expect(unblock).not.toHaveTextContent("true");
  });

  it("模式开关没有环境变量，缺省一栏只写开，弹窗不提环境变量", async () => {
    const events = renderPanel(<RuntimeSettingsPanel />);
    const table = await screen.findByRole("table", { name: "运行期旋钮" });
    const faker = within(table).getAllByRole("row")[4];
    const cells = within(faker).getAllByRole("cell");
    expect(cells[1]).toHaveTextContent("关");
    expect(cells[2]).toHaveTextContent("库内覆盖");
    expect(cells[3]).toHaveTextContent(/^开$/);

    await events.click(within(faker).getByRole("button", { name: "修改" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("缺省为开，没有对应的环境变量");
    expect(dialog).not.toHaveTextContent("null");
    expect(within(dialog).getByRole("switch", { name: "谁是卧底" })).not.toBeChecked();
  });

  it("改版本门槛写回服务端：失败留在弹窗内，成功后直接显示回执里的新值，不重读", async () => {
    const saved = runtimeSettings.map((item) =>
      item.key === "clientMinDesktopVersion"
        ? { ...item, storedValue: "0.3.0", effectiveValue: "0.3.0", updatedBy: "Alice" }
        : item
    );
    admin.settings.set.mockRejectedValueOnce(new Error("boom")).mockResolvedValue({ items: saved });
    const events = renderPanel(<RuntimeSettingsPanel />);
    const table = await screen.findByRole("table", { name: "运行期旋钮" });
    await events.click(within(table).getAllByRole("button", { name: "修改" })[0]);

    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByLabelText("桌面壳最低准入版本");
    expect(input).toHaveValue("0.1.1");
    await events.clear(input);
    await events.type(input, "0.3.0");
    await events.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(await within(dialog).findByText("保存失败，请稍后重试")).toBeInTheDocument();
    // 弹窗开着时底下的表格对读屏隐藏。
    expect(within(table).getAllByRole("row", { hidden: true })[1]).not.toHaveTextContent("0.3.0");

    await events.click(within(dialog).getByRole("button", { name: "保存" }));
    expect(admin.settings.set).toHaveBeenCalledWith({
      key: "clientMinDesktopVersion",
      value: "0.3.0",
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(within(table).getAllByRole("row")[1]).toHaveTextContent("0.3.0");
    expect(admin.settings.list).toHaveBeenCalledTimes(1);
  });
});
