/**
 * 测试用软件认证器：按 WebAuthn 规范拼出注册（`none` 证明）与认证（ES256 签名）响应，
 * 让通行密钥的验证端点能在测试里走完整个仪式，不依赖浏览器。
 *
 * 只实现本项目用得到的最小子集：P-256 公钥、`none` 证明格式、无扩展。
 * CBOR 编码只覆盖这里出现的几种类型（整数、字节串、文本串、映射）。
 */

const encoder = new TextEncoder();

/** WebCrypto 只收以普通 ArrayBuffer 为底的视图，统一用这个窄类型。 */
type Bytes = Uint8Array<ArrayBuffer>;

const concat = (...parts: Uint8Array[]): Bytes => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

export const base64url = (bytes: Uint8Array): string => Buffer.from(bytes).toString("base64url");

const fromBase64url = (value: string): Uint8Array =>
  new Uint8Array(Buffer.from(value, "base64url"));

const sha256 = async (bytes: Bytes): Promise<Bytes> =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));

type Cbor = number | string | Uint8Array | ReadonlyMap<number | string, Cbor>;

const cborHead = (major: number, length: number): Uint8Array => {
  if (length < 24) return Uint8Array.of((major << 5) | length);
  if (length < 0x100) return Uint8Array.of((major << 5) | 24, length);
  if (length < 0x10000) return Uint8Array.of((major << 5) | 25, length >> 8, length & 0xff);
  throw new Error(`CBOR 长度超出测试编码器的范围: ${length}`);
};

const cbor = (value: Cbor): Uint8Array => {
  if (typeof value === "number") return value >= 0 ? cborHead(0, value) : cborHead(1, -1 - value);
  if (typeof value === "string") {
    const bytes = encoder.encode(value);
    return concat(cborHead(3, bytes.length), bytes);
  }
  if (value instanceof Uint8Array) return concat(cborHead(2, value.length), value);
  const entries = [...value.entries()].flatMap(([key, item]) => [cbor(key), cbor(item)]);
  return concat(cborHead(5, value.size), ...entries);
};

/** WebCrypto 的 ECDSA 签名是 r‖s 定长拼接，WebAuthn 的 ES256 要 DER 序列。 */
const derSignature = (raw: Uint8Array): Uint8Array => {
  const integer = (part: Uint8Array) => {
    let start = 0;
    while (start < part.length - 1 && part[start] === 0) start += 1;
    const trimmed = part.subarray(start);
    const body = (trimmed[0] ?? 0) & 0x80 ? concat(Uint8Array.of(0), trimmed) : trimmed;
    return concat(Uint8Array.of(0x02, body.length), body);
  };
  const sequence = concat(integer(raw.subarray(0, 32)), integer(raw.subarray(32)));
  return concat(Uint8Array.of(0x30, sequence.length), sequence);
};

const FLAG_USER_PRESENT = 0x01;
const FLAG_USER_VERIFIED = 0x04;
const FLAG_ATTESTED_DATA = 0x40;

export interface SoftAuthenticator {
  readonly credentialId: string;
  /** 回应 `generate-register-options` 拿到的挑战，产出 `verify-registration` 的 `response` 字段。 */
  register(input: { challenge: string; rpId: string; origin: string }): Promise<unknown>;
  /** 回应 `generate-authenticate-options` 拿到的挑战，产出 `verify-authentication` 的 `response` 字段。 */
  authenticate(input: {
    challenge: string;
    rpId: string;
    origin: string;
    userHandle?: string;
  }): Promise<unknown>;
}

export const createSoftAuthenticator = async (): Promise<SoftAuthenticator> => {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const jwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const rawId = crypto.getRandomValues(new Uint8Array(16));
  const credentialId = base64url(rawId);
  // COSE_Key：kty=EC2(2)，alg=ES256(-7)，crv=P-256(1)，x/y 坐标。
  const cosePublicKey = cbor(
    new Map<number, Cbor>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, fromBase64url(jwk.x ?? "")],
      [-3, fromBase64url(jwk.y ?? "")],
    ])
  );
  let signCount = 0;

  const clientData = (type: string, challenge: string, origin: string) =>
    encoder.encode(JSON.stringify({ type, challenge, origin, crossOrigin: false }));

  return {
    credentialId,
    async register({ challenge, rpId, origin }) {
      const authData = concat(
        await sha256(encoder.encode(rpId)),
        Uint8Array.of(FLAG_USER_PRESENT | FLAG_USER_VERIFIED | FLAG_ATTESTED_DATA),
        new Uint8Array(4),
        new Uint8Array(16),
        Uint8Array.of(rawId.length >> 8, rawId.length & 0xff),
        rawId,
        cosePublicKey
      );
      const attestationObject = cbor(
        new Map<string, Cbor>([
          ["fmt", "none"],
          ["attStmt", new Map()],
          ["authData", authData],
        ])
      );
      return {
        id: credentialId,
        rawId: credentialId,
        type: "public-key",
        response: {
          clientDataJSON: base64url(clientData("webauthn.create", challenge, origin)),
          attestationObject: base64url(attestationObject),
          transports: ["internal"],
        },
        clientExtensionResults: {},
        authenticatorAttachment: "platform",
      };
    },
    async authenticate({ challenge, rpId, origin, userHandle }) {
      signCount += 1;
      const authenticatorData = concat(
        await sha256(encoder.encode(rpId)),
        Uint8Array.of(FLAG_USER_PRESENT | FLAG_USER_VERIFIED),
        Uint8Array.of(
          signCount >>> 24,
          (signCount >>> 16) & 0xff,
          (signCount >>> 8) & 0xff,
          signCount & 0xff
        )
      );
      const clientDataJSON = clientData("webauthn.get", challenge, origin);
      const signed = concat(authenticatorData, await sha256(clientDataJSON));
      const signature = new Uint8Array(
        await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, signed)
      );
      return {
        id: credentialId,
        rawId: credentialId,
        type: "public-key",
        response: {
          clientDataJSON: base64url(clientDataJSON),
          authenticatorData: base64url(authenticatorData),
          signature: base64url(derSignature(signature)),
          ...(userHandle ? { userHandle } : {}),
        },
        clientExtensionResults: {},
        authenticatorAttachment: "platform",
      };
    },
  };
};
