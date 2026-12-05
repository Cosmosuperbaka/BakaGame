import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { admin, emailOTP } from "better-auth/plugins";
import { passkey } from "@better-auth/passkey";
import type { BetterAuthOptions } from "better-auth";

import {
  AUTH_BASE_PATH,
  LOGIN_CODE_LENGTH,
  LOGIN_CODE_TTL_SECONDS,
  qqNumberOfEmail,
} from "../../shared/Account";
import { checkAccountName } from "./AccountName";
import type { Mailer } from "./Mailer";

export interface AuthOptions {
  /** Better Auth 适配器：生产为 drizzle 适配器，测试为内存适配器。 */
  database: BetterAuthOptions["database"];
  secret: string;
  /** 后端公开基址，用于 Cookie 与来源判定。 */
  baseURL: string;
  /** 与 HTTP / WebSocket 共用的来源白名单判定。 */
  isTrustedOrigin: (origin: string) => boolean;
  /** 部署在 HTTPS 之后：强制 Secure Cookie（源站本身可能只监听 HTTP）。 */
  secureCookies: boolean;
  adminQqNumbers: readonly string[];
  mailer: Mailer;
  /**
   * 通行密钥的 relying party 域名（裸域名，不含协议与端口）。
   *
   * 必须是**前端页面**所在域名或其注册域：WebAuthn 的 Ceremony 发生在浏览器当前页面里，
   * 本站生产环境跨域直连后端，插件默认的 `baseURL` hostname（后端域名）会让注册直接失败。
   * 已有密钥后不可更改：域名写进凭据，改了等于旧密钥全部失效。
   */
  passkeyRpId: string;
  /** 建号完成后的自动授予（先行者、主理人）；失败不影响建号结果。 */
  onUserCreated?: (user: { id: string; qqNumber?: string | null }) => Promise<void>;
}

/**
 * 账号认证实例。
 *
 * - 身份锚点是 QQ 号：登录邮箱只接受 `QQ号@qq.com`，`qqNumber` 由建号钩子从邮箱派生，客户端无法自报。
 * - 登录方式有两种：邮箱验证码（发码走 oRPC `AccountService.requestLoginCode`，可见投递失败；
 *   Better Auth 自带的发码端点把投递异常吞进后台日志，不对外暴露）与通行密钥（WebAuthn，
 *   密钥只能由已登录账号添加，因此它永远只是验证码登录之后的加成，不能凭空造出账号）。
 *   两者都经过 `AUTH_HTTP_PATHS` 白名单，其余 Better Auth 端点一律 404。
 * - 账号昵称由玩家注册时自填（随验证码登录请求的 `name` 提交），清洗与敏感词检测在消耗验证码之前完成，
 *   建号钩子再按同一口径校验一次；头像由服务端从 qlogo 同步；其余资料与管理操作都走服务端 API，HTTP 侧不开放 `update-user` 与 admin 端点。
 */
export const createAuth = (options: AuthOptions) => {
  const admins = new Set(options.adminQqNumbers);
  const loginOtp = emailOTP({
    otpLength: LOGIN_CODE_LENGTH,
    expiresIn: LOGIN_CODE_TTL_SECONDS,
    allowedAttempts: 3,
    storeOTP: "hashed",
    sendVerificationOTP: async ({ email, otp, type }) => {
      if (type !== "sign-in") throw new Error(`不支持的验证码类型: ${type}`);
      await options.mailer.sendLoginCode({ to: email, code: otp });
    },
  });
  return betterAuth({
    appName: "BakaGame",
    basePath: AUTH_BASE_PATH,
    baseURL: options.baseURL,
    secret: options.secret,
    database: options.database,
    trustedOrigins: (request) => {
      const origin = request?.headers.get("origin");
      return origin && options.isTrustedOrigin(origin) ? [origin] : [];
    },
    user: {
      additionalFields: {
        qqNumber: { type: "string", required: false, input: false },
        showQq: { type: "boolean", required: false, defaultValue: false, input: false },
        avatarHash: { type: "string", required: false, input: false, returned: false },
        avatarCheckedAt: { type: "date", required: false, input: false, returned: false },
        nameChangedAt: { type: "date", required: false, input: false, returned: false },
        equippedBadge: { type: "string", required: false, input: false, returned: false },
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 30,
      updateAge: 60 * 60 * 24,
      cookieCache: { enabled: true, maxAge: 300 },
    },
    // 自有限流在 AccountService：代理后所有客户端共享同一 peer，按 IP 限流会误伤全站。
    rateLimit: { enabled: false },
    advanced: {
      cookiePrefix: "bakagame",
      useSecureCookies: options.secureCookies,
      ipAddress: { disableIpTracking: true },
      /**
       * 安卓壳的页面 origin 是 `https://localhost`（内嵌产物），接口却在公网域名上——
       * 对浏览器来说这是**跨站**请求。默认的 `SameSite=Lax` 会让会话 Cookie 在
       * fetch 与 WebSocket 握手里都不发出去，症状是：头像能显示（`<img>` 不依赖 Cookie）、
       * 但昵称读不到、验证码发不出、WS 以游客身份连上。
       *
       * 因此生产（HTTPS）用 `None`。本地开发是 http，浏览器会直接丢弃 `SameSite=None`
       * 的非 Secure Cookie，那里必须保持 `Lax`，否则本地登录直接坏掉。
       * 跨站携带 Cookie 的 CSRF 风险由来源白名单（isAllowedOrigin）+ JSON/自定义头
       * 触发的预检兜住，不单靠 SameSite。
       */
      defaultCookieAttributes: {
        sameSite: options.secureCookies ? "none" : "lax",
      },
    },
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            const qqNumber = qqNumberOfEmail(user.email);
            if (!qqNumber)
              throw APIError.from("BAD_REQUEST", {
                code: "INVALID_QQ_EMAIL",
                message: "只支持 QQ 邮箱登录",
              });
            // 昵称由玩家自填：前置钩子已在消耗验证码前校验过，这里按同一口径再收口一次，
            // 落库的永远是清洗后的值。注册时刻计作一次改名，改名冷却从注册起算。
            const checked = checkAccountName(user.name);
            if (!checked.ok)
              throw APIError.from("BAD_REQUEST", { code: checked.code, message: checked.message });
            // 头像只由服务端从 qlogo 抓取后写入站内代理地址，不接受客户端提供的 URL。
            return {
              data: {
                ...user,
                name: checked.name,
                nameChangedAt: new Date(),
                image: null,
                qqNumber,
                showQq: false,
                role: admins.has(qqNumber) ? "admin" : "user",
              },
            };
          },
          after: async (user) => {
            await options.onUserCreated?.(user as { id: string; qqNumber?: string | null });
          },
        },
      },
    },
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email-otp") return;
        const body = ctx.body ?? {};
        if (typeof body.email !== "string" || !qqNumberOfEmail(body.email)) {
          throw APIError.from("BAD_REQUEST", {
            code: "INVALID_QQ_EMAIL",
            message: "只支持 QQ 邮箱登录",
          });
        }
        if (body.image !== undefined)
          throw APIError.from("BAD_REQUEST", {
            code: "FIELD_NOT_ALLOWED",
            message: "头像由 QQ 自动同步",
          });
        const checked = checkAccountName(body.name);
        if (!checked.ok) {
          // 插件预检保留有效验证码，确认邮箱归属后才区分新号缺昵称与老号免填。
          try {
            await loginOtp.endpoints.checkVerificationOTP({
              context: ctx.context,
              body: { email: body.email, otp: body.otp, type: "sign-in" },
            });
          } catch (error) {
            if (!(error instanceof APIError && error.body?.code === "USER_NOT_FOUND")) throw error;
            throw APIError.from("BAD_REQUEST", { code: checked.code, message: checked.message });
          }
        }
      }),
    },
    plugins: [
      loginOtp,
      admin({ defaultRole: "user", adminRoles: ["admin"], bannedUserMessage: "账号已被封禁" }),
      // 通行密钥：注册要求新鲜会话（插件默认 `requireSession`），封禁检查沿用 admin 插件的
      // `session.create.before` 钩子；`origin` 交给插件读取请求 Origin，与验证码登录同源判定。
      passkey({ rpID: options.passkeyRpId, rpName: "BakaGame" }),
    ],
  });
};

export type Auth = ReturnType<typeof createAuth>;

/**
 * 对浏览器开放的 Better Auth 端点白名单（相对 `AUTH_BASE_PATH`）。
 * 其余端点（注册、改资料、管理接口、自带发码……）一律 404，只能经服务端 API 调用。
 *
 * 通行密钥的七个端点必须全部经浏览器直连 Better Auth：挑战值写在签名 Cookie 与
 * `verification` 表里，oRPC 侧转发会丢掉那对 Cookie，认证就必然卡在 `CHALLENGE_NOT_FOUND`。
 * 其中改名的 `update-passkey` 只改自己库里那一行的 `name`，插件的属主校验先拒绝别人的密钥。
 */
export const AUTH_HTTP_PATHS: ReadonlySet<string> = new Set([
  "/sign-in/email-otp",
  "/get-session",
  "/sign-out",
  "/passkey/generate-register-options",
  "/passkey/verify-registration",
  "/passkey/generate-authenticate-options",
  "/passkey/verify-authentication",
  "/passkey/list-user-passkeys",
  "/passkey/delete-passkey",
  "/passkey/update-passkey",
]);
