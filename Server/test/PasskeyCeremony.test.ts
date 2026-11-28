import { describe, expect, test } from "bun:test";

import { createAccountTestApp } from "./AccountFixtures";
import { createSoftAuthenticator } from "./support/SoftAuthenticator";

/**
 * 通行密钥的完整仪式：注册 → 认证，经真实的 Better Auth 验证端点走一遍。
 *
 * 生产的形状是「前端页面与后端不同主机」：仪式里浏览器报告的 origin 是前端，
 * 后端的 baseURL 是另一台主机。插件按配置决定接受哪些 origin（baseURL 加上来源白名单里
 * 精确列出的前端 origin），这条链路在依赖升级时最容易悄悄断掉，只测选项生成端点看不出来。
 */
const CLIENT = "https://game.example.com";
const RP_ID = "game.example.com";
const QQ = "123456789";

/** 按 Cookie 名合并多次响应的 Set-Cookie，模拟浏览器的 Cookie 罐。 */
class CookieJar {
  private readonly values = new Map<string, string>();

  absorb(response: Response): void {
    for (const item of response.headers.getSetCookie()) {
      const pair = item.split(";")[0] ?? "";
      const at = pair.indexOf("=");
      if (at > 0) this.values.set(pair.slice(0, at), pair.slice(at + 1));
    }
  }

  header(): string {
    return [...this.values].map(([name, value]) => `${name}=${value}`).join("; ");
  }

  names(): string[] {
    return [...this.values.keys()];
  }
}

const setup = async () => {
  const { app, signIn, db } = createAccountTestApp({ clientUrl: CLIENT });
  const request = async (
    jar: CookieJar,
    path: string,
    init: { body?: unknown; origin?: string } = {}
  ) => {
    const response = await app.handle(
      new Request(`http://localhost/api/auth${path}`, {
        method: init.body === undefined ? "GET" : "POST",
        headers: {
          origin: init.origin ?? CLIENT,
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
          ...(jar.header() ? { cookie: jar.header() } : {}),
        },
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      })
    );
    jar.absorb(response);
    return response;
  };

  const owner = new CookieJar();
  owner.absorb((await signIn(QQ, "玩家")).response);
  const authenticator = await createSoftAuthenticator();

  const register = async (origin = CLIENT) => {
    const options = (await (await request(owner, "/passkey/generate-register-options")).json()) as {
      challenge: string;
      rp: { id: string };
    };
    expect(options.rp.id).toBe(RP_ID);
    const response = await authenticator.register({
      challenge: options.challenge,
      rpId: options.rp.id,
      origin,
    });
    return request(owner, "/passkey/verify-registration", { body: { response, name: "测试密钥" } });
  };

  const authenticate = async (origin = CLIENT) => {
    const visitor = new CookieJar();
    const options = (await (
      await request(visitor, "/passkey/generate-authenticate-options")
    ).json()) as { challenge: string; rpId: string };
    const response = await authenticator.authenticate({
      challenge: options.challenge,
      rpId: options.rpId,
      origin,
    });
    const verified = await request(visitor, "/passkey/verify-authentication", {
      body: { response },
    });
    return { verified, visitor };
  };

  return { db, request, register, authenticate, authenticator };
};

describe("通行密钥仪式", () => {
  test("前端与后端不同主机：注册后能用同一把密钥登录拿到会话", async () => {
    const { db, request, register, authenticate, authenticator } = await setup();

    const registered = await register();
    expect(registered.status).toBe(200);
    const rows = db.passkey as Array<{ credentialID: string; name: string | null }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ credentialID: authenticator.credentialId, name: "测试密钥" });

    const { verified, visitor } = await authenticate();
    expect(verified.status).toBe(200);
    expect(visitor.names().some((name) => name.includes("session_token"))).toBe(true);
    const session = (await (await request(visitor, "/get-session")).json()) as {
      user: { email: string };
    };
    expect(session.user.email).toBe(`${QQ}@qq.com`);
  });

  test("仪式报告的 origin 不在来源白名单里：注册与认证都拒绝", async () => {
    const { db, register, authenticate } = await setup();
    const foreign = "https://evil.example.com";

    expect((await register(foreign)).status).toBe(400);
    expect(db.passkey).toHaveLength(0);

    expect((await register()).status).toBe(200);
    const { verified, visitor } = await authenticate(foreign);
    expect(verified.status).toBeGreaterThanOrEqual(400);
    expect(visitor.names().some((name) => name.includes("session_token"))).toBe(false);
  });
});
