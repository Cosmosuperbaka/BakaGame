/** 构建完成不能证明玩家已能收到版本。只接受同一修订的线上清单或热更新发布回执。 */
import { GAME_VERSION_MANIFEST_PATH } from "../../Server/src/shared/ClientUserAgent.ts";
import { SITE_ORIGIN } from "../src/data/pages/Shared.ts";
import { formatReleaseName, shortCommit } from "../src/lib/ReleaseName.ts";

type Env = Readonly<Record<string, string | undefined>>;
type Request = (url: URL, init: RequestInit) => Promise<Pick<Response, "ok" | "json">>;

function isDeployment(value: unknown): value is { environment: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "environment" in value &&
    typeof value.environment === "string"
  );
}

function matchingVersion(value: unknown, revision: string) {
  if (!value || typeof value !== "object" || !("commit" in value) || !("version" in value))
    return undefined;
  return value.commit === shortCommit(revision) &&
    typeof value.version === "string" &&
    /^\d+\.\d+\.\d+$/.test(value.version)
    ? value.version
    : undefined;
}

async function siteVersion(revision: string, request: Request, offsetMs: number) {
  const url = new URL(GAME_VERSION_MANIFEST_PATH, SITE_ORIGIN);
  url.searchParams.set("build", shortCommit(revision));
  // 同一边缘节点可能仍持有切换前的响应。每次用不同的公开查询参数重新确认。
  url.searchParams.set("check", String(offsetMs));
  try {
    const response = await request(url, {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(6000),
    });
    return response.ok ? matchingVersion(await response.json(), revision) : undefined;
  } catch {
    // 切换期间可能超时或暂时返回非清单内容，不能据此登记部署。
    return undefined;
  }
}

async function publishedVersion(env: Env, revision: string, request: Request) {
  if (env.WEB_PUBLISH_RESULT === "published" || env.WEB_PUBLISH_RESULT === "complete") {
    try {
      const version = matchingVersion(JSON.parse(env.CLIENT_BUILD_MANIFEST || "null"), revision);
      if (version) return version;
    } catch {
      // 构建回执损坏时，仍可由独立站点确认同一修订。
    }
  }
  // 按开始时刻排回读，慢请求占用当次间隔，给作业检出、查重和写入留足时间。
  const started = performance.now();
  for (const offsetMs of [0, 10_000, 30_000, 60_000, 105_000, 135_000]) {
    const delay = offsetMs - (performance.now() - started);
    if (delay > 0) await new Promise<void>((resolve) => setTimeout(resolve, delay));
    const version = await siteVersion(revision, request, offsetMs);
    if (version) return version;
  }
  return undefined;
}

export async function recordDeployment(env: Env, request: Request = fetch) {
  const { GITHUB_SHA: revision, SENTRY_AUTH_TOKEN: token, SENTRY_ORG: org } = env;
  if (!token || !org || env.GITHUB_REF !== "refs/heads/main") return "skipped";
  if (!revision || !/^[a-f0-9]{40}$/.test(revision) || !/^[a-z0-9_-]+$/i.test(org))
    throw new Error("版本登记参数无效");
  const version = await publishedVersion(env, revision, request);
  if (!version) return "unconfirmed";
  const release = encodeURIComponent(formatReleaseName(version, revision));
  const endpoint = new URL(
    `https://sentry.io/api/0/organizations/${org}/releases/${release}/deploys/`
  );
  const send = async (method: "GET" | "POST") => {
    const response = await request(endpoint, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: method === "POST" ? JSON.stringify({ environment: "production" }) : undefined,
    });
    if (!response.ok) throw new Error("部署记录请求失败");
    return response.json();
  };
  const list: unknown = await send("GET");
  if (!Array.isArray(list) || !list.every(isDeployment)) throw new Error("部署记录响应无效");
  if (list.some((item) => item.environment === "production")) return "existing";
  // 写入响应丢失时不盲目重试，重跑由前面的查询判重。
  const saved = await send("POST");
  if (!isDeployment(saved) || saved.environment !== "production")
    throw new Error("部署登记未获确认");
  return "recorded";
}

if (import.meta.main) {
  try {
    const result = await recordDeployment(process.env);
    if (result === "unconfirmed")
      console.warn("::warning::未确认本次客户端版本已上线，跳过部署登记");
    else console.log(`客户端部署登记结果：${result}`);
  } catch {
    // 不把请求信息、凭据、服务端原始响应写入日志。
    console.warn("::warning::客户端部署登记未获确认，请回读版本和部署记录");
  }
}
