import { useLocation } from "react-router";

/** 地址栏里现在写着什么；面板之间的跳转与筛选都落在这里。 */
export function AddressBar() {
  return <output aria-label="地址">{useLocation().search}</output>;
}
