import path from "path";
import { describe, expect, it } from "vitest";
import {
  shouldLinkCommits,
  sentryReleaseName,
  sentryReleaseOptions,
  sentrySourcemapsPlugin,
  sourcemapUploadEnabled,
} from "../../scripts/vite-plugins/SentrySourcemaps";
import { latestVersionOf } from "./Changelog";
import changelog from "../data/changelog.json?raw";

const CHANGELOG = path.resolve(import.meta.dirname, "../data/changelog.json");
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const FULL = { SENTRY_AUTH_TOKEN: "t", SENTRY_ORG: "o", SENTRY_PROJECT: "p" };

describe("Sentry source map 上传开关", () => {
  it("三项凭据齐全才上传，缺任一项整段关闭（连 map 都不产出）", () => {
    expect(sourcemapUploadEnabled(FULL)).toBe(true);
    for (const key of Object.keys(FULL) as (keyof typeof FULL)[])
      expect(sourcemapUploadEnabled({ ...FULL, [key]: "" })).toBe(false);
    expect(sentrySourcemapsPlugin(CHANGELOG, {})).toEqual([]);
  });

  it("release 名与运行时同一口径：最新日志版本 + 7 位提交，取不到提交时不建", () => {
    const version = latestVersionOf(changelog) || "0.0.0";
    expect(sentryReleaseName(CHANGELOG, "0123456789abcdef")).toBe(`V${version}（0123456）`);
    expect(sentryReleaseName(CHANGELOG, "")).toBeUndefined();
  });

  it("托管平台与主分支关联提交，任何构建都不能预先登记生产部署", () => {
    expect(shouldLinkCommits({})).toBe(true);
    expect(shouldLinkCommits({ GITHUB_REF: "refs/heads/main" })).toBe(true);
    expect(shouldLinkCommits({ GITHUB_REF: "refs/heads/feature" })).toBe(false);
    expect(shouldLinkCommits({ GITHUB_REF: "refs/pull/1/merge" })).toBe(false);

    expect(sentryReleaseOptions("V1.0.0（0123456）", {}, HEAD)).toEqual({
      name: "V1.0.0（0123456）",
      inject: false,
      setCommits: { repo: "Cosmosuperbaka/BakaGame", commit: HEAD, shouldNotThrowOnFailure: true },
    });
    expect(
      sentryReleaseOptions("V1.0.0（0123456）", { GITHUB_REF: "refs/heads/feature" }, HEAD)
    ).toEqual({
      name: "V1.0.0（0123456）",
      inject: false,
      setCommits: false,
    });
  });

  it("只为实际生产构建关联完整提交号，PR、缺少提交和非 Git 环境不误标", () => {
    const release = "V1.0.0（0123456）";
    expect(sentryReleaseOptions(release, { GITHUB_REF: "refs/heads/main" }, HEAD)).toMatchObject({
      setCommits: { commit: HEAD, shouldNotThrowOnFailure: true },
    });
    expect(
      sentryReleaseOptions(release, { GITHUB_REF: "refs/heads/main" }, HEAD)
    ).not.toHaveProperty("deploy");
    expect(sentryReleaseOptions(release, { GITHUB_REF: "refs/pull/1/merge" }, HEAD)).toMatchObject({
      setCommits: false,
    });
    expect(sentryReleaseOptions(release, {}, "0123456")).toMatchObject({ setCommits: false });
    expect(sentryReleaseOptions(undefined, {}, "")).toEqual({ create: false });
  });

  it("凭据齐全时这组选项能通过插件自己的校验并装出插件", () => {
    const plugins = [sentrySourcemapsPlugin(CHANGELOG, FULL)].flat();
    expect(plugins.length).toBeGreaterThan(0);
  });
});
