import { describe, expect, test } from "bun:test";

import type { SmtpEnv } from "../src/config/Env";
import type { EventLogger } from "../src/infrastructure/EventLogger";
import {
  ConsoleMailer,
  createMailer,
  SmtpMailer,
  UnavailableMailer,
} from "../src/infrastructure/auth/Mailer";

const smtpEnv: SmtpEnv = {
  host: "smtp.example.com",
  port: 465,
  user: "bot@example.com",
  pass: "secret",
  from: "BakaGame <noreply@example.com>",
};

const createLogger = () => {
  const logs: Array<[string, Record<string, unknown> | undefined]> = [];
  const localLines: string[] = [];
  const logger = {
    info: (message: string, context?: Record<string, unknown>) => {
      logs.push([message, context]);
    },
    localInfo: (message: string) => {
      localLines.push(message);
    },
  } as unknown as EventLogger;
  return { logs, localLines, logger };
};

/** 用捕获型假传输替换 nodemailer 实例：只校验组装好的邮件内容，不发起真实连接。 */
const captureTransport = (mailer: SmtpMailer) => {
  const sent: Array<Record<string, unknown>> = [];
  (
    mailer as unknown as {
      transport: { sendMail(message: Record<string, unknown>): Promise<unknown> };
    }
  ).transport = {
    sendMail: async (message) => {
      sent.push(message);
      return { accepted: [message.to], rejected: [] };
    },
  };
  return sent;
};

describe("账号邮件投递", () => {
  test("SMTP 邮件的发件人、验证码与有效期组装", async () => {
    const mailer = new SmtpMailer(smtpEnv);
    const sent = captureTransport(mailer);
    await mailer.sendLoginCode({ to: "player@example.com", code: "123456" });

    expect(sent).toHaveLength(1);
    expect(sent[0].from).toBe("BakaGame <noreply@example.com>");
    expect(sent[0].to).toBe("player@example.com");
    expect(String(sent[0].subject)).toContain("123456");
    expect(String(sent[0].text)).toContain("你的 BakaGame 登录验证码是 123456");
    expect(String(sent[0].text)).toContain("5 分钟");
    expect(String(sent[0].html)).toContain("123456");
    expect(String(sent[0].html)).toContain("5 分钟");
    expect(String(sent[0].html)).toContain(
      "font-family:'Libre Baskerville','LXGW Neo ZhiSong Plus',serif"
    );
    expect(String(sent[0].html)).not.toMatch(/@font-face|url\(/i);
  });

  test("465 走隐式 TLS、其余端口走 STARTTLS 的构造分支都可建立", async () => {
    expect(new SmtpMailer(smtpEnv)).toBeInstanceOf(SmtpMailer);
    expect(new SmtpMailer({ ...smtpEnv, port: 587 })).toBeInstanceOf(SmtpMailer);
  });

  test("控制台投递只写本地明文，不进结构化导出通道", async () => {
    const { logs, localLines, logger } = createLogger();
    const mailer = createMailer({ kind: "console" }, logger);
    expect(mailer).toBeInstanceOf(ConsoleMailer);
    await mailer.sendLoginCode({ to: "dev@example.com", code: "888888" });

    // 本地联调要在终端看到验证码。
    expect(localLines).toHaveLength(1);
    expect(localLines[0]).toContain("dev@example.com");
    expect(localLines[0]).toContain("888888");
    // 结构化 info 会一路带到 OTLP / Sentry；验证码绝不能走那条路。
    expect(logs).toEqual([]);
  });

  test("未配置投递方式时发码明确失败", async () => {
    const { logger } = createLogger();
    const mailer = createMailer({ kind: "none" }, logger);
    expect(mailer).toBeInstanceOf(UnavailableMailer);
    await expect(
      mailer.sendLoginCode({ to: "a@example.com", code: "000000" })
    ).rejects.toMatchObject({
      code: "MAIL_UNAVAILABLE",
    });
  });

  test("工厂：smtp 配置返回 SMTP 投递器", () => {
    const { logger } = createLogger();
    const mailer = createMailer({ kind: "smtp", smtp: smtpEnv }, logger);
    expect(mailer).toBeInstanceOf(SmtpMailer);
  });
});
