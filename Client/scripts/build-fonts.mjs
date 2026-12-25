import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { create } from "fontkit";
import subtlex from "subtlex-ch-chr";

import {
  FAMILIES,
  FONT_LICENSES,
  GENERATED_CSS_NAME,
  GENERATED_FAMILY_DIR,
  GENERATED_MANIFEST_NAME,
  MONO_BASE_RANGES,
  CJK_BASE_RANGES,
  big5Codepoints,
  buildChunkPlan,
  buildFontCss,
  chunkVariationAxes,
  codepointsFromRanges,
  fontFileName,
  gb2312Codepoints,
  hashText,
  isCjkCodepoint,
  jisCodepoints,
  sha256,
  splitCoverage,
} from "./font-subset-plan.mjs";

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceCacheDir = path.join(clientDir, ".cache", "fonts");
const sourceFile = (release, file) => path.join(`${release.source}-v${release.version}`, file);
const generatedDir = path.join(clientDir, "src", "assets", "fonts", GENERATED_FAMILY_DIR);
const generatedCssPath = path.join(clientDir, "src", "assets", "fonts", GENERATED_CSS_NAME);
const manifestPath = path.join(clientDir, "src", "assets", "fonts", GENERATED_MANIFEST_NAME);
const licenses = FONT_LICENSES.map((name) => path.join(clientDir, "public/assets/fonts", name));
const inputScriptPaths = [
  fileURLToPath(import.meta.url),
  path.join(clientDir, "scripts", "font-subset-plan.mjs"),
  path.join(clientDir, "scripts", "font-subset-worker.mjs"),
];
const packageJsonPath = path.join(clientDir, "package.json");
const FONT_TOOL_NAMES = ["fontkit", "subset-font", "subtlex-ch-chr"];
const DOWNLOAD_HEADER_TIMEOUT_MS = 30_000;
const DOWNLOAD_STALL_TIMEOUT_MS = 120_000;
const MANIFEST_VERSION = 6;
const SUBSET_WORKER_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "font-subset-worker.mjs"
);
const MAX_SUBSET_WORKERS = 8;

function fail(message) {
  throw new Error(message);
}

/**
 * 缓存键只含真正影响产物的输入：发布信息、生成脚本、许可证与工具版本。
 * 项目源码里出现了哪些字不参与分片（完整字符集已全部覆盖），所以不进键——
 * 否则每新增一个汉字都会触发全量重新子集化。
 */
async function computeInputs() {
  const [scriptBuffers, licenseBuffers, packageJsonText] = await Promise.all([
    Promise.all(inputScriptPaths.map((file) => readFile(file))),
    Promise.all(licenses.map((file) => readFile(file))),
    readFile(packageJsonPath, "utf8"),
  ]);
  const packageJson = JSON.parse(packageJsonText);
  const toolVersions = Object.fromEntries(
    FONT_TOOL_NAMES.map((name) => [name, packageJson.devDependencies?.[name]])
  );
  const inputHash = sha256(
    JSON.stringify({
      families: FAMILIES,
      scripts: scriptBuffers.map((buffer) => sha256(buffer)),
      licenses: licenseBuffers.map(sha256),
      toolVersions,
    })
  );
  return { inputHash };
}

async function mapLimit(items, limit, mapper) {
  const results = new Array(items.length);
  let cursor = 0;
  async function worker() {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await mapper(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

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

async function downloadFont(release, file, expected) {
  const attempts = [];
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
      console.warn(`  该源失败，继续尝试下一个：${error.message}`);
    }
  }
  fail(
    `下载字体失败：${file}\n${attempts.map((attempt) => `  - ${attempt}`).join("\n")}\n可检查网络后重试，或把官方文件放到 ${path.join(sourceCacheDir, sourceFile(release, file))}`
  );
}

/**
 * 上游字体只放进可清理的本地缓存，不进 Git。每次命中都重新核对长度与 SHA-256，
 * 缓存被截断或替换时会重新下载；GitHub 不可达且缓存为空时直接失败，不静默使用未知字体。
 */
async function loadSourceFonts() {
  const inputs = FAMILIES.flatMap(({ release, weights }) =>
    weights.map((weight) => ({ release, weight }))
  );
  const entries = await mapLimit(inputs, 2, async ({ release, weight }) => {
    const { file } = weight;
    const target = path.join(sourceCacheDir, sourceFile(release, file));
    await mkdir(path.dirname(target), { recursive: true });
    const cached = await readFile(target).catch(() => null);
    if (cached && cached.length === weight.bytes && sha256(cached) === weight.sha256) {
      return [file, cached];
    }

    const buffer = await downloadFont(release, file, weight);
    const temporary = `${target}.tmp-${process.pid}`;
    await writeFile(temporary, buffer);
    await rename(temporary, target);
    return [file, buffer];
  });
  return new Map(entries);
}

function intersect(sets) {
  const [first, ...rest] = sets;
  return new Set([...first].filter((codepoint) => rest.every((set) => set.has(codepoint))));
}

/** 静态字体核对自身字重，可变字体核对 wght 轴能盖住声明的区间。 */
function assertWeight(font, weight, file) {
  if (!Array.isArray(weight)) {
    const actual = font["OS/2"]?.usWeightClass;
    if (actual !== weight) fail(`${file} 的字重是 ${actual}，预期 ${weight}`);
    return;
  }
  const [min, max] = weight;
  const axis = font.variationAxes.wght;
  if (!axis || axis.min > min || axis.max < max) {
    fail(`${file} 的字重轴是 ${axis ? `${axis.min}–${axis.max}` : "空"}，盖不住 ${min}–${max}`);
  }
}

function parseSources(buffers) {
  const sources = new Map();
  for (const family of FAMILIES) {
    for (const { weight, file } of family.weights) {
      const buffer = buffers.get(file);
      const font = create(buffer);
      const familyName = String(font.familyName).replace(/\s+(Light|Medium|Regular)$/, "");
      if (familyName !== family.family) {
        fail(`${file} 的字体族是 "${font.familyName}"，预期 "${family.family}"`);
      }
      if (!String(font.version).includes(family.release.version)) {
        fail(`${file} 的版本是 "${font.version}"，预期包含 ${family.release.version}`);
      }
      assertWeight(font, weight, file);
      sources.set(file, { buffer, characters: new Set(font.characterSet) });
    }
  }
  return sources;
}

function planFont(sources) {
  const frequencyOrder = subtlex.data
    .map((entry) => entry.Character.codePointAt(0))
    .filter((codepoint) => isCjkCodepoint(codepoint));
  const chunks = {};
  for (const { id, coverage, weights, latin, yields } of FAMILIES) {
    const characters = intersect(weights.map(({ file }) => sources.get(file).characters));
    if (coverage === "data") {
      const baseCodepoints = codepointsFromRanges(MONO_BASE_RANGES).filter((cp) =>
        characters.has(cp)
      );
      chunks[id] = buildChunkPlan({ baseCodepoints });
      continue;
    }

    const split = splitCoverage(characters, { latin, yields });
    const available = new Set(split.chinese);
    // 基础块取走的字符不能再进扩展块；先划定语种，再按字频、各标准字表与剩余码位分片。
    const baseCodepoints = codepointsFromRanges(CJK_BASE_RANGES).filter((cp) =>
      available.delete(cp)
    );
    chunks[id] = buildChunkPlan({
      latinCodepoints: split.latin,
      baseCodepoints,
      extendedCodepoints: [...available],
      frequencyOrder,
      gb2312Order: gb2312Codepoints(),
      jisOrder: jisCodepoints(),
      big5Order: big5Codepoints(),
    });
  }
  return chunks;
}

function chunkCounts(chunks) {
  const counts = {};
  for (const chunk of chunks) counts[chunk.kind] = (counts[chunk.kind] ?? 0) + 1;
  return counts;
}

function manifestFrom({ inputHash, sources, chunks, css, files }) {
  return {
    version: MANIFEST_VERSION,
    inputHash,
    families: Object.fromEntries(
      FAMILIES.map(({ id, release }) => [
        id,
        {
          version: release.version,
          characters: chunks[id].reduce((count, chunk) => count + chunk.cps.length, 0),
          chunks: chunkCounts(chunks[id]),
        },
      ])
    ),
    sourceFiles: Object.fromEntries(
      [...sources.entries()].map(([file, source]) => [file, sha256(source.buffer)])
    ),
    cssSha256: hashText(css),
    files: Object.fromEntries(files.map((file) => [file.name, file.sha256])),
    fileBytes: Object.fromEntries(files.map((file) => [file.name, file.data.length])),
  };
}

async function validateGenerated(inputHash) {
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, "utf8"));
  } catch {
    return null;
  }
  if (manifest.version !== MANIFEST_VERSION || manifest.inputHash !== inputHash) return null;
  if (FAMILIES.some(({ id, release }) => manifest.families?.[id]?.version !== release.version))
    return null;

  const css = await readFile(generatedCssPath, "utf8").catch(() => null);
  if (!css || hashText(css) !== manifest.cssSha256) return null;

  const entries = Object.entries(manifest.files ?? {});
  if (entries.length === 0) return null;
  for (const [name, expected] of entries) {
    if (!name.endsWith(".woff2")) return null;
    const data = await readFile(path.join(generatedDir, name)).catch(() => null);
    if (!data || data.length !== manifest.fileBytes?.[name] || sha256(data) !== expected) {
      return null;
    }
  }
  return { manifest, css };
}

/**
 * 线程池并行子集化。任务按源文件顺序入队，线程依次领取，
 * 各线程一般连续处理同一份源字体，只在换文件时重读一次。
 */
async function subsetInWorkers(jobs) {
  const workerCount = Math.max(
    1,
    Math.min(availableParallelism(), MAX_SUBSET_WORKERS, jobs.length)
  );
  const results = new Array(jobs.length);
  let cursor = 0;
  let completed = 0;

  const runWorker = () =>
    new Promise((resolve, reject) => {
      const worker = new Worker(SUBSET_WORKER_PATH, { workerData: { sourceDir: sourceCacheDir } });
      const next = () => {
        if (cursor >= jobs.length) {
          void worker.terminate().then(resolve, reject);
          return;
        }
        const id = cursor;
        cursor += 1;
        const job = jobs[id];
        const text = job.chunk.cps.map((codepoint) => String.fromCodePoint(codepoint)).join("");
        const variationAxes = chunkVariationAxes(job.weight, job.chunk.kind);
        worker.postMessage({ id, file: job.file, text, variationAxes });
      };
      worker.on("message", ({ id, data, error }) => {
        const job = jobs[id];
        if (error) {
          void worker.terminate();
          reject(
            new Error(
              `子集化失败（${job.familyId} ${job.weight} 第 ${job.chunk.index} 片）：${error}`
            )
          );
          return;
        }
        const buffer = Buffer.from(data);
        results[id] = {
          name: fontFileName(job.familyId, job.weight, job.chunk.index),
          data: buffer,
          sha256: sha256(buffer),
        };
        completed += 1;
        if (completed % 12 === 0 || completed === jobs.length) {
          console.log(`  子集化 ${completed}/${jobs.length}`);
        }
        next();
      });
      worker.on("error", reject);
      next();
    });

  await Promise.all(Array.from({ length: workerCount }, runWorker));
  return results;
}

export async function ensureFonts({ force = false } = {}) {
  const { inputHash } = await computeInputs();
  if (!force) {
    const cached = await validateGenerated(inputHash);
    if (cached) {
      console.log(`字体子集缓存命中：${Object.keys(cached.manifest.files).length} 个 woff2`);
      return cached;
    }
  }

  const buffers = await loadSourceFonts();
  const sources = parseSources(buffers);
  const chunks = planFont(sources);
  const css = buildFontCss(chunks);

  const jobs = [];
  for (const family of FAMILIES) {
    for (const { weight, file } of family.weights) {
      for (const chunk of chunks[family.id]) {
        jobs.push({ familyId: family.id, weight, chunk, file: sourceFile(family.release, file) });
      }
    }
  }

  const files = await subsetInWorkers(jobs);

  const manifest = manifestFrom({ inputHash, sources, chunks, css, files });

  await rm(generatedDir, { recursive: true, force: true });
  await mkdir(generatedDir, { recursive: true });
  await Promise.all(files.map((file) => writeFile(path.join(generatedDir, file.name), file.data)));
  await writeFile(generatedCssPath, css);
  await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

  for (const { id, family, weights } of FAMILIES) {
    const info = manifest.families[id];
    console.log(
      `  ${family} v${info.version}：${info.characters} 字 · ${chunks[id].length} 片 × ${weights.length} 字重`
    );
  }
  const bytes = files.reduce((total, file) => total + file.data.length, 0);
  console.log(`字体子集完成：${files.length} 个 woff2 / ${(bytes / 1024 / 1024).toFixed(2)} MB`);
  return { manifest, css };
}

export async function checkFonts() {
  const { inputHash } = await computeInputs();
  const cached = await validateGenerated(inputHash);
  if (!cached) {
    fail("字体子集缺失或已过期，请运行 pnpm --filter client fonts:build 重新生成");
  }
  console.log(`字体子集校验通过：${Object.keys(cached.manifest.files).length} 个 woff2`);
  return cached;
}

const invokedDirectly =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const run = process.argv.includes("--check")
    ? checkFonts
    : () => ensureFonts({ force: process.argv.includes("--force") });
  run().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
