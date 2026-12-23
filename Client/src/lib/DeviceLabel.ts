import { CLIENT_UA_UNKNOWN, parseClientUserAgent } from "@bakagame/shared/values";

/**
 * 把请求里的 user-agent 读成一句给人看的设备说明，如「Android 14，Chrome 131」。
 * 只用来帮站长复现问题：UA 可以随便写，也常被浏览器故意写糊，读不准的部分宁可不写。
 */

/** 靠前的优先：套壳浏览器的 UA 里也带着 Chrome 与 Safari，所以那两个排在最后。 */
const BROWSERS: ReadonlyArray<readonly [name: string, version: RegExp]> = [
  ["微信", /\bMicroMessenger\/(\d+)/],
  ["QQ", /\sQQ\/(\d+)/],
  ["QQ 浏览器", /\bM?QQBrowser\/(\d+)/],
  ["UC 浏览器", /\bUCBrowser\/(\d+)/],
  ["夸克", /\bQuark(?:PC)?\/(\d+)/],
  ["小米浏览器", /\bMiuiBrowser\/(\d+)/],
  ["华为浏览器", /\bHuaweiBrowser\/(\d+)/],
  ["vivo 浏览器", /\bVivoBrowser\/(\d+)/],
  ["OPPO 浏览器", /\bHeyTapBrowser\/(\d+)/],
  ["三星浏览器", /\bSamsungBrowser\/(\d+)/],
  ["Edge", /\bEdg(?:A|iOS)?\/(\d+)/],
  ["Opera", /\bOPR\/(\d+)/],
  ["Firefox", /\b(?:Firefox|FxiOS)\/(\d+)/],
  ["Chrome", /\b(?:Chrome|CriOS)\/(\d+)/],
  ["Safari", /\bVersion\/(\d+)[^ ]* .*Safari\//],
];

const browserOf = (userAgent: string): string | null => {
  for (const [name, version] of BROWSERS) {
    const major = version.exec(userAgent)?.[1];
    if (major) return `${name} ${major}`;
  }
  return null;
};

/** 还分得清的旧系统；10 与 11 在网页里都写成 10.0，不猜。 */
const WINDOWS_NT: Readonly<Record<string, string>> = {
  "6.1": "Windows 7",
  "6.2": "Windows 8",
  "6.3": "Windows 8.1",
};

const systemOf = (userAgent: string): string | null => {
  if (/HarmonyOS|OpenHarmony/.test(userAgent)) return "HarmonyOS";
  const apple = /\b(iPhone|iPad|iPod)\b.*?\bOS (\d+)(?:_(\d+))?/.exec(userAgent);
  if (apple) {
    const [, device, major, minor] = apple;
    return `${device === "iPad" ? "iPadOS" : "iOS"} ${major}${minor ? `.${minor}` : ""}`;
  }
  // 新版 Chrome 不管什么手机都写「Android 10; K」，这个 10 是假的。
  if (/\bAndroid 10; K\)/.test(userAgent)) return "Android";
  const android = /\bAndroid(?: (\d+))?/.exec(userAgent);
  if (android) return android[1] ? `Android ${android[1]}` : "Android";
  const windows = /\bWindows NT (\d+\.\d+)/.exec(userAgent);
  if (windows) return WINDOWS_NT[windows[1]] ?? "Windows";
  if (/\bMac OS X\b/.test(userAgent)) return "macOS";
  if (/\bCrOS\b/.test(userAgent)) return "ChromeOS";
  return /\bLinux\b/.test(userAgent) ? "Linux" : null;
};

/** 客户端报的是内核版本号，Windows 11 从 22000 开始。 */
const windowsRelease = (version: string): string => {
  const build = /^10\.0\.(\d+)/.exec(version)?.[1];
  if (!build) return version;
  return Number(build) >= 22_000 ? "11" : "10";
};

/** 认不出系统也认不出浏览器时给 null。 */
export const deviceOf = (userAgent: string): string | null => {
  const shell = parseClientUserAgent(userAgent);
  if (shell) {
    const known = (value: string) => (value === CLIENT_UA_UNKNOWN ? "" : ` ${value}`);
    const release = shell.osName === "Windows" ? windowsRelease(shell.osVersion) : shell.osVersion;
    return `${shell.osName}${known(release)}，客户端${known(shell.clientVersion)}`;
  }
  return [systemOf(userAgent), browserOf(userAgent)].filter(Boolean).join("，") || null;
};
