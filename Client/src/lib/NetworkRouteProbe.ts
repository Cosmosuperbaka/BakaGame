/** 两项并行独立计时。只订阅公开大厅，绝不认领标签页、加入房间或消耗客户端票据。 */
export interface RouteMeasurement {
  resourceMs?: number;
  connectMs?: number;
  roundTripMs?: number;
}

const SAMPLE_COMMAND = "cee.lobby.subscribeRooms";
const TIMEOUT_MS = 12_000;
const elapsed = (since: number) => Math.max(1, Math.round(performance.now() - since));

function downloadResource(origin: string, signal: AbortSignal): Promise<number | undefined> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve(undefined);
    // 两端都用浏览器真实的图片加载路径。跨域图片可显示，但不一定允许脚本读取像素。
    const image = new Image();
    image.referrerPolicy = "no-referrer";
    image.fetchPriority = "low";
    image.decoding = "async";
    const finish = (ms?: number) => {
      signal.removeEventListener("abort", cancel);
      image.onload = image.onerror = null;
      image.removeAttribute("src");
      resolve(ms);
    };
    const cancel = () => finish();
    signal.addEventListener("abort", cancel, { once: true });
    const start = performance.now();
    image.onerror = cancel;
    image.onload = () =>
      finish(
        image.naturalWidth === 192 && image.naturalHeight === 192 ? elapsed(start) : undefined
      );
    // 每次测量用新 URL，防止浏览器直接复用上一次下载的图片。
    image.src = origin + "/favicon-192.png?route=" + Date.now();
  });
}

type GameSample = Pick<RouteMeasurement, "connectMs" | "roundTripMs">;

function measureGame(origin: string, signal: AbortSignal): Promise<GameSample> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve({});
    const start = performance.now();
    let socket: WebSocket;
    try {
      socket = new WebSocket(origin.replace(/^http/, "ws") + "/api/ws");
    } catch {
      resolve({});
      return;
    }
    const sample: GameSample = {};
    const times: number[] = [];
    let requestId = "";
    let sent = 0;
    const finish = () => {
      signal.removeEventListener("abort", finish);
      socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
      resolve(sample);
    };
    const send = () => {
      requestId = "route-" + times.length;
      sent = performance.now();
      try {
        socket.send(JSON.stringify({ id: requestId, type: SAMPLE_COMMAND, payload: {} }));
      } catch {
        finish();
      }
    };
    signal.addEventListener("abort", finish, { once: true });
    socket.onerror = socket.onclose = finish;
    socket.onopen = () => {
      sample.connectMs = elapsed(start);
      send();
    };
    socket.onmessage = (event) => {
      try {
        const packet = JSON.parse(String(event.data)) as {
          id?: string;
          type?: string;
          requestType?: string;
          payload?: { rooms?: unknown };
        };
        if (packet.id !== requestId) return;
        if (
          packet.type !== "ack" ||
          packet.requestType !== SAMPLE_COMMAND ||
          !Array.isArray(packet.payload?.rooms)
        )
          return finish();
        times.push(elapsed(sent));
        if (times.length < 3) return send();
        sample.roundTripMs = times.sort((a, b) => a - b)[1];
        finish();
      } catch {
        finish();
      }
    };
  });
}

export async function measureNetworkRoute(
  origin: string,
  signal: AbortSignal
): Promise<RouteMeasurement> {
  if (signal.aborted) return {};
  const controller = new AbortController();
  const cancel = () => controller.abort();
  const timer = setTimeout(cancel, TIMEOUT_MS);
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const [resourceMs, game] = await Promise.all([
      downloadResource(origin, controller.signal).catch(() => undefined),
      measureGame(origin, controller.signal),
    ]);
    return { ...game, resourceMs };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", cancel);
  }
}
