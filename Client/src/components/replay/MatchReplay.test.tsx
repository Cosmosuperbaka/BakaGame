import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { GameId } from "@bakagame/shared";
import { matchReplay, songReplayAudio } from "@/stories/fixtures/Replay";
import { stubMatchMedia } from "@/test/MatchMedia";
import { stubMediaPlayback } from "@/test/Media";
import type { ReplayStart } from "@/hooks/UseReplayPlayer";
import { MatchReplay } from "./MatchReplay";
import { loadReplayKit } from "./ReplayKits";

const read = vi.hoisted(() => vi.fn());
const songAudio = vi.hoisted(() => vi.fn());
vi.mock("@/lib/Api", async (actual) => ({
  ...(await actual<typeof import("@/lib/Api")>()),
  api: {
    replays: { round: read, songAudio, characterImage: vi.fn(async () => ({ imageUrl: null })) },
  },
}));

const paused = { playing: false } satisfies ReplayStart;

const lengthOf = async (game: GameId, chapter: number) =>
  (await loadReplayKit(game)).build(matchReplay(game).rounds[chapter]).moments.length;

async function open(game: GameId, start: ReplayStart = paused) {
  const { replay, rounds } = matchReplay(game);
  read.mockImplementation(async ({ number }: { number: number }) => rounds[number - 1]);
  const kit = await loadReplayKit(game);
  const onLeave = vi.fn();
  render(<MatchReplay replay={replay} kit={kit} start={start} onLeave={onLeave} />);
  await waitFor(() =>
    expect(screen.getByRole("slider", { name: "回放进度" })).not.toHaveAttribute(
      "aria-disabled",
      "true"
    )
  );
  return { onLeave };
}

const stage = () => document.querySelector("main")!.textContent;
const press = (key: string, options = {}) => fireEvent.keyDown(document.body, { key, ...options });

let media: ReturnType<typeof stubMediaPlayback>;
beforeEach(() => {
  stubMatchMedia(true);
  media = stubMediaPlayback();
  read.mockReset();
  songAudio.mockReset().mockResolvedValue(songReplayAudio());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("放映条", () => {
  it.each([
    ["faker", "白板胜利"],
    ["song", "答案揭晓"],
    ["cee", "答案揭晓"],
  ] as const)("%s：拖到末尾与一步步走到末尾是同一幅画面", async (game, ending) => {
    // 逐步的画面由推导库的测试从头对到尾，这里只走末尾一段，看外壳有没有留下上一步的东西。
    const count = await lengthOf(game, 1);
    await open(game, { ...paused, chapter: 1, step: count - 6 });
    await waitFor(() => expect(screen.queryByText("正在读取记录")).toBeNull());
    for (let step = count - 6; step < count; step += 1) press("ArrowRight");
    await screen.findByRole("heading", { name: ending });
    const walked = stage();
    press("Home");
    await waitFor(() => expect(screen.queryByRole("heading", { name: ending })).toBeNull());
    press("End");
    await waitFor(() => expect(stage()).toBe(walked));
  });

  it("空格播放与暂停，左右逐步，Shift 加左右换回合", async () => {
    await open("song");
    press(" ");
    expect(screen.getByRole("button", { name: "暂停" })).toBeInTheDocument();
    press(" ");
    expect(screen.getByRole("button", { name: "播放" })).toBeInTheDocument();
    press("ArrowRight");
    const readout = screen
      .getAllByRole("status")
      .find((node) => node.textContent?.includes("开始听歌猜曲"));
    expect(readout).toBeDefined();
    press("ArrowRight", { shiftKey: true });
    expect(screen.getByRole("combobox", { name: "选择轮" })).toHaveTextContent("第 2 轮");
  });

  it("鼠标点过开关后按空格是播放，用键盘走到开关上按空格才归开关", async () => {
    await open("faker");
    const roles = screen.getByRole("button", { name: "看身份" });
    fireEvent.pointerDown(roles);
    act(() => roles.focus());
    fireEvent.click(roles);
    expect(roles).toHaveAttribute("aria-pressed", "true");
    expect(roles).not.toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: " " });
    expect(screen.getByRole("button", { name: "暂停" })).toBeInTheDocument();
    expect(roles).toHaveAttribute("aria-pressed", "true");

    fireEvent.keyDown(document.activeElement!, { key: "Tab" });
    act(() => roles.focus());
    fireEvent.keyDown(roles, { key: " " });
    expect(screen.getByRole("button", { name: "暂停" })).toBeInTheDocument();
    fireEvent.click(roles);
    expect(roles).toHaveFocus();
  });

  it("拨开关时在读数的位置说一句现在是什么意思，走到下一步就让位", async () => {
    await open("faker");
    fireEvent.click(screen.getByRole("button", { name: "看身份" }));
    expect(screen.getByText("看身份：从头就亮着")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "跳过空白" }));
    expect(screen.getByText("按当时的快慢播放")).toBeInTheDocument();
    press("ArrowRight");
    await waitFor(() => expect(screen.queryByText("按当时的快慢播放")).not.toBeInTheDocument());
  });

  it("停在一回合末尾时给出「接着看」", async () => {
    await open("song", { ...paused, step: await lengthOf("song", 0) });
    const next = await screen.findByRole("button", { name: "接着看第 2 轮" });
    expect(screen.queryByRole("button", { name: "留在这里" })).toBeNull();
    fireEvent.click(next);
    expect(screen.getByRole("combobox", { name: "选择轮" })).toHaveTextContent("第 2 轮");
    expect(screen.getByRole("button", { name: "暂停" })).toBeInTheDocument();
  });

  it("没到揭晓时翻看不打断播放；揭晓时滚一下就留在这一回合", async () => {
    await open("song", { step: 1, playing: true });
    fireEvent.wheel(document.querySelector("main")!);
    expect(screen.getByRole("button", { name: "暂停" })).toBeInTheDocument();
    cleanup();

    await open("song", { step: await lengthOf("song", 0), playing: true });
    await waitFor(() => expect(screen.queryByText("正在读取记录")).toBeNull());
    fireEvent.wheel(document.querySelector("main")!);
    expect(await screen.findByRole("button", { name: "接着看第 2 轮" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "暂停" })).toBeNull();
  });

  it("在下拉框里按键归下拉框，不会顺手翻动放映", async () => {
    await open("song");
    const speed = screen.getByRole("combobox", { name: "播放速度" });
    fireEvent.keyDown(speed, { key: "End" });
    expect(screen.getByRole("button", { name: "上一步" })).toBeDisabled();
  });
});

describe("猜歌的声音", () => {
  const audio = () => document.querySelector("audio")!;

  it("题目卡顶上写着放的是哪一段，揭晓后换成副歌", async () => {
    await open("song", { ...paused, step: 1 });
    expect(await screen.findByRole("heading", { name: "音乐片段" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "接着放" })).toBeInTheDocument();
    expect(audio().currentTime).toBe(69);
    press("End");
    expect(await screen.findByRole("heading", { name: "副歌" })).toBeInTheDocument();
    expect(audio().currentTime).toBe(60);
    expect(media.play).not.toHaveBeenCalled();
  });

  it("早先的记录没有片段，说明放的是副歌", async () => {
    songAudio.mockResolvedValue(songReplayAudio({ clip: null }));
    await open("song", { ...paused, step: 1 });
    expect(
      await screen.findByRole("heading", { name: "副歌 · 当时的片段没有记录" })
    ).toBeInTheDocument();
  });

  it("跟着放映走停；放映停着也能单独听", async () => {
    await open("song", { step: 1, playing: true });
    await waitFor(() => expect(media.play).toHaveBeenCalledTimes(1));
    fireEvent.playing(audio());
    press(" ");
    fireEvent.click(await screen.findByRole("button", { name: "接着放" }));
    expect(media.play).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: "播放" })).toBeInTheDocument();
  });

  it("在揭晓页翻看停下的是倒数，歌接着放", async () => {
    await open("song", { step: await lengthOf("song", 0), playing: true });
    await waitFor(() => expect(media.play).toHaveBeenCalledTimes(1));
    media.pause.mockClear();
    fireEvent.wheel(document.querySelector("main")!);
    expect(await screen.findByRole("button", { name: "接着看第 2 轮" })).toBeInTheDocument();
    expect(media.pause).not.toHaveBeenCalled();
  });

  it("取不到歌时画面照走，题目卡上给重试", async () => {
    songAudio.mockRejectedValue(new TypeError("Failed to fetch"));
    await open("song", { ...paused, step: 1 });
    const retry = await screen.findByRole("button", { name: "加载失败，重试" });
    press("End");
    expect(await screen.findByRole("heading", { name: "答案揭晓" })).toBeInTheDocument();
    press("Home");
    press("ArrowRight");
    songAudio.mockResolvedValue(songReplayAudio());
    fireEvent.click(await screen.findByRole("button", { name: "加载失败，重试" }));
    expect(await screen.findByRole("button", { name: "接着放" })).toBeInTheDocument();
    expect(retry).not.toBeInTheDocument();
  });
});

describe("按回合取内容", () => {
  it("只取眼前与相邻的回合；取不到时停在开场说明，点重试接着看", async () => {
    const { replay, rounds } = matchReplay("cee");
    const kit = await loadReplayKit("cee");
    read.mockRejectedValue(new Error("network"));
    render(<MatchReplay replay={replay} kit={kit} start={paused} onLeave={() => {}} />);
    const alert = await screen.findByRole("alert");
    expect(read.mock.calls.map(([input]) => input.number)).toEqual([1, 2]);
    read.mockImplementation(async ({ number }: { number: number }) => rounds[number - 1]);
    fireEvent.click(within(alert).getByRole("button", { name: "再试一次" }));
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    press("ArrowRight");
    expect(await screen.findByText("这是哪位角色？")).toBeInTheDocument();
  });

  it("离开时作废还没回来的请求", async () => {
    const { replay } = matchReplay("cee");
    const kit = await loadReplayKit("cee");
    read.mockReturnValue(new Promise(() => {}));
    const view = render(
      <MatchReplay replay={replay} kit={kit} start={paused} onLeave={() => {}} />
    );
    const signal = read.mock.calls[0][1].signal as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
  });
});

describe("不剧透", () => {
  it("猜中了也先不说是谁，打开「看答案」才摆出来", async () => {
    await open("cee", { ...paused, chapter: 1, step: (await lengthOf("cee", 1)) - 1 });
    expect(await screen.findByText(/次猜中了，是谁等揭晓再看/)).toBeInTheDocument();
    expect(stage()).not.toContain("伊地知虹夏");
    fireEvent.click(screen.getByRole("button", { name: "看答案" }));
    await waitFor(() => expect(stage()).toContain("伊地知虹夏"));
  });
});
