import type { NetworkRoute } from "@bakagame/shared";
import { NETWORK_ROUTES } from "@bakagame/shared/values";
import { Gauge, Network, RotateCw } from "lucide-react";
import { SettingsSection } from "@/components/common/room/settings/Layout";
import { Button } from "@/components/ui/Button";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import {
  selectedRoute,
  setNetworkPreference,
  testNetworkRoutes,
  useNetworkRoutes,
  type RoutePreference,
} from "@/lib/NetworkRoutes";
import { loadSiteFeatures } from "@/lib/SiteConfig";

const NAMES: Record<NetworkRoute, string> = { default: "默认线路", international: "国际线路" };

function RouteTimes({ value, finished }: { value?: number; finished: boolean }) {
  if (value !== undefined)
    return (
      <span className="tabular-nums text-foreground">
        {value} <span className="text-muted-foreground">ms</span>
      </span>
    );
  return finished ? (
    <span className="text-destructive">未完成</span>
  ) : (
    <span aria-label="尚无数据">—</span>
  );
}

export function NetworkSection() {
  const snapshot = useNetworkRoutes();
  const { preference, results, routes, active, testing, fallback } = snapshot;
  const selected = selectedRoute(snapshot);
  const measured = !!(results.default || results.international);
  const run = async () => {
    if (!routes) await loadSiteFeatures();
    await testNetworkRoutes();
  };

  return (
    <SettingsSection title="游戏线路" icon={Network}>
      <div className="space-y-3">
        <SegmentedControl<RoutePreference>
          aria-label="选择游戏线路"
          size="sm"
          className="w-full"
          value={preference}
          onValueChange={setNetworkPreference}
          options={[
            { value: "auto", label: "自动选择" },
            { value: "default", label: NAMES.default },
            { value: "international", label: NAMES.international, disabled: !routes },
          ]}
        />
        <div className="flex items-center justify-between gap-2">
          <div role="status" className="text-xs leading-5 text-muted-foreground">
            {active ? (
              <span>当前使用{NAMES[active]}</span>
            ) : (
              <span>下次连接使用{NAMES[selected]}</span>
            )}
            {active && active !== selected ? (
              <p>下次连接使用{NAMES[selected]}，本局不受影响。</p>
            ) : null}
            {fallback ? <p>连接未成功，暂时回到主站。</p> : null}
          </div>
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={testing}
            className="shrink-0 gap-1.5"
            onClick={() => void run()}
          >
            {testing ? (
              <RotateCw aria-hidden="true" className="motion-safe:animate-spin" />
            ) : (
              <Gauge aria-hidden="true" />
            )}
            {testing ? "测速中" : !routes ? "获取线路" : measured ? "重新测速" : "开始测速"}
          </Button>
        </div>
        <div className="overflow-hidden rounded-md border border-border">
          <table
            aria-label="两条线路测速结果"
            aria-busy={testing}
            className="w-full table-fixed text-right text-xs text-muted-foreground"
          >
            <thead className="bg-muted/40">
              <tr>
                {["线路", "图片加载", "建连", "游戏往返"].map((label) => (
                  <th
                    key={label}
                    scope="col"
                    className="px-1.5 py-2 font-normal first:pl-2.5 first:text-left last:pr-2.5"
                  >
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody aria-live="polite">
              {NETWORK_ROUTES.map((route) => {
                const result = results[route];
                return (
                  <tr key={route} className="border-t border-border">
                    <th scope="row" className="py-2.5 pl-2.5 text-left font-medium text-foreground">
                      {NAMES[route]}
                    </th>
                    {[result?.resourceMs, result?.connectMs, result?.roundTripMs].map(
                      (value, i) => (
                        <td
                          key={["image", "connection", "game"][i]}
                          className="px-1.5 py-2.5 last:pr-2.5"
                        >
                          <RouteTimes value={value} finished={!!result} />
                        </td>
                      )
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="text-xs leading-relaxed text-muted-foreground">
          {routes
            ? "两条线路同时加载同一张游戏图片，并测量建连耗时和 3 次 CEE 大厅请求的往返中位数。测速不会进入房间。"
            : "暂时没拿到两条线路的配置，仍可通过主站游玩。"}
        </p>
      </div>
    </SettingsSection>
  );
}
