import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "path";
import { commitHistoryPlugin } from "./scripts/vite-plugins/CommitHistory.ts";
import { appVersionPlugin } from "./scripts/vite-plugins/AppVersion.ts";
import { versionManifestPlugin } from "./scripts/vite-plugins/VersionManifest.ts";
import { stickerManifestPlugin } from "./scripts/vite-plugins/StickerManifest.ts";
import { creditsManifestPlugin } from "./scripts/vite-plugins/CreditsManifest.ts";
import { publicWebpPlugin } from "./scripts/vite-plugins/PublicWebp.ts";
import { staticShellPlugin } from "./scripts/vite-plugins/StaticShell.ts";
import { seoArtifactsPlugin } from "./scripts/vite-plugins/SeoArtifacts.ts";
import { siteIconsPlugin } from "./scripts/vite-plugins/SiteIcons.ts";
import { generatedFontsPlugin } from "./scripts/vite-plugins/GeneratedFonts.ts";
import { themeRegistryPlugin } from "./scripts/vite-plugins/ThemeRegistry.ts";
import { SHARED_DEDUPE } from "./scripts/shared-dependencies.mjs";
import {
  sentrySourcemapsPlugin,
  sourcemapUploadEnabled,
} from "./scripts/vite-plugins/SentrySourcemaps.ts";

const BACKEND = "http://localhost:4850";

// 给阅读入口脚本的人看的静态声明。压缩后再加，既不会被清理，也不需要运行时代码。
const CLIENT_SECURITY_NOTICE = `/*! BakaGame 客户端安全提示
请勿反编译、破解或篡改客户端。禁止绕过完整性校验、注入代码或未经玩家授权控制客户端。
如发现安全问题，请联系项目维护者。
*/`;

// MCP 设置里的 Prompt 用页面 origin（5173），让本地 Agent 也能直连同一个远程 MCP；
// 游戏 WS 一并转发，远程 MCP 端点回连游戏服务时才不会落到 Vite 的 HTML。
// 发现文件 `/.well-known` 同理：没有后端时会退回 SPA 的 HTML，「JSON 可读」的断言会假绿。
const backendProxy = {
  "/api": { target: BACKEND, changeOrigin: true, ws: true },
  "/.well-known": { target: BACKEND, changeOrigin: true },
};

export default defineConfig(({ command }) => {
  const emojiDir = path.resolve(import.meta.dirname, "./public/emojis");
  const changelogPath = path.resolve(import.meta.dirname, "./src/data/changelog.json");
  // source map 只在要上传的那次生产构建里产出（hidden：产物不带引用注释），上传后即删除。
  const uploadSourcemaps = command === "build" && sourcemapUploadEnabled(process.env);

  return {
    // publicDir 交给 public-webp 插件在 config 钩子里给出：只读取配置的工具
    // （knip）不再触发图片重转码，只有 dev server 与构建才会。
    // dev 与 preview 共用同一份代理：改目标或加路径只改 backendProxy 一处。
    server: { proxy: backendProxy },
    // E2E 跑在 vite preview（生产构建）上：客户端生产包走同源相对路径，
    // preview 站内没有后端，把 /api（含 WebSocket 升级）转发给本地 Bun 服务。
    // 本地若存在 .env（VITE_SERVER_URL 指向 4850）则客户端直连，代理不参与。
    preview: { proxy: backendProxy },
    plugins: [
      react(),
      generatedFontsPlugin(),
      themeRegistryPlugin(),
      tailwindcss(),
      // 只有生产构建才走远端接口：开发期读本地 git 历史，离线可用且反映当前工作区。
      commitHistoryPlugin({ useRemote: command === "build" }),
      appVersionPlugin(changelogPath),
      // 站点根下的 version.json：原生壳读它把游戏版本写进 User-Agent（只用于诊断与统计）
      versionManifestPlugin(changelogPath),
      stickerManifestPlugin(emojiDir),
      creditsManifestPlugin(),
      publicWebpPlugin(),
      staticShellPlugin(),
      seoArtifactsPlugin(),
      siteIconsPlugin(),
      uploadSourcemaps ? sentrySourcemapsPlugin(changelogPath, process.env) : [],
    ],
    build: {
      sourcemap: uploadSourcemaps ? "hidden" : false,
      // 字体分片只在 unicode-range 命中时才下载；小于内联阈值的分片若被写成 base64 塞进渲染阻塞的
      // 主样式表，每个玩家都要白白下载它。提示音同理：首次点击后才用得到，不能内联进入口脚本。
      // 这两类一律输出成文件，其余资源沿用默认阈值。
      assetsInlineLimit: (file) => (/\.(?:woff2|mp3)$/.test(file) ? false : undefined),
      rolldownOptions: {
        treeshake: {
          // 歌词播放器只用 AMLL 的 DOM 歌词组件，不用它的 WebGL 背景渲染（同包导出，靠 pixi 驱动）。
          // pixi 各包没声明 sideEffects，打包器只能整包保留，连同它拖进来的 url/qs 等 Node 兼容层，
          // 约占猜歌房间分片的六成。这里声明 pixi 无副作用，没被引用就整包摇掉；
          // 以后真用上背景渲染，被引用的部分照常打包，届时再核对 pixi 的扩展注册是否需要保留副作用。
          moduleSideEffects: [{ test: /node_modules\/@pixi\//, sideEffects: false }],
        },
        output: {
          postBanner: (chunk) => (chunk.isEntry ? CLIENT_SECURITY_NOTICE : ""),
          // 稳定的第三方依赖单独成块：块名里的内容哈希只随依赖本身变，
          // 只改业务代码的部署不会让它们的文件名变化，老用户的缓存继续命中。
          // 只挑体积大、几乎不按页拆开的几组（Sentry 只在空闲时才加载）。动画库与 radix 一类
          // 各页面用到的部分不同，合成一块会把只在个别页面用到的代码拉进首屏，不在此列。
          codeSplitting: {
            groups: [
              {
                name: "vendor-react",
                test: /node_modules\/(react|react-dom|scheduler)\//,
                priority: 30,
              },
              {
                name: "vendor-router",
                test: /node_modules\/react-router\//,
                priority: 30,
              },
              { name: "vendor-sentry", test: /node_modules\/@sentry\//, priority: 30 },
            ],
          },
        },
      },
    },
    resolve: {
      // 共享源码的运行依赖按客户端安装边界解析。独立安装的构建只在 Client 里
      // 装依赖：从 Server/src/shared 出发的裸导入必须落到这里的副本，
      // 否则打包阶段同样解析不到（与 tsconfig paths 是同一份边界的两侧）。
      dedupe: SHARED_DEDUPE,
      alias: [
        // 更具体的前缀必须排在前面：运行时值走 Values.ts，类型仍从 Index.ts 取。
        {
          find: "@bakagame/shared/values",
          replacement: path.resolve(import.meta.dirname, "../Server/src/shared/Values.ts"),
        },
        {
          find: "@bakagame/shared",
          replacement: path.resolve(import.meta.dirname, "../Server/src/shared/Index.ts"),
        },
        { find: "@", replacement: path.resolve(import.meta.dirname, "./src") },
      ],
    },
  };
});
