// 真实 Sentry SDK 的唯一落点。入口脚本不静态引用它（Replay、Tracing 合计占入口脚本约三成），
// 由 Sentry.ts 在页面空闲时动态加载；其余代码只经 Sentry.ts 的门面与 driver 接缝使用遥测。
import * as Sentry from "@sentry/react";
import { canRetrySentryEvent, waitForSentryRetry } from "@bakagame/shared/values";
import { pageTransactionName } from "@/AppRouter";
import {
  notifyClientTelemetryEgressFailure,
  wrapTelemetryTransport,
  type SentrySdkDriver,
} from "@/lib/Sentry";

export const createSentryDriver = (): SentrySdkDriver => {
  // SDK 初始化会接管控制台。出口故障直接写初始化前的本机控制台，避免再经同一隧道发送。
  const warnLocally = console.warn.bind(console);
  const send = globalThis.fetch.bind(globalThis);
  // 隧道可能把上游 4xx 折叠为 502。浏览器只补发到隧道的网络失败，HTTP 由隧道处理。
  const sendToTunnel: typeof fetch = async (input, init) => {
    try {
      return await send(input, init);
    } catch (error) {
      if (!(error instanceof TypeError) || init?.signal || !canRetrySentryEvent(init?.body))
        throw error;
      await waitForSentryRetry();
      return send(input, init);
    }
  };
  return {
    init: (options) =>
      Sentry.init({
        ...options,
        integrations: [
          Sentry.browserTracingIntegration({
            beforeStartSpan: (span) => ({
              ...span,
              name: pageTransactionName(span.name),
              // 静态页面沿用路由名；改名的动态页面由 SDK 自动标为 custom。
              attributes: { ...span.attributes, "sentry.source": "route" },
            }),
          }),
          Sentry.replayIntegration({ maskAllText: true, blockAllMedia: true }),
          Sentry.consoleLoggingIntegration({ levels: ["error", "warn"] }),
        ],
      }),
    captureException: (error) => Sentry.captureException(error),
    withScope: (callback) => Sentry.withScope(callback),
    log: (level, message, attributes) => {
      const attrs = attributes as never;
      if (level === "error") Sentry.logger.error(message, attrs);
      else if (level === "warning") Sentry.logger.warn(message, attrs);
      else Sentry.logger.info(message, attrs);
    },
    metricCount: (name, value, attributes) => Sentry.metrics.count(name, value, { attributes }),
    metricDistribution: (name, value, attributes) =>
      Sentry.metrics.distribution(name, value, { unit: "millisecond", attributes }),
    startSpan: async (name, attributes, callback) =>
      Sentry.startSpan({ name, op: "bakagame.client", attributes }, callback),
    makeTransport: (options) =>
      wrapTelemetryTransport(Sentry.makeFetchTransport(options, sendToTunnel), (reason) =>
        notifyClientTelemetryEgressFailure(reason, warnLocally)
      ),
  };
};
