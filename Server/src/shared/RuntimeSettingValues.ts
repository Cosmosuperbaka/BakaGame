import type { RuntimeSettingKey } from "./RuntimeSettings";

/**
 * 功能开关给人看的名字与一句话后果（不写操作步骤）。后台页面、操作记录与接口共用这一份；
 * 本文件不引入 schema，客户端可以直接取。
 */
export const RUNTIME_SETTING_COPY: Record<RuntimeSettingKey, { title: string; note: string }> = {
  clientMinDesktopVersion: {
    title: "桌面客户端",
    note: "低于这个版本进不了反作弊房，也打不了排位赛，普通房间不受影响。",
  },
  clientMinMobileVersion: {
    title: "手机客户端",
    note: "低于这个版本进不了反作弊房，也打不了排位赛，普通房间不受影响。",
  },
  enableGeneralUnblock: {
    title: "网易云受限歌曲",
    note: "打开时会尽量放出需要会员或没有版权的完整歌曲。关掉后，房间里没有账号能播的这类歌多半放不出来，得换一首。",
  },
  enableAnonymousQqSearch: {
    title: "QQ 音乐免登录搜索",
    note: "房间里没人登录 QQ 音乐时，也能搜它的歌、用它的歌单。被限流时可以先关掉，已经选中的歌照常播放。",
  },
  enableFakerEntry: {
    title: "谁是卧底",
    note: "关掉后首页入口变灰，不能再开新房间；已经开着的房间照常玩。",
  },
  enableSongSoloEntry: {
    title: "猜歌单人模式",
    note: "关掉后首页入口变灰，不能再开新的单人局；进行中的照常玩。",
  },
  enableSongMultiplayerEntry: {
    title: "猜歌多人模式",
    note: "关掉后首页入口变灰，不能再开新房间；已经开着的房间照常玩。",
  },
  enableCeeMultiplayerEntry: {
    title: "那个游戏多人模式",
    note: "关掉后首页入口变灰，增强房和原版房都不能再开；已经开着的房间照常玩。",
  },
  enableCeeRankedEntry: {
    title: "那个游戏排位赛",
    note: "关掉后首页入口变灰，但只关入口：已经在排位页面里、或直接打开排位网址的玩家不受影响。没有进行中的赛季时，入口本来就是灰的。",
  },
  enableCeeTournamentEntry: {
    title: "那个游戏锦标赛",
    note: "关掉后首页入口变灰，但只关入口：正在办的赛事、分享出去的链接和进行中的对局都不受影响。没有配置数据库时，入口本来就是灰的。",
  },
  enableTestRooms: {
    title: "测试房",
    note: "打开后可以用测试房号开房，能单人开局、用测试指令。正式环境请保持关闭。",
  },
};
