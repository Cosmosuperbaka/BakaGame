import { describe, expect, test } from "bun:test";

import { WhoIsFakerService } from "../src/application/WhoIsFakerService";
import type { AppEnv } from "../src/config/Env";
import { EventLogger } from "../src/infrastructure/EventLogger";
import {
  SensitiveTextFilter,
  setSensitiveTextFilterForTest,
} from "../src/infrastructure/SensitiveText";
import { ACCOUNT_NAME_CHANGE_COOLDOWN_MS } from "../src/shared/Account";
import { createAccountTestApp } from "./AccountFixtures";
import { createTestApp } from "./AppFixtures";
import { until } from "./support/Until";

const QQ = "123456789";
const EMAIL = `${QQ}@qq.com`;

const clock = (start = Date.UTC(2026, 9, 20)) => {
  let current = start;
  return {
    now: () => current,
    advance: (ms: number) => {
      current += ms;
    },
  };
};

describe("账号系统未启用", () => {
  test("登录、RPC 与头像路由统一回 503 ACCOUNT_DISABLED", async () => {
    const env = {
      clientUrl: "http://localhost:5173",
      serverUrl: "http://localhost:4850",
      serverListenHost: "127.0.0.1",
      serverPort: 0,
      bangumiApiUrl: "https://api.bgm.tv",
      bangumiImageUrl: "",
    } satisfies AppEnv;
    const logger = new EventLogger(() => {});
    const { app } = createTestApp({
      env,
      logger,
      games: { faker: new WhoIsFakerService({ eventLogger: logger }) },
    });
    for (const url of ["/api/auth/get-session", "/api/account/avatar/someone"]) {
      const response = await app.handle(new Request(`http://localhost${url}`));
      expect(response.status).toBe(503);
      const body = (await response.json()) as { error?: { code?: string; traceId?: string } };
      expect(body.error?.code).toBe("ACCOUNT_DISABLED");
      // 停用体是手写 `Response` 产出的，全局 mapResponse 必须把追踪号补到响应头上，
      // 并让体里的 `traceId` 与响应头一致，否则运维拿着 503 查不到同一次请求的日志。
      const traceId = response.headers.get("x-trace-id") ?? "";
      expect(traceId).not.toBe("");
      expect(body.error?.traceId).toBe(traceId);
    }
    // RPC 按 oRPC 错误编码，客户端解出的 ORPCError.code 即 ACCOUNT_DISABLED。
    const rpc = await app.handle(
      new Request("http://localhost/api/rpc/account/me", { method: "POST" })
    );
    expect(rpc.status).toBe(503);
    expect(await rpc.json()).toEqual({
      json: { defined: false, code: "ACCOUNT_DISABLED", status: 503, message: "账号系统未启用" },
    });
    expect(rpc.headers.get("x-trace-id")).not.toBe("");
  });
});

describe("账号路由限流", () => {
  const disabledApp = () => {
    const env = {
      clientUrl: "http://localhost:5173",
      serverUrl: "http://localhost:4850",
      serverListenHost: "127.0.0.1",
      serverPort: 0,
      bangumiApiUrl: "https://api.bgm.tv",
      bangumiImageUrl: "",
    } satisfies AppEnv;
    const logger = new EventLogger(() => {});
    return createTestApp({
      env,
      logger,
      games: { faker: new WhoIsFakerService({ eventLogger: logger }) },
    }).app;
  };

  test("RPC 与 Better Auth 共用同一份客户端额度，超限回 429 并带 Retry-After", async () => {
    const app = disabledApp();
    const callRpc = () =>
      app.handle(new Request("http://localhost/api/rpc/account/me", { method: "POST" }));
    // 额度内不因限流改变语义：账号停用仍是 503。
    for (let i = 0; i < 200; i += 1) expect((await callRpc()).status).toBe(503);

    let status = 503;
    for (let i = 200; i < 302 && status === 503; i += 1) {
      const response = await callRpc();
      status = response.status;
      if (status === 429) {
        expect(response.headers.get("retry-after")).toBe("60");
        // 被拒时还要说清是哪个桶、还剩多少、什么时候恢复：只有 Retry-After 的调用方无法判断该缩并发还是该退避。
        expect(response.headers.get("x-ratelimit-limit")).toBe("300");
        expect(response.headers.get("x-ratelimit-remaining")).toBe("0");
        expect(response.headers.get("x-trace-id")).not.toBe("");
        expect(await response.json()).toEqual({
          json: {
            defined: false,
            code: "RATE_LIMITED",
            status: 429,
            message: "请求过于频繁，请稍后重试",
          },
        });
      }
    }
    expect(status).toBe(429);
    // 同一桶覆盖两族路由：登录侧不能绕过 RPC 侧已经用完的额度。
    const auth = await app.handle(new Request("http://localhost/api/auth/get-session"));
    expect(auth.status).toBe(429);
    expect(await auth.json()).toMatchObject({ error: { code: "RATE_LIMITED" } });
  });
});

describe("验证码登录", () => {
  test("新号以自填昵称注册（经统一清洗）；成功后派生 QQ 号与站内头像", async () => {
    const { app, rpc, mailer, avatarFetcher } = createAccountTestApp();
    const sent = await rpc("account/requestLoginCode", { qqNumber: QQ });
    expect(sent).toEqual({ status: 200, body: { registered: false, resendAfterSeconds: 60 } });
    const code = mailer.lastCodeFor(EMAIL);
    expect(code).toMatch(/^\d{6}$/);

    const ok = await app.handle(
      new Request("http://localhost/api/auth/sign-in/email-otp", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:5173" },
        body: JSON.stringify({ email: EMAIL, otp: code, name: "  笨蛋\u200b   玩家  " }),
      })
    );
    expect(ok.status).toBe(200);
    const cookie = ok.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");
    expect(cookie).toContain("bakagame.session_token=");

    const me = await rpc("account/me", undefined, cookie);
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ name: "笨蛋 玩家", qqNumber: QQ, showQq: false, role: "user" });
    // 注册时刻计作一次改名：改名冷却从注册起算。
    expect(typeof me.body.nameChangedAt).toBe("string");
    expect(String(me.body.image)).toMatch(/^\/api\/account\/avatar\/[^?]+\?v=[0-9a-f]{16}$/);
    expect(String(me.body.image)).not.toContain(QQ);
    expect(avatarFetcher.calls).toHaveLength(1);
  });

  test("新号缺昵称或昵称含敏感词时在消耗验证码之前拒绝，改正后同一枚验证码仍可注册", async () => {
    setSensitiveTextFilterForTest(new SensitiveTextFilter(["占位违禁词"]));
    try {
      const { app, rpc, mailer } = createAccountTestApp();
      await rpc("account/requestLoginCode", { qqNumber: QQ });
      const code = mailer.lastCodeFor(EMAIL);
      const signIn = (body: Record<string, unknown>) =>
        app.handle(
          new Request("http://localhost/api/auth/sign-in/email-otp", {
            method: "POST",
            headers: { "content-type": "application/json", origin: "http://localhost:5173" },
            body: JSON.stringify({ email: EMAIL, otp: code, ...body }),
          })
        );
      const incorrect = await signIn({ otp: code === "000000" ? "111111" : "000000" });
      expect(await incorrect.json()).toMatchObject({ code: "INVALID_OTP" });
      for (const body of [{}, { name: "  \u200b  " }]) {
        const missing = await signIn(body);
        expect(missing.status).toBe(400);
        expect(await missing.json()).toMatchObject({
          code: "ACCOUNT_NAME_REQUIRED",
          message: "请填写账号昵称",
        });
      }
      const sensitive = await signIn({ name: "我是占位 违禁词" });
      expect(sensitive.status).toBe(400);
      expect(await sensitive.json()).toMatchObject({
        code: "TEXT_SENSITIVE",
        message: "内容包含不允许的词语，请修改",
      });
      // 验证码只允许尝试三次：上面三次被拒若消耗了尝试次数，这一次必然失败。
      const ok = await signIn({ name: "正经玩家" });
      expect(ok.status).toBe(200);
    } finally {
      setSensitiveTextFilterForTest(undefined);
    }
  });

  test("老号登录不需要也不采用昵称", async () => {
    const time = clock();
    const { app, rpc, mailer, signIn } = createAccountTestApp({ now: time.now });
    await signIn(QQ, "老玩家");
    time.advance(61_000);
    expect(await rpc("account/requestLoginCode", { qqNumber: QQ })).toMatchObject({
      status: 200,
      body: { registered: true },
    });
    const response = await app.handle(
      new Request("http://localhost/api/auth/sign-in/email-otp", {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:5173" },
        body: JSON.stringify({ email: EMAIL, otp: mailer.lastCodeFor(EMAIL) }),
      })
    );
    expect(response.status).toBe(200);
    const cookie = response.headers
      .getSetCookie()
      .map((item) => item.split(";")[0])
      .join("; ");
    expect((await rpc("account/me", undefined, cookie)).body).toMatchObject({ name: "老玩家" });
  });

  test("非 QQ 邮箱、客户端自带头像与非白名单端点均被拒绝", async () => {
    const { app } = createAccountTestApp();
    const post = (path: string, body: unknown) =>
      app.handle(
        new Request(`http://localhost/api/auth${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:5173" },
          body: JSON.stringify(body),
        })
      );
    const foreign = await post("/sign-in/email-otp", {
      email: "someone@example.com",
      otp: "123456",
      name: "x",
    });
    expect(foreign.status).toBe(400);
    expect(await foreign.json()).toMatchObject({ code: "INVALID_QQ_EMAIL" });
    const withImage = await post("/sign-in/email-otp", {
      email: EMAIL,
      otp: "123456",
      name: "x",
      image: "https://evil.example/a.png",
    });
    expect(withImage.status).toBe(400);
    expect(await withImage.json()).toMatchObject({ code: "FIELD_NOT_ALLOWED" });
    for (const path of [
      "/sign-up/email",
      "/email-otp/send-verification-otp",
      "/update-user",
      "/admin/list-users",
    ]) {
      expect((await post(path, {})).status).toBe(404);
    }
  });

  test("同一 QQ 号 60 秒内只发一次码，已注册账号返回 registered", async () => {
    const time = clock();
    const { rpc, signIn } = createAccountTestApp({ now: time.now });
    await signIn(QQ, "玩家");
    time.advance(61_000);
    expect(await rpc("account/requestLoginCode", { qqNumber: QQ })).toMatchObject({
      status: 200,
      body: { registered: true },
    });
    const limited = await rpc("account/requestLoginCode", { qqNumber: QQ });
    expect(limited.status).toBe(429);
    expect(limited.body).toMatchObject({ code: "RATE_LIMITED" });
    expect((await rpc("account/requestLoginCode", { qqNumber: "0123" })).status).toBe(400);
  });

  test("邮件投递失败明确返回 503 MAIL_UNAVAILABLE", async () => {
    const { rpc, mailer } = createAccountTestApp();
    mailer.failNext = true;
    const response = await rpc("account/requestLoginCode", { qqNumber: QQ });
    expect(response.status).toBe(503);
    expect(response.body).toMatchObject({ code: "MAIL_UNAVAILABLE" });
  });

  test("ADMIN_QQ 在建号时与启动引导时都提升为管理员", async () => {
    const first = createAccountTestApp({ adminQqNumbers: [QQ] });
    const { cookie } = await first.signIn(QQ, "站长");
    expect((await first.rpc("account/me", undefined, cookie)).body).toMatchObject({
      role: "admin",
    });

    const second = createAccountTestApp();
    const existing = await second.signIn("987654321", "老玩家");
    expect((await second.rpc("account/me", undefined, existing.cookie)).body).toMatchObject({
      role: "user",
    });
    await second.service.promoteAdmins(["987654321"]);
    expect((await second.rpc("account/me", undefined, existing.cookie)).body).toMatchObject({
      role: "admin",
    });
  });

  test("查得到账号的管理身份、QQ 号与昵称，账号不存在时没有结果", async () => {
    const { rpc, service, signIn } = createAccountTestApp({ adminQqNumbers: [QQ] });
    const identityOf = async (qqNumber: string, name: string) => {
      const { cookie } = await signIn(qqNumber, name);
      const { body } = await rpc("account/me", undefined, cookie);
      return service.identityOf((body as { id: string }).id);
    };
    expect(await identityOf(QQ, "站长")).toEqual({
      admin: true,
      builder: false,
      qqNumber: QQ,
      name: "站长",
    });
    expect(await identityOf("987654321", "老玩家")).toEqual({
      admin: false,
      builder: false,
      qqNumber: "987654321",
      name: "老玩家",
    });
    expect(await service.identityOf("missing")).toBeNull();
  });

  test("被封禁的账号在锦标赛里没有任何身份，解封后恢复", async () => {
    const { auth, rpc, service, signIn } = createAccountTestApp();
    const { cookie } = await signIn(QQ, "老玩家");
    const { id } = (await rpc("account/me", undefined, cookie)).body as { id: string };
    const { internalAdapter } = await auth.$context;
    await internalAdapter.updateUser(id, { banned: true });
    expect(await service.identityOf(id)).toBeNull();
    await internalAdapter.updateUser(id, { banned: false });
    expect(await service.identityOf(id)).toMatchObject({ builder: false, qqNumber: QQ });
  });

  test("有共建者徽章才能办赛，收回后立刻失效", async () => {
    const { badges, rpc, service, signIn } = createAccountTestApp();
    const { cookie } = await signIn(QQ, "老玩家");
    const { id } = (await rpc("account/me", undefined, cookie)).body as { id: string };
    await badges.grant(id, "contributor", null, new Date());
    expect(await service.identityOf(id)).toMatchObject({ builder: false });
    await badges.grant(id, "builder", null, new Date());
    expect(await service.identityOf(id)).toMatchObject({ builder: true });
    await badges.revoke(id, "builder");
    expect(await service.identityOf(id)).toMatchObject({ builder: false });
  });

  test("按 QQ 号批量找账号：没注册的与被封禁的不在结果里", async () => {
    const { auth, rpc, service, signIn } = createAccountTestApp();
    const idOf = async (qqNumber: string) => {
      const { cookie } = await signIn(qqNumber, `玩家${qqNumber.slice(-3)}`);
      return ((await rpc("account/me", undefined, cookie)).body as { id: string }).id;
    };
    const first = await idOf(QQ);
    const banned = await idOf("987654321");
    const { internalAdapter } = await auth.$context;
    await internalAdapter.updateUser(banned, { banned: true });
    const found = await service.idsOfQqNumbers([QQ, "987654321", "555666777"]);
    expect([...found]).toEqual([[QQ, first]]);
    expect(await service.idsOfQqNumbers([])).toEqual(new Map());
  });
});

describe("通行密钥端点", () => {
  // 前端与后端不同主机才是生产的真实形状：rpID 误取后端域名时，同主机的用例照样绿。
  const CLIENT = "https://game.example.com";

  const authRequest = (
    app: ReturnType<typeof createAccountTestApp>["app"],
    path: string,
    init: { method?: string; cookie?: string; body?: unknown } = {}
  ) =>
    app.handle(
      new Request(`http://localhost/api/auth${path}`, {
        method: init.method ?? "GET",
        headers: {
          origin: CLIENT,
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...(init.cookie ? { cookie: init.cookie } : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      })
    );

  test("认证与注册选项的 rp.id 取前端域名，挑战写进签名 Cookie", async () => {
    const { app, signIn } = createAccountTestApp({ clientUrl: CLIENT });
    const anonymous = await authRequest(app, "/passkey/generate-authenticate-options");
    expect(anonymous.status).toBe(200);
    expect(await anonymous.json()).toMatchObject({ rpId: "game.example.com" });
    // 挑战值只存在 Cookie 与 verification 表里：代理丢 cookie 就会卡在 CHALLENGE_NOT_FOUND。
    expect(anonymous.headers.getSetCookie().join(";")).toContain("passkey");

    const { cookie } = await signIn(QQ, "玩家");
    const register = await authRequest(app, "/passkey/generate-register-options", { cookie });
    expect(register.status).toBe(200);
    const options = (await register.json()) as { rp: { id: string }; user: { id: string } };
    expect(options.rp.id).toBe("game.example.com");
    expect(options.user.id).toBeTruthy();
  });

  test("密钥列表与改名都只认自己的会话与密钥", async () => {
    const { app, signIn, db } = createAccountTestApp({ clientUrl: CLIENT });
    expect((await authRequest(app, "/passkey/list-user-passkeys")).status).toBe(401);
    expect(
      (
        await authRequest(app, "/passkey/update-passkey", {
          method: "POST",
          body: { id: "x", name: "y" },
        })
      ).status
    ).toBe(401);

    const { cookie } = await signIn(QQ, "玩家");
    const otherCookie = (await signIn("90002", "别人")).cookie;
    const rows = db.passkey as Record<string, unknown>[];
    const userIdOf = async (value: string) => {
      const response = await authRequest(app, "/get-session", { cookie: value });
      const body = (await response.json()) as { user: { id: string } };
      return body.user.id;
    };
    const plant = (id: string, userId: string) =>
      rows.push({
        id,
        userId,
        name: null,
        credentialID: `cred-${id}`,
        publicKey: "cGFzcmtleS1maXh0dXJl",
        counter: 0,
        deviceType: "platform",
        backedUp: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
    plant("pk-mine", await userIdOf(cookie));
    plant("pk-other", await userIdOf(otherCookie));

    const renamed = await authRequest(app, "/passkey/update-passkey", {
      method: "POST",
      cookie,
      body: { id: "pk-mine", name: "办公室电脑" },
    });
    expect(renamed.status).toBe(200);
    const list = await authRequest(app, "/passkey/list-user-passkeys", { cookie });
    expect(await list.json()).toMatchObject([{ id: "pk-mine", name: "办公室电脑" }]);

    // 别人库里的密钥：插件的属主校验拦下来（UNAUTHORIZED 而非 404），那一行的 name 仍是空
    const foreign = await authRequest(app, "/passkey/update-passkey", {
      method: "POST",
      cookie,
      body: { id: "pk-other", name: "我的" },
    });
    expect(foreign.status).toBe(401);
    expect(rows.find((row) => row.id === "pk-other")?.name).toBeNull();
    // 空白名不落库：列里仍是有名字的那条
    expect(
      (
        await authRequest(app, "/passkey/update-passkey", {
          method: "POST",
          cookie,
          body: { id: "pk-mine", name: "   " },
        })
      ).status
    ).toBe(400);
    expect(rows.find((row) => row.id === "pk-mine")?.name).toBe("办公室电脑");
  });
});

describe("资料与头像", () => {
  test("QQ 号默认隐藏，本人公开后资料卡才显示；未登录不能改资料", async () => {
    const { rpc, signIn } = createAccountTestApp();
    const { cookie } = await signIn(QQ, "玩家");
    const me = await rpc("account/me", undefined, cookie);
    const userId = String(me.body.id);
    expect((await rpc("account/publicProfile", { userId })).body).toMatchObject({
      name: "玩家",
      qqNumber: null,
    });

    expect((await rpc("account/updateProfile", { showQq: true })).status).toBe(401);
    const updated = await rpc("account/updateProfile", { showQq: true }, cookie);
    expect(updated.body).toMatchObject({ showQq: true, name: "玩家" });
    expect((await rpc("account/publicProfile", { userId })).body).toMatchObject({
      name: "玩家",
      qqNumber: QQ,
    });
    expect((await rpc("account/publicProfile", { userId: "missing" })).status).toBe(404);
  });

  test("改名 7 天一次：冷却从注册起算，同名不消耗冷却，冷却中回带时间的业务错误", async () => {
    const time = clock(Date.UTC(2026, 10, 20, 4, 0));
    const { rpc, signIn, db } = createAccountTestApp({ now: time.now });
    const { cookie } = await signIn(QQ, "玩家");
    // 建号钩子用真实时钟记注册时刻：钉成夹具时钟的当前时刻，冷却终点才可断言。
    for (const row of db.user as Array<{ nameChangedAt?: Date | null }>)
      row.nameChangedAt = new Date(time.now());
    const rename = (name: string, extra: Record<string, unknown> = {}) =>
      rpc("account/updateProfile", { name, ...extra }, cookie);

    // 注册即计一次改名：冷却内改名被拒，文案给出北京时间的可改时刻，公开开关也不生效。
    const early = await rename("新名字", { showQq: true });
    expect(early.status).toBe(409);
    expect(early.body).toMatchObject({
      code: "NAME_CHANGE_COOLDOWN",
      message: "账号昵称每 7 天只能修改一次，11月27日 12:00 后可再次修改",
    });
    expect((await rpc("account/me", undefined, cookie)).body).toMatchObject({
      name: "玩家",
      showQq: false,
    });
    // 清洗后与当前昵称相同视为未修改：冷却内也不报错，其余字段照常保存。
    expect(await rename("  玩家 ", { showQq: true })).toMatchObject({
      status: 200,
      body: { name: "玩家", showQq: true },
    });

    time.advance(ACCOUNT_NAME_CHANGE_COOLDOWN_MS - 1);
    expect((await rename("新名字")).body).toMatchObject({ code: "NAME_CHANGE_COOLDOWN" });
    time.advance(1);
    const renamed = await rename("  新\u200b 名字  ");
    expect(renamed).toMatchObject({ status: 200, body: { name: "新 名字" } });
    expect(renamed.body.nameChangedAt).toBe(new Date(time.now()).toISOString());
    expect((await rename("再改一次")).body).toMatchObject({ code: "NAME_CHANGE_COOLDOWN" });
    expect((await rename("   ")).body).toMatchObject({ code: "ACCOUNT_NAME_REQUIRED" });
  });

  test("从未改过名的老账号第一次改名不受冷却限制", async () => {
    const { rpc, signIn, db } = createAccountTestApp();
    const { cookie } = await signIn(QQ, "老玩家");
    // 改名功能上线前注册的账号没有改名时刻。
    for (const row of db.user as Array<{ nameChangedAt?: Date | null }>) row.nameChangedAt = null;
    expect((await rpc("account/me", undefined, cookie)).body).toMatchObject({
      nameChangedAt: null,
    });
    expect(await rpc("account/updateProfile", { name: "自己取的名" }, cookie)).toMatchObject({
      status: 200,
      body: { name: "自己取的名" },
    });
    expect((await rpc("account/updateProfile", { name: "又想改" }, cookie)).body).toMatchObject({
      code: "NAME_CHANGE_COOLDOWN",
    });
  });

  test("改名过敏感词检测，命中即拒绝且不写入", async () => {
    setSensitiveTextFilterForTest(new SensitiveTextFilter(["占位违禁词"]));
    try {
      const { rpc, signIn, db } = createAccountTestApp();
      const { cookie } = await signIn(QQ, "玩家");
      for (const row of db.user as Array<{ nameChangedAt?: Date | null }>) row.nameChangedAt = null;
      const rejected = await rpc("account/updateProfile", { name: "占位违禁词" }, cookie);
      expect(rejected.status).toBe(400);
      expect(rejected.body).toMatchObject({ code: "TEXT_SENSITIVE" });
      expect((await rpc("account/me", undefined, cookie)).body).toMatchObject({
        name: "玩家",
        nameChangedAt: null,
      });
    } finally {
      setSensitiveTextFilterForTest(undefined);
    }
  });

  test("跨站表单与无类型请求体不能带着 Cookie 调写过程（CSRF）", async () => {
    const { app, rpc, signIn } = createAccountTestApp();
    const { cookie } = await signIn(QQ, "玩家");
    const userId = String((await rpc("account/me", undefined, cookie)).body.id);
    const payload = JSON.stringify({ json: { showQq: true } });
    const form = new FormData();
    form.set("data", payload);
    // 一张跨站 HTML 表单（multipart）与一个不带类型的 Blob：两者都不触发 CORS 预检。
    for (const body of [form, new Blob([payload])]) {
      const response = await app.handle(
        new Request("http://localhost/api/rpc/account/updateProfile", {
          method: "POST",
          headers: { cookie, origin: "https://attacker.example.com" },
          body,
        })
      );
      expect(response.status).toBe(415);
      expect(await response.json()).toMatchObject({ json: { code: "UNSUPPORTED_MEDIA_TYPE" } });
    }
    expect((await rpc("account/publicProfile", { userId })).body).toMatchObject({ qqNumber: null });
  });

  test("头像按访问节流刷新，版本变化后换 URL；当前版本可永久缓存", async () => {
    const time = clock();
    const { app, rpc, signIn, avatarFetcher } = createAccountTestApp({ now: time.now });
    const { cookie } = await signIn(QQ, "玩家");
    const firstImage = String((await rpc("account/me", undefined, cookie)).body.image);
    expect(String((await rpc("account/me", undefined, cookie)).body.image)).toBe(firstImage);
    expect(avatarFetcher.calls).toHaveLength(1);

    const current = await app.handle(new Request(`http://localhost${firstImage}`));
    expect(current.status).toBe(200);
    expect(current.headers.get("content-type")).toBe("image/jpeg");
    expect(current.headers.get("cache-control")).toContain("immutable");
    expect(await current.text()).toBe(`avatar:${QQ}:1:640`);
    const small = await app.handle(new Request(`http://localhost${firstImage}&size=100`));
    expect(await small.text()).toBe(`avatar:${QQ}:1:100`);

    avatarFetcher.bump(QQ);
    time.advance(11 * 60 * 1000);
    const secondImage = String((await rpc("account/me", undefined, cookie)).body.image);
    expect(secondImage).not.toBe(firstImage);
    const stale = await app.handle(new Request(`http://localhost${firstImage}`));
    expect(stale.headers.get("cache-control")).toBe("public, max-age=300");
    expect(
      (await app.handle(new Request("http://localhost/api/account/avatar/missing"))).status
    ).toBe(404);
  });
});

describe("游戏内账号身份", () => {
  const openRoom = async (port: number, cookie?: string) => {
    // Bun 的 WebSocket 支持自定义握手头，用来模拟浏览器自动携带的会话 Cookie。
    const socket = new WebSocket(`ws://127.0.0.1:${port}/api/whoisfaker/ws`, {
      headers: { origin: "http://localhost:5173", ...(cookie ? { cookie } : {}) },
    } as unknown as string[]);
    const messages: Array<{
      event?: string;
      payload?: { mode?: string; state?: { players?: Array<Record<string, unknown>> } };
    }> = [];
    socket.addEventListener("message", (event: MessageEvent<string>) =>
      messages.push(JSON.parse(event.data))
    );
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener("open", () => resolve(), { once: true });
      socket.addEventListener("error", () => reject(new Error("WebSocket 打开失败")), {
        once: true,
      });
    });
    socket.send(
      JSON.stringify({
        id: "create",
        type: "room.create",
        payload: {
          roomId: String(4000 + Math.floor(Math.random() * 5000)),
          name: "账号房",
          visibility: "public",
          allowSpectators: true,
          userName: "游戏昵称",
        },
      })
    );
    try {
      const snapshot = await until(
        "房间快照没有下发",
        () =>
          messages.find((item) => item.event === "room.snapshot" && item.payload?.mode === "full"),
        { timeoutMs: 3_000, intervalMs: 20 }
      );
      return snapshot.payload!.state!.players![0]!;
    } catch (error) {
      throw new Error(`等待房间快照超时: ${JSON.stringify(messages).slice(0, 300)}`, {
        cause: error,
      });
    } finally {
      socket.close();
    }
  };

  test("登录玩家的房间快照只带用户 ID 与站内头像，游客不带账号", async () => {
    const { app, rpc, signIn } = createAccountTestApp();
    const { cookie } = await signIn(QQ, "账号昵称");
    const me = (await rpc("account/me", undefined, cookie)).body;
    const server = app.listen({ hostname: "127.0.0.1", port: 0 });
    try {
      const port = server.server!.port!;
      const player = await openRoom(port, cookie);
      expect(player).toMatchObject({
        name: "游戏昵称",
        account: { userId: me.id, image: me.image },
      });
      expect(JSON.stringify(player)).not.toContain(QQ);
      expect((await openRoom(port)).account).toBeUndefined();
      expect((await openRoom(port, "bakagame.session_token=forged")).account).toBeUndefined();
    } finally {
      await server.stop(true);
    }
  });
});
