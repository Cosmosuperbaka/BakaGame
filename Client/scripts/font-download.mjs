import { setTimeout as sleep } from "node:timers/promises";
import { sha256 } from "./font-subset-plan.mjs";

const DOWNLOAD_HEADER_TIMEOUT_MS = 30_000;
const DOWNLOAD_STALL_TIMEOUT_MS = 120_000;
/** 几个源都没下到时，隔多久再从头试一遍。GitHub 偶尔会整站返回几秒的 503，等一等就好。 */
const RETRY_DELAYS_MS = [5_000, 20_000];

async function downloadWithStallTimeout(url, file, expected) {
  const controller = new AbortController();
  let timer;
  const arm = (milliseconds) => {
    clearTimeout(timer);
    timer = setTimeout(() => controller.abort(new Error("下载停滞")), milliseconds);
  };

  try {
    arm(DOWNLOAD_HEADER_TIMEOUT_MS);
    const response = await fetch(url, {
      headers: { "User-Agent": "bakagame-font-builder" },
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    if (!response.body) return Buffer.from(await response.arrayBuffer());

    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;
    let nextLog = 5 * 1024 * 1024;
    try {
      while (true) {
        arm(DOWNLOAD_STALL_TIMEOUT_MS);
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(Buffer.from(value));
        total += value.length;
        if (total >= nextLog) {
          console.log(
            `    ${file} ${(total / 1024 / 1024).toFixed(1)}/${(expected.bytes / 1024 / 1024).toFixed(1)} MB`
          );
          nextLog += 5 * 1024 * 1024;
        }
      }
    } catch (error) {
      await reader.cancel().catch(() => {});
      throw error;
    }
    return Buffer.concat(chunks, total);
  } finally {
    clearTimeout(timer);
  }
}

/** 依次从各个源下载，核对长度与 SHA-256；都不行就过一会儿再来一轮。`target` 是手动放置时的位置。 */
export async function downloadFont(release, file, expected, target) {
  const attempts = [];
  for (const delay of [0, ...RETRY_DELAYS_MS]) {
    if (delay) {
      console.warn(`  ${file} 几个源都没下到，${delay / 1000} 秒后再试`);
      await sleep(delay);
    }
    for (const baseUrl of release.baseUrls) {
      const url = new URL(file, baseUrl);
      console.log(`  下载 ${file}（${(expected.bytes / 1024 / 1024).toFixed(1)} MB）`);
      try {
        const buffer = await downloadWithStallTimeout(url, file, expected);
        if (buffer.length !== expected.bytes) {
          throw new Error(`长度 ${buffer.length}B ≠ ${expected.bytes}B`);
        }
        const actual = sha256(buffer);
        if (actual !== expected.sha256) throw new Error(`SHA-256 不符（实际 ${actual}）`);
        return buffer;
      } catch (error) {
        attempts.push(`${url}：${error.message}`);
        console.warn(`  这个源没下到：${error.message}`);
      }
    }
  }
  throw new Error(
    `下载字体失败：${file}\n${attempts.map((attempt) => `  - ${attempt}`).join("\n")}\n可检查网络后重试，或把官方文件放到 ${target}`
  );
}
