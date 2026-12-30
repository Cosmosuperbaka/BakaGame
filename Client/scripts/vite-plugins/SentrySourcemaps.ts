/**
 * 生产构建时把 source map 传给 Sentry，并创建与运行时一致的 release。
 *
 * 线上页面由托管平台按同一条构建命令自己构建，产物与 CI 那份并不逐字相同（提交历史模块带
 * 构建时间），所以上传只能发生在真正被部署的那次构建里：凭据配在托管平台的构建环境变量上，
 * CI 与本地没有凭据时整段关闭，**连 map 文件都不产出**——否则 hidden map 会随 dist 一起被公开托管。
 *
 * 符号化靠插件注入的 debug ID，不依赖 release 名对齐；release 名仍按运行时同一口径
 * （`V<版本>（<7 位提交>）`）创建，问题页才能按版本归并。
 *
 * 构建期只关联提交。生产部署另由发布作业回读线上清单后登记。
 */
import fs from "node:fs";
import { sentryVitePlugin } from "@sentry/vite-plugin";
import { REPOSITORY_URL } from "../../src/data/pages/Shared.ts";
import { latestVersionOf } from "../../src/lib/Changelog.ts";
import { formatReleaseName } from "../../src/lib/ReleaseName.ts";
import { gitRevision } from "./GitRevision.ts";

export interface SentrySourcemapEnv {
  SENTRY_AUTH_TOKEN?: string;
  SENTRY_ORG?: string;
  SENTRY_PROJECT?: string;
  /** 持续集成给出的分支引用；托管平台的构建环境里没有它。 */
  GITHUB_REF?: string;
}

/** 三项凭据齐全才上传：缺任一项都按「不上传、不产出 map」处理，不半途失败。 */
export const sourcemapUploadEnabled = (env: SentrySourcemapEnv): boolean =>
  Boolean(env.SENTRY_AUTH_TOKEN && env.SENTRY_ORG && env.SENTRY_PROJECT);

/** 与 `src/lib/Sentry.ts` 的运行时 release 同一口径；取不到提交时不建 release。 */
export const sentryReleaseName = (changelogPath: string, revision: string): string | undefined => {
  if (!revision) return undefined;
  return formatReleaseName(latestVersionOf(fs.readFileSync(changelogPath, "utf8")) ?? "", revision);
};

/**
 * 托管平台只构建主分支。持续集成在其它分支带着凭据构建时照常上传 map，不关联主线提交。
 */
export const shouldLinkCommits = (env: SentrySourcemapEnv): boolean =>
  !env.GITHUB_REF || env.GITHUB_REF === "refs/heads/main";

/**
 * 托管平台通常只检出 HEAD，用完整提交号让 Sentry 通过 GitHub 集成关联变更。
 * 关联不可用时仍能完成 release 和 map 上传。
 */
export const sentryReleaseOptions = (
  release: string | undefined,
  env: SentrySourcemapEnv,
  revision: string
) => {
  if (!release) return { create: false };
  const setCommits =
    shouldLinkCommits(env) && /^[0-9a-f]{40}$/i.test(revision)
      ? {
          repo: new URL(REPOSITORY_URL).pathname.slice(1),
          commit: revision,
          shouldNotThrowOnFailure: true,
        }
      : (false as const);
  return {
    name: release,
    inject: false,
    setCommits,
  };
};

export function sentrySourcemapsPlugin(changelogPath: string, env: SentrySourcemapEnv) {
  if (!sourcemapUploadEnabled(env)) return [];
  const revision = gitRevision();
  const release = sentryReleaseName(changelogPath, revision);
  return sentryVitePlugin({
    org: env.SENTRY_ORG,
    project: env.SENTRY_PROJECT,
    authToken: env.SENTRY_AUTH_TOKEN,
    telemetry: false,
    release: sentryReleaseOptions(release, env, revision),
    sourcemaps: { filesToDeleteAfterUpload: ["./dist/**/*.map"] },
  });
}
