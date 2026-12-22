import { z } from "zod";
import type { SiteFeatureKey } from "./SiteFeatures";

/**
 * 运行期设置（T3）：线上生效值存 `app_setting`，环境变量同名项只是**缺省**。
 *
 * 入选判据只有一条：改它的时候正好在停机窗口外，且改了只影响后续行为。
 * 凭据、数据库地址、监听与来源名单永远不在此列（分层见 `Agents/Conventions.md` §5
 * 与 `Server/src/config/env/Registry.ts`）。
 */
export const runtimeSettingKeySchema = z.enum([
  "clientMinDesktopVersion",
  "clientMinMobileVersion",
  "enableGeneralUnblock",
  "enableAnonymousQqSearch",
  "enableFakerEntry",
  "enableSongSoloEntry",
  "enableSongMultiplayerEntry",
  "enableCeeMultiplayerEntry",
  "enableCeeRankedEntry",
  "enableTestRooms",
]);

export type RuntimeSettingKey = z.infer<typeof runtimeSettingKeySchema>;

/** 版本门槛：空串 = 不设门槛（与 `CLIENT_MIN_*_VERSION` 的口径一致）。 */
const versionOrEmpty = z
  .string()
  .trim()
  .refine(
    (value) => value === "" || /^\d+\.\d+\.\d+$/.test(value),
    "版本号要写成 0.1.2 这样，留空就是不限制"
  );

const booleanText = z
  .string()
  .trim()
  .refine((value) => value === "true" || value === "false", "只能选打开或关掉");

export interface RuntimeSettingDescriptor {
  key: RuntimeSettingKey;
  /**
   * 缺省值来自哪个环境变量；后台把它显示成「未覆盖时的取值」。
   * 模式开关没有对应的环境变量（`null`）：它们只为临时止血，缺省恒为开。
   */
  envVar: string | null;
  title: string;
  /** 给管理员看的一句话后果，不写操作步骤。 */
  note: string;
  /** 校验存进来的原始字符串；不合格的值不落库。 */
  schema: z.ZodString;
  /** 环境变量侧的缺省值（规范化成同一个字符串形状）。 */
  defaultValue: (defaults: RuntimeSettingDefaults) => string;
  /** 生效值怎么解释：布尔项按 `true` 判定，版本项原样比较。 */
  kind: "version" | "boolean";
}

/** 只声明用到的几项，避免 shared 反向依赖服务端配置模块。 */
export interface RuntimeSettingDefaults {
  clientMinDesktopVersion?: string;
  clientMinMobileVersion?: string;
  enableGeneralUnblock?: boolean;
  enableAnonymousQqSearch?: boolean;
  enableCeeRankedEntry?: boolean;
  enableTestRooms?: boolean;
}

export const RUNTIME_SETTINGS: Record<RuntimeSettingKey, RuntimeSettingDescriptor> = {
  clientMinDesktopVersion: {
    key: "clientMinDesktopVersion",
    envVar: "CLIENT_MIN_DESKTOP_VERSION",
    title: "桌面客户端",
    note: "低于这个版本进不了反作弊房，也打不了排位赛，普通房间不受影响。",
    schema: versionOrEmpty,
    defaultValue: (defaults) => defaults.clientMinDesktopVersion ?? "",
    kind: "version",
  },
  clientMinMobileVersion: {
    key: "clientMinMobileVersion",
    envVar: "CLIENT_MIN_MOBILE_VERSION",
    title: "手机客户端",
    note: "低于这个版本进不了反作弊房，也打不了排位赛，普通房间不受影响。",
    schema: versionOrEmpty,
    defaultValue: (defaults) => defaults.clientMinMobileVersion ?? "",
    kind: "version",
  },
  enableGeneralUnblock: {
    key: "enableGeneralUnblock",
    envVar: "ENABLE_GENERAL_UNBLOCK",
    title: "网易云受限歌曲",
    note: "打开时会尽量放出需要会员或没有版权的完整歌曲。关掉后，房间里没有账号能播的这类歌多半放不出来，得换一首。",
    schema: booleanText,
    defaultValue: (defaults) => (defaults.enableGeneralUnblock === false ? "false" : "true"),
    kind: "boolean",
  },
  enableAnonymousQqSearch: {
    key: "enableAnonymousQqSearch",
    envVar: "ENABLE_ANONYMOUS_QQ_SEARCH",
    title: "QQ 音乐免登录搜索",
    note: "房间里没人登录 QQ 音乐时，也能搜它的歌、用它的歌单。被限流时可以先关掉，已经选中的歌照常播放。",
    schema: booleanText,
    defaultValue: (defaults) => (defaults.enableAnonymousQqSearch === false ? "false" : "true"),
    kind: "boolean",
  },
  enableFakerEntry: {
    key: "enableFakerEntry",
    envVar: null,
    title: "谁是卧底",
    note: "关掉后首页入口变灰，不能再开新房间；已经开着的房间照常玩。",
    schema: booleanText,
    defaultValue: () => "true",
    kind: "boolean",
  },
  enableSongSoloEntry: {
    key: "enableSongSoloEntry",
    envVar: null,
    title: "猜歌单人模式",
    note: "关掉后首页入口变灰，不能再开新的单人局；进行中的照常玩。",
    schema: booleanText,
    defaultValue: () => "true",
    kind: "boolean",
  },
  enableSongMultiplayerEntry: {
    key: "enableSongMultiplayerEntry",
    envVar: null,
    title: "猜歌多人模式",
    note: "关掉后首页入口变灰，不能再开新房间；已经开着的房间照常玩。",
    schema: booleanText,
    defaultValue: () => "true",
    kind: "boolean",
  },
  enableCeeMultiplayerEntry: {
    key: "enableCeeMultiplayerEntry",
    envVar: null,
    title: "那个游戏多人模式",
    note: "关掉后首页入口变灰，增强房和原版房都不能再开；已经开着的房间照常玩。",
    schema: booleanText,
    defaultValue: () => "true",
    kind: "boolean",
  },
  enableCeeRankedEntry: {
    key: "enableCeeRankedEntry",
    envVar: "ENABLE_CEE_RANKED_ENTRY",
    title: "那个游戏排位赛",
    note: "关掉后首页入口变灰，但只关入口：已经在排位页面里、或直接打开排位网址的玩家不受影响。没有进行中的赛季时，入口本来就是灰的。",
    schema: booleanText,
    defaultValue: (defaults) => (defaults.enableCeeRankedEntry === false ? "false" : "true"),
    kind: "boolean",
  },
  enableTestRooms: {
    key: "enableTestRooms",
    envVar: "ENABLE_TEST_ROOMS",
    title: "测试房",
    // 缺省关闭且不随部署形态推断：缺标记时推断会静默失效，而测试房的特权（单人开局、测试指令、
    // 调试信息、不写对局记录）一旦被任何人用同号房间拿到就是越权。
    note: "打开后可以用测试房号开房，能单人开局、用测试指令。正式环境请保持关闭。",
    schema: booleanText,
    defaultValue: (defaults) => (defaults.enableTestRooms === true ? "true" : "false"),
    kind: "boolean",
  },
};

export const RUNTIME_SETTING_KEYS = runtimeSettingKeySchema.options;

/** 站点模式开关与运行期设置的键一一对应：`/api/site/config` 和建房闸门都按这张表读生效值。 */
export const SITE_FEATURE_SETTING_KEYS = {
  fakerEntry: "enableFakerEntry",
  songSoloEntry: "enableSongSoloEntry",
  songMultiplayerEntry: "enableSongMultiplayerEntry",
  ceeMultiplayerEntry: "enableCeeMultiplayerEntry",
  ceeRankedEntry: "enableCeeRankedEntry",
} as const satisfies Record<SiteFeatureKey, RuntimeSettingKey>;

/** 后台列表项：缺省、库内覆盖值与当前生效值一起给出，避免管理员猜现在到底是多少。 */
export const adminRuntimeSettingSchema = z.object({
  key: runtimeSettingKeySchema,
  title: z.string(),
  note: z.string(),
  /** 模式开关没有对应的环境变量，为 null。 */
  envVar: z.string().nullable(),
  /** 编辑器形态：后台据此决定用开关还是版本输入框，不再在前端硬写键名单。 */
  kind: z.enum(["version", "boolean"]),
  defaultValue: z.string(),
  /** 库内覆盖值；未设置时为 null。 */
  storedValue: z.string().nullable(),
  effectiveValue: z.string(),
  updatedAt: z.string().nullable(),
  /** 改动该键的管理员昵称；系统或未知来源为 null。 */
  updatedBy: z.string().nullable(),
});

export type AdminRuntimeSetting = z.infer<typeof adminRuntimeSettingSchema>;
