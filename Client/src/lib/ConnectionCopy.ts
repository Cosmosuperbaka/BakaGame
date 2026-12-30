/**
 * 与游戏服务器的连接断开时顶栏给的那一句：三款房间页与排位页同一语义同一句。
 * CEE 原版房的上游断线另有自己的说法，那是原版服务器那一侧的状态，不并到这里。
 */
export const CONNECTION_LOST_TEXT = "断线中...";

/** 断着线时做了一步操作给的回应，也用在要把断线说完整的地方。 */
export const RECONNECTING_TEXT = "和服务器断开了，正在重连";

/** 已发出的操作可能已生效，不能让玩家以为一定要再按一次。 */
export const UNCONFIRMED_ACTION_TEXT = "没收到确认，正在重连。请先核对结果再操作";
