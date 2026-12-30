import { expect, test } from "bun:test";
import { tmpdir } from "node:os";
import { isolatedEnvironment, isolatedServerPorts } from "./IsolatedServer";

test("浏览器隔离启动保留默认端口，显式端口只生成回环地址且不接收宿主配置", () => {
  expect(isolatedServerPorts([])).toEqual({ port: 4850, clientPort: 5173 });
  const { port, clientPort } = isolatedServerPorts(["25171", "25170"]);
  const env = isolatedEnvironment(
    {
      SERVER_LISTEN_HOST: "0.0.0.0",
      SERVER_URL: "https://example.com",
      CLIENT_URL: "https://example.com",
      BAKAGAME_E2E_BASE_PORT: "20000",
    },
    port,
    tmpdir(),
    "fixture",
    clientPort
  );
  expect(env.SERVER_PORT).toBe("25171");
  expect(env.SERVER_LISTEN_HOST).toBe("127.0.0.1");
  expect(env.SERVER_URL).toBe("http://127.0.0.1:25171");
  expect(env.CLIENT_URL).toBe("http://127.0.0.1:25170");
  expect(env.BAKAGAME_E2E_BASE_PORT).toBeUndefined();
});

test("隔离服务拒绝缺失、冲突、越界、非十进制端口与多余参数", () => {
  expect(isolatedServerPorts(["65535", "1024"])).toEqual({ port: 65535, clientPort: 1024 });
  for (const args of [
    ["25171"],
    ["25171", "25171"],
    ["25171", "25170", "example.com"],
    ["1023", "25170"],
    ["25171", "65536"],
    ["02517", "25170"],
    ["25171", "25170.5"],
    ["1e4", "25170"],
    ["25171", "127.0.0.1:25170"],
    ["25171", "25170 --host 0.0.0.0"],
  ]) {
    expect(() => isolatedServerPorts(args)).toThrow("隔离服务需要两个不同的十进制端口");
  }
});
