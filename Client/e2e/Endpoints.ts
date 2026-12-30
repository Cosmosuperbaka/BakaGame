// Playwright、Node 构建和预览共用这一份配置。只允许选择端口，主机不接受外部输入。
export function resolveE2EEndpoints(raw: string | undefined) {
  if (
    raw !== undefined &&
    (!/^[1-9]\d{3,4}$/.test(raw) || Number(raw) < 1024 || Number(raw) > 65533)
  ) {
    throw new Error("BAKAGAME_E2E_BASE_PORT 必须是 1024 到 65533 之间的十进制整数");
  }
  const clientPort = raw === undefined ? 5173 : Number(raw);
  const serverPort = raw === undefined ? 4850 : clientPort + 1;
  const lyricsPort = raw === undefined ? 5177 : clientPort + 2;
  const host = "127.0.0.1";
  const clientUrl = `http://${host}:${clientPort}`;
  return {
    host,
    clientPort,
    serverPort,
    lyricsPort,
    clientUrl,
    serverUrl: `http://${host}:${serverPort}`,
    lyricsUrl: `http://${host}:${lyricsPort}`,
    isGameSocket: (url: URL) =>
      url.origin === `ws://${host}:${serverPort}` && url.pathname === "/api/ws",
    isPreviewAsset: (url: string) =>
      url.startsWith(clientUrl) &&
      /^\/assets\/[\w-]+-[\w-]{8}\.(?:woff2|js|css)$/.test(url.slice(clientUrl.length)),
  };
}

export const e2e = resolveE2EEndpoints(process.env.BAKAGAME_E2E_BASE_PORT);
