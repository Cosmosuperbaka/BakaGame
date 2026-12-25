import { describe, expect, it } from "vitest";
import { deviceOf } from "./DeviceLabel";

const WEBKIT = "AppleWebKit/537.36 (KHTML, like Gecko)";

describe("设备说明", () => {
  it.each([
    [
      `Mozilla/5.0 (Linux; Android 14; Pixel 8) ${WEBKIT} Chrome/131.0.0.0 Mobile Safari/537.36`,
      "Android 14，Chrome 131",
    ],
    [
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4.1 Mobile/15E148 Safari/604.1",
      "iOS 17.4，Safari 17",
    ],
    [
      "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.6099.119 Mobile/15E148 Safari/604.1",
      "iPadOS 16.6，Chrome 120",
    ],
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
      "macOS，Safari 18",
    ],
    [
      `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0`,
      "Windows，Edge 131",
    ],
    [
      "Mozilla/5.0 (Windows NT 6.1; Win64; x64; rv:115.0) Gecko/20100101 Firefox/115.0",
      "Windows 7，Firefox 115",
    ],
  ])("%s", (userAgent, expected) => {
    expect(deviceOf(userAgent)).toBe(expected);
  });

  it("新版 Chrome 把安卓版本一律写成 10，这个数不照抄", () => {
    expect(
      deviceOf(`Mozilla/5.0 (Linux; Android 10; K) ${WEBKIT} Chrome/131.0.0.0 Mobile Safari/537.36`)
    ).toBe("Android，Chrome 131");
  });

  it("应用内打开的网页写应用名，不写成 Chrome", () => {
    expect(
      deviceOf(
        `Mozilla/5.0 (Linux; Android 13; M2012K11AC) ${WEBKIT} Version/4.0 Chrome/116.0.0.0 Mobile Safari/537.36 MicroMessenger/8.0.47.2560 Language/zh_CN`
      )
    ).toBe("Android 13，微信 8");
    expect(
      deviceOf(
        `Mozilla/5.0 (Linux; Android 12; V2055A) ${WEBKIT} Version/4.0 Chrome/109.0.5414.86 MQQBrowser/6.2 Mobile Safari/537.36 V1_AND_SQ_9.0.8 QQ/9.0.8.14755`
      )
    ).toBe("Android 12，QQ 9");
  });

  it("自家客户端写系统与客户端版本，不写内嵌的浏览器", () => {
    const webview = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${WEBKIT} Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0`;
    const segment = (system: string, type: string) =>
      `${webview} BakaGame/0.2.1 (${system}; x64; ${type}) Game/2.0.3+abc1234`;
    expect(deviceOf(segment("Windows 10.0.26100", "desktop"))).toBe("Windows 11，客户端 0.2.1");
    expect(deviceOf(segment("Windows 10.0.19045", "desktop"))).toBe("Windows 10，客户端 0.2.1");
    expect(deviceOf(segment("Android 15", "mobile"))).toBe("Android 15，客户端 0.2.1");
    expect(deviceOf(segment("macOS unknown", "desktop"))).toBe("macOS，客户端 0.2.1");
  });

  it("什么都认不出时不编", () => {
    expect(deviceOf("curl/8.5.0")).toBeNull();
    expect(deviceOf("")).toBeNull();
  });
});
