import { useEffect } from "react";
import { ADMIN_TABS, adminQueries, prefetchAdminTab } from "@/lib/AdminQueries";
import { readQuery } from "@/lib/QueryCache";

/** 再忙也最多等这么久：机器一直没有空闲时，预取晚一点做也比不做强。 */
const IDLE_TIMEOUT_MS = 3_000;

const nextIdle = () =>
  new Promise<void>((resolve) => {
    if (typeof window.requestIdleCallback === "function")
      window.requestIdleCallback(() => resolve(), { timeout: IDLE_TIMEOUT_MS });
    else window.setTimeout(resolve, 200);
  });

/**
 * 概览到手之后，趁空闲把其余标签的首屏逐个取好，切过去就有内容。
 * 一次只取一个，不和正在看的那一页抢服务器；概览都没读出来时不再往下试。
 */
export function useAdminIdlePrefetch() {
  useEffect(() => {
    let stopped = false;
    const run = async () => {
      await prefetchAdminTab("overview");
      if (readQuery(adminQueries.overview().key).data === null) return;
      for (const tab of ADMIN_TABS) {
        await nextIdle();
        if (stopped) return;
        await prefetchAdminTab(tab);
      }
    };
    void run();
    return () => {
      stopped = true;
    };
  }, []);
}
