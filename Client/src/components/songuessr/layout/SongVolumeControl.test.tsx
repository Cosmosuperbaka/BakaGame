import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canDecodeQuality } from "@/lib/SongAudioQuality";
import { stubMatchMedia } from "@/test/MatchMedia";
import { SongVolumeControl } from "./SongVolumeControl";

// jsdom 的 canPlayType 一律回空串：解码能力由用例自己定。
vi.mock("@/lib/SongAudioQuality", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/SongAudioQuality")>()),
  canDecodeQuality: vi.fn(() => true),
}));

beforeEach(() => vi.mocked(canDecodeQuality).mockReturnValue(true));

afterEach(() => vi.unstubAllGlobals());

it("窄屏由图标按钮弹出音量滑块，弹出层里照常调节音量", async () => {
  const user = userEvent.setup();
  stubMatchMedia(false);
  const onVolumeChange = vi.fn();
  render(<SongVolumeControl volume={0.5} onVolumeChange={onVolumeChange} />);
  await user.click(screen.getByRole("button", { name: "调节音量" }));
  const panel = await screen.findByRole("dialog", { name: "播放音量" });
  within(panel).getByRole("slider", { name: "播放音量" }).focus();
  await user.keyboard("{ArrowRight}");
  expect(onVolumeChange).toHaveBeenCalledWith(0.51);
});

it("视口放大到 sm 时收起弹出层", async () => {
  const user = userEvent.setup();
  const media = stubMatchMedia(false);
  render(<SongVolumeControl volume={0.5} onVolumeChange={vi.fn()} />);
  await user.click(screen.getByRole("button", { name: "调节音量" }));
  expect(await screen.findByRole("dialog", { name: "播放音量" })).toBeInTheDocument();
  expect(media.queries).toContain("(min-width: 40rem)");
  act(() => media.crossBreakpoint(true));
  await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
});

it("点图标静音，再点恢复到静音前的音量；拖到 0 后恢复到最近一次可听的音量", async () => {
  const user = userEvent.setup();
  stubMatchMedia(true);
  const onVolumeChange = vi.fn();
  const view = render(<SongVolumeControl volume={0.4} onVolumeChange={onVolumeChange} />);
  await user.click(screen.getByRole("button", { name: "静音" }));
  expect(onVolumeChange).toHaveBeenLastCalledWith(0);
  view.rerender(<SongVolumeControl volume={0} onVolumeChange={onVolumeChange} />);
  expect(screen.getByRole("button", { name: "取消静音" })).toHaveAttribute("aria-pressed", "true");
  await user.click(screen.getByRole("button", { name: "取消静音" }));
  expect(onVolumeChange).toHaveBeenLastCalledWith(0.4);
});

it("进房时就是静音，取消静音回到默认音量", async () => {
  const user = userEvent.setup();
  stubMatchMedia(true);
  const onVolumeChange = vi.fn();
  render(<SongVolumeControl volume={0} onVolumeChange={onVolumeChange} />);
  await user.click(screen.getByRole("button", { name: "取消静音" }));
  expect(onVolumeChange).toHaveBeenLastCalledWith(0.65);
});

it("点读数原地换成输入框，回车提交百分比、越界夹住，Esc 放弃", async () => {
  const user = userEvent.setup();
  stubMatchMedia(true);
  const onVolumeChange = vi.fn();
  render(<SongVolumeControl volume={0.26} onVolumeChange={onVolumeChange} />);
  await user.click(screen.getByRole("button", { name: "音量 26%，点击输入" }));
  const input = screen.getByRole("textbox", { name: "输入音量百分比" });
  expect(input).toHaveValue("26");
  await user.clear(input);
  await user.type(input, "80{Enter}");
  expect(onVolumeChange).toHaveBeenLastCalledWith(0.8);
  expect(screen.queryByRole("textbox", { name: "输入音量百分比" })).not.toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: /点击输入/ }));
  await user.clear(screen.getByRole("textbox", { name: "输入音量百分比" }));
  await user.type(screen.getByRole("textbox", { name: "输入音量百分比" }), "250{Enter}");
  expect(onVolumeChange).toHaveBeenLastCalledWith(1);

  onVolumeChange.mockClear();
  await user.click(screen.getByRole("button", { name: /点击输入/ }));
  await user.type(screen.getByRole("textbox", { name: "输入音量百分比" }), "5{Escape}");
  expect(onVolumeChange).not.toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: "输入音量百分比" })).not.toBeInTheDocument();
});

it("读数按钮展示真实数值，无多余占位与字符", () => {
  stubMatchMedia(true);
  render(<SongVolumeControl volume={0.07} onVolumeChange={vi.fn()} />);
  const readout = screen.getByRole("button", { name: "音量 7%，点击输入" });
  expect(readout).toHaveTextContent(/^7$/);
});

it("所有整十音量（0–100）读数与无障本文本均精准匹配，绝不出现整十少 10 偏差", () => {
  stubMatchMedia(true);
  const tens = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
  for (const t of tens) {
    const { unmount } = render(<SongVolumeControl volume={t / 100} onVolumeChange={vi.fn()} />);
    const readout = screen.getByRole("button", { name: `音量 ${t}%，点击输入` });
    expect(readout).toHaveTextContent(new RegExp(`^${t}$`));
    unmount();
  }
});

it("点击静音开关时平滑过渡音量显示值，手动交互时立即响应", async () => {
  const user = userEvent.setup();
  stubMatchMedia(true);
  const onVolumeChange = vi.fn();
  const { rerender } = render(<SongVolumeControl volume={0.65} onVolumeChange={onVolumeChange} />);
  const muteBtn = screen.getByRole("button", { name: "静音" });

  await user.click(muteBtn);
  expect(onVolumeChange).toHaveBeenLastCalledWith(0);
  rerender(<SongVolumeControl volume={0} onVolumeChange={onVolumeChange} />);

  // 动画平滑落定到 0，读数绝不悬留在 1
  await waitFor(() => {
    expect(screen.getByRole("slider", { name: "播放音量" })).toHaveAttribute("aria-valuenow", "0");
    const readout = screen.getByRole("button", { name: "音量 0%，点击输入" });
    expect(readout).toHaveTextContent(/^0$/);
  });
});

it("键盘提交或放弃读数输入后，焦点回到读数按钮；点到别处失焦则不抢焦点", async () => {
  const user = userEvent.setup();
  stubMatchMedia(true);
  render(<SongVolumeControl volume={0.26} onVolumeChange={vi.fn()} />);
  const readoutName = "音量 26%，点击输入";

  await user.click(screen.getByRole("button", { name: readoutName }));
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: readoutName })).toHaveFocus();

  await user.keyboard("{Enter}");
  await user.keyboard("{Escape}");
  expect(screen.getByRole("button", { name: readoutName })).toHaveFocus();

  await user.keyboard("{Enter}");
  expect(screen.getByRole("textbox", { name: "输入音量百分比" })).toHaveFocus();
  await user.click(screen.getByRole("button", { name: "静音" }));
  expect(screen.getByRole("button", { name: /^(取消静音|静音)$/ })).toHaveFocus();
});

describe("音质选择", () => {
  const openMenu = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    screen.getByRole("button", { name }).focus();
    await user.keyboard("{Enter}");
    const toggle = await screen.findByRole("button", { name: /^查看全部音质/ });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    return screen.findByRole("radiogroup");
  };

  it("从滑杆展开全部八个档位、规格和整曲大小", async () => {
    const user = userEvent.setup();
    const onQualityChange = vi.fn();
    vi.mocked(canDecodeQuality).mockImplementation(
      (quality) => quality !== "hires" && quality !== "dolby"
    );
    render(
      <SongVolumeControl
        volume={0.5}
        onVolumeChange={vi.fn()}
        audioQuality={{ quality: "auto", onQualityChange }}
      />
    );
    const listbox = await openMenu(user, /^播放音质：自动$/);
    const panel = screen.getByRole("dialog", { name: "播放音质" });
    expect(panel).toHaveTextContent("按 4 分钟估算");
    expect(panel).not.toHaveTextContent(/用出题时取好的默认档|档位越高|杜比全景声|臻音全景声/);
    const menu = within(listbox);
    const options = menu.getAllByRole("radio");
    expect(options).toHaveLength(8);
    for (const [name, spec] of [
      ["自动", "默认档"],
      ["标准", "128 kbps"],
      ["较高", "192 kbps"],
      ["极高", "320 kbps · HQ"],
      ["无损", "FLAC · SQ"],
      ["Hi-Res", "此设备不支持"],
      ["母带", "超清 · 臻品"],
      ["空间音频", "自动择优"],
    ] as const) {
      const item = menu.getByRole("radio", { name });
      expect(item).toHaveAccessibleDescription(new RegExp(`${spec}.*MB`));
      expect(item.closest("label")).toHaveTextContent(/MB/);
    }
    expect(menu.getByRole("radio", { name: "Hi-Res" })).toBeDisabled();
    await user.click(menu.getByRole("radio", { name: "空间音频" }));
    expect(onQualityChange).toHaveBeenCalledWith("spatial");
  });

  it.each([
    {
      state: { kind: "ready", requested: "master", actual: "hires" },
      playing: "Hi-Res",
      reason: "",
    },
    {
      state: { kind: "fallback", requested: "master", reason: "unavailable" },
      playing: "自动",
      reason: "本曲暂无此音质，",
    },
    {
      state: { kind: "fallback", requested: "master", reason: "failed" },
      playing: "自动",
      reason: "切换失败，",
    },
    {
      state: { kind: "fallback", requested: "master", reason: "platform", actual: "lossless" },
      playing: "无损",
      reason: "平台请求失败，",
    },
    {
      state: { kind: "fallback", requested: "master", reason: "unsupported" },
      playing: "自动",
      reason: "设备不支持，",
    },
  ] as const)("临时播放 $playing 时保留母带偏好和勾选", async ({ state, playing, reason }) => {
    const user = userEvent.setup();
    render(
      <SongVolumeControl
        volume={0.5}
        onVolumeChange={vi.fn()}
        audioQuality={{ quality: "master", onQualityChange: vi.fn(), qualityState: state }}
      />
    );
    const name = /^播放音质：母带$/;
    expect(screen.getByRole("button", { name })).toHaveAccessibleDescription(
      `${reason}本曲播放${playing}`
    );
    const menu = within(await openMenu(user, name));
    expect(menu.getByRole("radio", { name: playing })).toHaveAccessibleDescription(/本曲播放/);
    expect(menu.getByRole("radio", { name: "母带" })).toBeChecked();
  });

  it("滑杆支持键盘换档、独立空间音频和首档自动，读数随档位改变", async () => {
    const user = userEvent.setup();
    const change = vi.fn();
    const renderVolume = (quality: "hires" | "master" | "spatial") => (
      <SongVolumeControl
        volume={0.5}
        onVolumeChange={vi.fn()}
        audioQuality={{ quality, onQualityChange: change }}
      />
    );
    const view = render(renderVolume("hires"));
    await user.click(screen.getByRole("button", { name: "播放音质：Hi-Res" }));
    const slider = await screen.findByRole("slider", { name: "音质档位" });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringMatching(/Hi-Res.*24 bit.*45–80 MB/)
    );
    slider.focus();
    await user.keyboard("{ArrowRight}");
    expect(change).toHaveBeenLastCalledWith("master");
    view.rerender(renderVolume("master"));
    const spatial = screen.getByRole("button", { name: "空间音频" });
    expect(spatial.querySelector("svg")).toBeInTheDocument();
    expect(spatial).toHaveTextContent(/^$/);
    await user.click(spatial);
    expect(change).toHaveBeenLastCalledWith("spatial");
    view.rerender(renderVolume("spatial"));
    expect(screen.getByRole("button", { name: "空间音频" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    await user.click(spatial);
    expect(change).toHaveBeenLastCalledWith("master");
    view.rerender(renderVolume("master"));
    slider.focus();
    await user.keyboard("{Home}");
    expect(change).toHaveBeenLastCalledWith("auto");
    expect(screen.queryByRole("button", { name: /撤销/ })).not.toBeInTheDocument();
  });

  it("实际空间制式仍对应唯一的空间音频偏好", async () => {
    const user = userEvent.setup();
    render(
      <SongVolumeControl
        volume={0.5}
        onVolumeChange={vi.fn()}
        audioQuality={{
          quality: "spatial",
          onQualityChange: vi.fn(),
          qualityState: { kind: "ready", requested: "spatial", actual: "vivid" },
        }}
      />
    );
    const menu = within(await openMenu(user, /^播放音质：空间音频$/));
    expect(menu.getByRole("radio", { name: "空间音频" })).toBeChecked();
  });

  it("换档途中胶囊标成忙碌，读屏读到要换去的档", () => {
    render(
      <SongVolumeControl
        volume={0.5}
        onVolumeChange={vi.fn()}
        audioQuality={{
          quality: "hires",
          onQualityChange: vi.fn(),
          qualityState: { kind: "resolving", requested: "hires" },
        }}
      />
    );
    expect(screen.getByRole("button", { name: "播放音质：正在换到Hi-Res" })).toHaveAttribute(
      "aria-busy",
      "true"
    );
  });

  it("窄屏弹出层里音量与音质在同一个胶囊", async () => {
    const user = userEvent.setup();
    stubMatchMedia(false);
    render(
      <SongVolumeControl
        volume={0.5}
        onVolumeChange={vi.fn()}
        audioQuality={{ quality: "exhigh", onQualityChange: vi.fn() }}
      />
    );
    await user.click(screen.getByRole("button", { name: "调节音量与音质" }));
    const panel = await screen.findByRole("dialog", { name: "播放音量与音质" });
    expect(within(panel).getByRole("button", { name: "播放音质：极高" })).toBeInTheDocument();
  });
});
