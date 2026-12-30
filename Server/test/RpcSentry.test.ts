import { expect, spyOn, test } from "bun:test";
import * as Sentry from "@sentry/bun";
import { DrizzleQueryError } from "drizzle-orm/errors";
import type { AppEnv } from "../src/config/Env";
import { StatementTimeoutError } from "../src/infrastructure/db/StatementGuard";
import * as Release from "../src/infrastructure/Release";
import { _resetServerSentryForTest, initServerSentry } from "../src/infrastructure/Sentry";
import { createAccountTestApp } from "./AccountFixtures";
import { fakeSentryScope, fakeWithScope } from "./support/Sentry";

test("RPC 只上报一次原始异常，额外字段脱敏，业务拒绝不当成崩溃", async () => {
  const { service, rpc } = createAccountTestApp();
  const error = Object.assign(new Error("database failure", { cause: new Error("timeout") }), {
    password: "fixture-private-value",
  });
  const release = spyOn(Release, "resolveServerRelease").mockReturnValue("V0.0.0（fixture）");
  const init = spyOn(Sentry, "init").mockImplementation(() => undefined);
  const capture = spyOn(Sentry, "captureException").mockReturnValue("");
  const message = spyOn(Sentry, "captureMessage").mockReturnValue("");
  const scope = fakeSentryScope();
  const scoped = spyOn(Sentry, "withScope").mockImplementation(fakeWithScope(scope));
  const profile = spyOn(service, "publicProfile");
  try {
    initServerSentry({ sentryDsn: "https://dummy@o000000.ingest.sentry.io/100001" } as AppEnv);
    const input = { userId: "missing-player" };
    expect((await rpc("account/publicProfile", input)).status).toBe(404);
    expect(capture).not.toHaveBeenCalled();
    profile.mockRejectedValueOnce(error);
    const response = await rpc("account/publicProfile", input);
    expect(response.status).toBe(500);
    expect(response.body.code).toBe("INTERNAL_ERROR");
    expect(JSON.stringify(response)).not.toContain("database failure");
    expect(capture).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls[0]?.[0]).toBe(error);
    expect(message).not.toHaveBeenCalled();
    const extra = scope.getScopeData().extra;
    expect(extra.procedure).toBe("account.publicProfile");
    expect(JSON.stringify(extra)).toContain("timeout");
    expect(JSON.stringify(extra)).not.toContain("fixture-private-value");
    const wrapped = new Error("private query", { cause: new StatementTimeoutError(200) });
    profile.mockRejectedValueOnce(wrapped);
    const unavailable = await rpc("account/publicProfile", input);
    expect(unavailable.status).toBe(503);
    expect(unavailable.body.code).toBe("SERVICE_UNAVAILABLE");
    expect(JSON.stringify(unavailable)).not.toContain("private query");
    expect(capture).toHaveBeenCalledTimes(2);
    expect(capture.mock.calls[1]?.[0]).toBe(wrapped);
    const timeout = new DrizzleQueryError(
      "select ?",
      ["secret-profile"],
      Object.assign(new Error("connect timeout"), { code: "ETIMEDOUT" })
    );
    profile.mockRejectedValueOnce(timeout);
    const timedOut = await rpc("account/publicProfile", input);
    expect(timedOut.status).toBe(503);
    expect(timedOut.body.code).toBe("SERVICE_UNAVAILABLE");
    expect(JSON.stringify(timedOut)).not.toContain("secret-profile");
    expect(capture).toHaveBeenCalledTimes(3);
    expect(capture.mock.calls[2]?.[0]).toBe(timeout);
  } finally {
    _resetServerSentryForTest();
    profile.mockRestore();
    scoped.mockRestore();
    message.mockRestore();
    capture.mockRestore();
    init.mockRestore();
    release.mockRestore();
  }
});
