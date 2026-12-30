import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { configureBangumiImages } from "@/lib/BangumiImages";
import { recordClientMetric } from "@/lib/Sentry";
import { deferred } from "@/test/Deferred";
import { BangumiImage } from "./BangumiImage";

vi.mock("@/lib/Sentry", () => ({ recordClientMetric: vi.fn() }));

const sources = { mirror: "https://img.example.com", official: "https://original.example.com" };
const path = "/r/400/pic/crt/l/aa/bb/123.jpg?x=1&v=2#square";
const photo = (src = sources.mirror + path) => (
  <BangumiImage src={src} fallback={<span>缺图</span>} className="thumb" />
);
const image = () => screen.getByRole("presentation");
const reply = () => new Response("image", { headers: { "content-type": "image/webp" } });
const fetchImage = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
const decode = vi.fn(async () => ({ close: vi.fn() }));
const never = () => new Promise<Response>(() => {});
const configure = (pair: typeof sources | undefined) => act(() => configureBangumiImages(pair));
const chosen = async (route: string) => {
  await waitFor(() =>
    expect(recordClientMetric).toHaveBeenCalledWith(
      "bakagame.bangumi.image.selection",
      expect.any(Number),
      { route }
    )
  );
};

beforeEach(() => {
  vi.stubGlobal("fetch", fetchImage);
  vi.stubGlobal("createImageBitmap", decode);
});

afterEach(() => {
  configure(undefined);
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("公开图床测速", () => {
  it("同时起跑、站点重连复用结果，正在等的图跟随先完成两张的来源，保留路径和参数", async () => {
    fetchImage.mockImplementation(async (url) =>
      String(url).startsWith(sources.mirror) ? never() : reply()
    );
    configure(sources);
    configure({ ...sources });
    render(photo());
    expect(image()).toHaveAttribute("src", sources.mirror + path);
    await chosen("official");
    expect(image()).toHaveAttribute("src", sources.official + path);
    configure(sources);
    expect(fetchImage).toHaveBeenCalledTimes(3);
    const calls = fetchImage.mock.calls;
    expect(calls[0]![0].toString().replace(sources.mirror, "")).toBe(
      calls[1]![0].toString().replace(sources.official, "")
    );
    expect(calls[0]![1]?.signal?.aborted).toBe(true);
    for (const [url, init] of calls) {
      expect(String(url)).not.toContain("123.jpg");
      expect(init).toMatchObject({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        redirect: "error",
      });
    }
    expect(decode).toHaveBeenCalledTimes(2);
  });

  it("测完前已经显示的图不重下，切到新图后按新来源加载", async () => {
    fetchImage.mockImplementation(async (url) =>
      String(url).startsWith(sources.mirror) ? reply() : never()
    );
    const view = render(photo(sources.official + path));
    fireEvent.load(image());
    configure(sources);
    await chosen("mirror");
    expect(image()).toHaveAttribute("src", sources.official + path);
    view.rerender(photo(sources.official + "/pic/cover/l/next.jpg"));
    expect(image()).toHaveAttribute("src", sources.mirror + "/pic/cover/l/next.jpg");
  });

  it("首选失败只试备用一次，坏图不循环，换图后仍按实测结果", async () => {
    fetchImage.mockImplementation(async (url) =>
      String(url).startsWith(sources.mirror) ? new Response("bad") : reply()
    );
    configure(sources);
    await chosen("official");
    const view = render(photo());
    expect(image()).toHaveAttribute("src", sources.official + path);
    fireEvent.error(image());
    expect(image()).toHaveAttribute("src", sources.mirror + path);
    fireEvent.error(image());
    expect(screen.getByText("缺图")).toBeInTheDocument();
    view.rerender(photo(sources.mirror + "/pic/crt/g/a.jpg"));
    expect(image()).toHaveAttribute("src", sources.official + "/pic/crt/g/a.jpg");
  });

  it("快回的错误页和解码失败不算赢，双失败保留原地址及单图回退", async () => {
    decode.mockRejectedValueOnce(new Error("bad image"));
    fetchImage.mockImplementation(async (url) =>
      String(url).startsWith(sources.official) ? new Response("not an image") : reply()
    );
    configure(sources);
    await chosen("unavailable");
    render(photo());
    expect(image()).toHaveAttribute("src", sources.mirror + path);
    fireEvent.error(image());
    expect(image()).toHaveAttribute("src", sources.official + path);
  });

  it("未配置、非 HTTPS、带凭据、附加路径及重复来源都不测速", () => {
    for (const mirror of [
      "http://img.example.com",
      "https://me@img.example.com",
      "https://img.example.com/custom",
      sources.official,
    ]) {
      configure({ ...sources, mirror });
    }
    configure(undefined);
    expect(fetchImage).not.toHaveBeenCalled();
    render(photo());
    fireEvent.error(image());
    expect(screen.getByText("缺图")).toBeInTheDocument();
  });

  it("不改其它域名、相似域名、无关路径与本地地址", async () => {
    fetchImage.mockImplementation(async (url) =>
      String(url).startsWith(sources.mirror) ? never() : reply()
    );
    configure(sources);
    await chosen("official");
    const view = render(photo());
    for (const url of [
      sources.mirror + ".example.org" + path,
      sources.mirror + "/api/private",
      "https://other.example.com" + path,
      "/pic/crt/l/x.jpg",
      "data:image/png;base64,AQ==",
    ]) {
      view.rerender(photo(url));
      expect(image()).toHaveAttribute("src", url);
      fireEvent.error(image());
      expect(screen.queryByRole("presentation")).toBeNull();
    }
  });

  it("取消旧测量后迟到结果无效，切网会重新比较", async () => {
    const old = deferred<Response>();
    fetchImage.mockImplementation(() => old.promise);
    configure(sources);
    act(() => {
      window.dispatchEvent(new Event("offline"));
    });
    expect(fetchImage.mock.calls[0]![1]?.signal?.aborted).toBe(true);
    fetchImage.mockImplementation(async (url) =>
      String(url).startsWith(sources.mirror) ? never() : reply()
    );
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await chosen("official");
    await act(async () => {
      old.resolve(reply());
    });
    expect(recordClientMetric).toHaveBeenCalledTimes(1);
    render(photo());
    expect(image()).toHaveAttribute("src", sources.official + path);
  });

  it("不会在后台开始计时，超时取消两路请求，恢复可见后仍可重测", async () => {
    vi.useFakeTimers();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    fetchImage.mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        })
    );
    configure(sources);
    expect(fetchImage).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(5_001);
    expect(fetchImage.mock.calls.every(([, init]) => init?.signal?.aborted)).toBe(true);
    expect(recordClientMetric).toHaveBeenCalledWith(
      "bakagame.bangumi.image.selection",
      expect.any(Number),
      { route: "unavailable" }
    );
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    configure(sources);
    expect(fetchImage).toHaveBeenCalledTimes(4);
  });
});
