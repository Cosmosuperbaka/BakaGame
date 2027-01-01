import { expect } from "bun:test";
import { generateKeyPairSync, sign } from "node:crypto";

/** 走真实的注册、挑战和换票路由。每次使用独立的测试密钥，网页连接不经过这里。 */
export async function issueDesktopTicket(
  baseUrl: string,
  send: (request: Request) => Promise<Response>
): Promise<Record<string, unknown> & { ticket: string }> {
  const post = async (path: string, body: unknown) => {
    const response = await send(
      new Request(`${baseUrl}/api/client/${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-real-ip": "203.0.113.30" },
        body: JSON.stringify(body),
        redirect: "error",
      })
    );
    expect(response.status).toBe(200);
    return (await response.json()) as Record<string, unknown>;
  };
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const identity = {
    clientType: "desktop",
    clientVersion: "0.1.1",
    selfCheck: { hardFail: [], softFail: [], keyProtection: "software" },
  };
  const { clientId } = await post("register", {
    ...identity,
    platform: "windows",
    keyAlgorithm: "ed25519",
    publicKey: publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64"),
  });
  const { challenge } = await post("challenge", { clientId });
  const result = await post("attest", {
    ...identity,
    clientId,
    challenge,
    signature: sign(null, Buffer.from(challenge as string, "ascii"), privateKey).toString("base64"),
  });
  expect(typeof result.ticket).toBe("string");
  return { ...result, ticket: result.ticket as string };
}
