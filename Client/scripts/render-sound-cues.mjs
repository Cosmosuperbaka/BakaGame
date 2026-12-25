/**
 * 出提示音：把真实乐器的单音录音按下面的曲谱混成三段成品，写到 src/assets/sounds/。
 *
 * 用法：node scripts/render-sound-cues.mjs（需要本机有 ffmpeg）
 * 成品提交进仓库，构建环境不跑这个脚本；只在改旋律、换乐器或调响度时手动跑。
 *
 * 录音取自 VCSL（Versilian Community Sample Library，CC0-1.0，允许再分发），
 * 固定提交并核对 SHA-256，原始 WAV 只进本地缓存，不进 Git。
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const clientDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cacheDir = path.join(clientDir, ".cache", "sound-samples");
const outputDir = path.join(clientDir, "src", "assets", "sounds");

const SAMPLE_BASE_URL =
  "https://raw.githubusercontent.com/sgossner/VCSL/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/";
const DOWNLOAD_TIMEOUT_MS = 120_000;
const SAMPLE_RATE = 44_100;
const BITRATE = "96k";

const HARP = "Chordophones/Composite Chordophones/Concert Harp";
const MARIMBA = "Idiophones/Struck Idiophones/Marimba";

/**
 * 键名写实际音高，`cents` 是从录音到这个音高的校准量（竖琴录音整体偏低，要补回来）。
 * 上游马林巴的文件名比实际音高低标一个八度，不能照文件名取音。
 */
const SAMPLES = {
  harpG3: {
    file: `${HARP}/KSHarp_G3_f1.wav`,
    sha256: "90f1db1b266b37d2fa991cddb4c077b45f3fddf1be628a16be2fd833e5d32ebd",
    cents: 10,
  },
  harpD4: {
    file: `${HARP}/KSHarp_D4_f1.wav`,
    sha256: "e81cba502669ecb390b02b803302f8492c29a1714893a16a342551b00bab6456",
    cents: 14,
  },
  harpA4: {
    file: `${HARP}/KSHarp_A4_f1.wav`,
    sha256: "dd5cc854f4e7a01b9903cc49645e54905b06ed844a5164c0693224b60a862833",
    cents: 8,
  },
  harpD5: {
    file: `${HARP}/KSHarp_C5_f1.wav`,
    sha256: "52a002ae0359257f02b972a62f05e86a4bdbeed272820f934c356408e100cda8",
    cents: 212,
  },
  harpE5: {
    file: `${HARP}/KSHarp_E5_f1.wav`,
    sha256: "354bd7ee7d468171593adb6c48a735c4666ec8b2b8c88f611247ac3aa5ce9060",
    cents: 12,
  },
  marimbaA4: {
    file: `${MARIMBA}/Marimba_hit_Outrigger_C4_loud_01.wav`,
    sha256: "4af539d47a452d7fad26e171b1c8adcca272cee97191f040d192680462c880b8",
    cents: -304,
  },
  marimbaD5: {
    file: `${MARIMBA}/Marimba_hit_Outrigger_C4_loud_01.wav`,
    sha256: "4af539d47a452d7fad26e171b1c8adcca272cee97191f040d192680462c880b8",
    cents: 196,
  },
};

/**
 * 曲谱。三段都从同一个五度叠置的和弦 G–D–A–E 里取音，不用大三和弦上行琶音，
 * 那是合成提示音的老套路。用途靠演奏方式区分：开局是竖琴扫弦，轮到本人是木槌敲两下，
 * 聊天是轻敲一下。
 *
 * 马林巴的泛音很少，单独用听着像水滴或门铃；叠一层同音高的竖琴，木头和琴弦的质感才出来，
 * 三段也才像同一张桌子上的声音。
 *
 * `at` 是起音时刻（秒），故意不等距，等距的音听着像机器在走格子。
 * `level` 是这个音的力度（dB），`pan` 从 -1（左）到 1（右）。
 * `peak` 是整段成品的峰值（dBFS）；`fade` 是收尾时长，到 `length` 正好归零。
 * 聊天一局会响几十次，听感响度要明显低于另外两段。
 */
const CUES = {
  roundStart: {
    peak: -4,
    length: 1.55,
    fade: 0.95,
    notes: [
      { sample: "harpG3", at: 0, level: -4.5, pan: -0.25 },
      { sample: "harpD4", at: 0.054, level: -2.5, pan: -0.1 },
      { sample: "harpA4", at: 0.103, level: -1.5, pan: 0.1 },
      { sample: "harpE5", at: 0.161, level: -2, pan: 0.25 },
    ],
  },
  actionRequired: {
    peak: -1.5,
    length: 1,
    fade: 0.65,
    notes: [
      { sample: "marimbaA4", at: 0, level: -1.5, pan: -0.12 },
      { sample: "harpA4", at: 0.003, level: -5, pan: -0.12 },
      { sample: "marimbaD5", at: 0.168, level: 0, pan: 0.12 },
      { sample: "harpD5", at: 0.172, level: -4, pan: 0.12 },
    ],
  },
  chatMessage: {
    peak: -8.5,
    length: 0.34,
    fade: 0.26,
    notes: [
      { sample: "marimbaD5", at: 0, level: 0, pan: 0 },
      { sample: "harpD5", at: 0.002, level: -7, pan: 0 },
    ],
  },
};

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const fromDb = (db) => 10 ** (db / 20);

function ffmpeg(args, input) {
  const result = spawnSync("ffmpeg", ["-v", "error", ...args], {
    input,
    maxBuffer: 256 * 1024 * 1024,
  });
  if (result.error) throw new Error(`无法运行 ffmpeg：${result.error.message}`);
  if (result.status !== 0) throw new Error(`ffmpeg 失败：${result.stderr.toString("utf8")}`);
  return result.stdout;
}

async function loadSample(name) {
  const { file, sha256: expected } = SAMPLES[name];
  const target = path.join(cacheDir, path.basename(file));
  const cached = await readFile(target).catch(() => null);
  if (cached && sha256(cached) === expected) return target;

  console.log(`下载 ${file}`);
  const url = SAMPLE_BASE_URL + file.split("/").map(encodeURIComponent).join("/");
  const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`下载失败 HTTP ${response.status}：${url}`);
  const buffer = Buffer.from(await response.arrayBuffer());
  const actual = sha256(buffer);
  if (actual !== expected) throw new Error(`${file} 的 SHA-256 不符（实际 ${actual}）`);
  await mkdir(cacheDir, { recursive: true });
  const temporary = `${target}.tmp-${process.pid}`;
  await writeFile(temporary, buffer);
  await rename(temporary, target);
  return target;
}

/**
 * 解码、校准音高、切掉起音前的空白，再把左右声道与整体响度拉平：
 * 录音时话筒摆位不同，有的单音左右差十几分贝，不拉平的话声像会乱飘。
 */
async function prepareNote(name) {
  const file = await loadSample(name);
  const rate = Math.round(SAMPLE_RATE * 2 ** (SAMPLES[name].cents / 1200));
  const pcm = ffmpeg([
    ...["-i", file, "-af", `asetrate=${rate},aresample=${SAMPLE_RATE},highpass=f=120`],
    ...["-f", "f32le", "-ac", "2", "-ar", String(SAMPLE_RATE), "-"],
  ]);
  const samples = new Float32Array(pcm.buffer, pcm.byteOffset, pcm.length / 4);
  const frames = samples.length / 2;
  const channels = [new Float32Array(frames), new Float32Array(frames)];
  let peak = 0;
  for (let i = 0; i < frames; i += 1) {
    channels[0][i] = samples[2 * i];
    channels[1][i] = samples[2 * i + 1];
    peak = Math.max(peak, Math.abs(channels[0][i]), Math.abs(channels[1][i]));
  }
  const loud = (i) => channels.some((channel) => Math.abs(channel[i]) > peak * 0.02);
  let onset = 0;
  while (onset < frames && !loud(onset)) onset += 1;
  // 起音点往前留 2 毫秒并渐入，切口落在波形中间会有咔哒声。
  const lead = Math.round(SAMPLE_RATE * 0.002);
  const start = Math.max(0, onset - lead);
  return channels.map((channel) => {
    const trimmed = channel.slice(start);
    for (let i = 0; i < lead; i += 1) trimmed[i] *= i / lead;
    const window = trimmed.subarray(0, Math.round(SAMPLE_RATE * 0.25));
    const rms = Math.sqrt(window.reduce((sum, value) => sum + value * value, 0) / window.length);
    return trimmed.map((value) => value / rms);
  });
}

async function renderCue({ notes, length, fade, peak }) {
  const frames = Math.round(length * SAMPLE_RATE);
  const mix = [new Float32Array(frames), new Float32Array(frames)];
  for (const note of notes) {
    const channels = await prepareNote(note.sample);
    const offset = Math.round(note.at * SAMPLE_RATE);
    const angle = ((note.pan + 1) * Math.PI) / 4;
    const gains = [Math.cos(angle), Math.sin(angle)].map((gain) => gain * fromDb(note.level));
    mix.forEach((output, side) => {
      const count = Math.min(frames - offset, channels[side].length);
      for (let i = 0; i < count; i += 1) output[offset + i] += channels[side][i] * gains[side];
    });
  }
  const loudest = mix.reduce(
    (max, output) => output.reduce((m, value) => Math.max(m, Math.abs(value)), max),
    0
  );
  const fadeStart = frames - Math.round(fade * SAMPLE_RATE);
  const interleaved = new Float32Array(frames * 2);
  for (let i = 0; i < frames; i += 1) {
    // 余弦平方收尾，尾音像自然衰减，不会听出被剪断。
    const progress = Math.max(0, (i - fadeStart) / (frames - fadeStart));
    const envelope = Math.cos((progress * Math.PI) / 2) ** 2 * (fromDb(peak) / loudest);
    interleaved[2 * i] = mix[0][i] * envelope;
    interleaved[2 * i + 1] = mix[1][i] * envelope;
  }
  return Buffer.from(interleaved.buffer);
}

await mkdir(outputDir, { recursive: true });
for (const [name, cue] of Object.entries(CUES)) {
  const pcm = await renderCue(cue);
  const mp3 = ffmpeg(
    [
      ...["-f", "f32le", "-ar", String(SAMPLE_RATE), "-ac", "2", "-i", "-"],
      ...["-map_metadata", "-1", "-c:a", "libmp3lame", "-b:a", BITRATE, "-f", "mp3", "-"],
    ],
    pcm
  );
  await writeFile(path.join(outputDir, `${name}.mp3`), mp3);
  console.log(`${name}.mp3 ${(mp3.length / 1024).toFixed(1)} KB`);
}
