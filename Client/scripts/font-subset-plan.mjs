import { createHash } from "node:crypto";

/**
 * 上游版本与发布资产摘要固定在这里。GitHub Release 的 API 会给出官方 SHA-256；
 * 下载后先核对长度与摘要，校验不过不落盘。升级字体时同时改版本、URL 与摘要。
 */
const wenkai = {
  source: "lxgw-wenkai",
  version: "1.530",
  baseUrls: [
    "https://raw.githubusercontent.com/lxgw/LxgwWenKai/v1.530/fonts/TTF/",
    "https://github.com/lxgw/LxgwWenKai/releases/download/v1.530/",
  ],
  license: "lxgw-wenkai/OFL.txt",
};

const notoSerif = {
  source: "noto-serif-sc",
  version: "2.003",
  baseUrls: [
    "https://raw.githubusercontent.com/notofonts/noto-cjk/Serif2.003/Serif/Variable/TTF/Subset/",
  ],
  license: "noto-cjk/OFL.txt",
};

const notoSans = {
  source: "noto-sans-sc",
  version: "2.004",
  baseUrls: [
    "https://raw.githubusercontent.com/notofonts/noto-cjk/Sans2.004/Sans/Variable/TTF/Subset/",
  ],
  license: "noto-cjk/OFL.txt",
};

export const GENERATED_FAMILY_DIR = "cjk";
export const GENERATED_CSS_NAME = "cjk.css";
export const GENERATED_MANIFEST_NAME = "cjk.manifest.json";
export const GENERATED_ASSET_URL_PREFIX = `./assets/fonts/${GENERATED_FAMILY_DIR}/`;

/**
 * 只声明上游真实提供的字重，界面不靠浏览器合成粗体。文楷是每档一份的静态字体；
 * 思源宋体与思源黑体是可变字体，字重写成区间，一份文件覆盖整段粗细。
 *
 * covers 是样式表里声明的覆盖区间，不写就等于字重本身。文楷的常规档盖到中等档之前：
 * 正文字重可以按配对西文的墨色微调，汉字不会因此跳到中等档。
 * latin 为真的字体，西文也由它自己画，另切一片。
 * yields 是中西文共用、思源却画成全宽的符号：撇号和乘号多半夹在英文与数字之间，
 * 全宽会把词撑开，让给栈里后面的西文字体。
 * metrics 覆盖上游的行内度量：思源宋体的上伸远大于下伸，单行按钮与标签里的字会偏低。
 */
export const FAMILIES = Object.freeze([
  {
    id: "wenkai",
    family: "LXGW WenKai",
    coverage: "cjk",
    release: wenkai,
    weights: [
      {
        weight: 400,
        covers: [400, 499],
        file: "LXGWWenKai-Regular.ttf",
        bytes: 25_928_940,
        sha256: "2d73eea94ad808999d90c0000c239a84a33b09d4bc6ab6c5b8bbf1eda8a7fc8b",
      },
      {
        weight: 500,
        file: "LXGWWenKai-Medium.ttf",
        bytes: 25_800_076,
        sha256: "f4b8a34d1f838fe411540cb7c97b1c384ac9738a876c4104500bc42508b2312a",
      },
    ],
  },
  {
    id: "wenkai-mono",
    family: "LXGW WenKai Mono",
    coverage: "data",
    release: wenkai,
    weights: [
      {
        weight: 400,
        covers: [400, 499],
        file: "LXGWWenKaiMono-Regular.ttf",
        bytes: 25_957_300,
        sha256: "895ce1d2fa00d5ca3bec0329d38e3190454f4b5fa7b4733f491c419faf9753a1",
      },
      {
        weight: 500,
        file: "LXGWWenKaiMono-Medium.ttf",
        bytes: 25_864_536,
        sha256: "87edc1b6e2a5a6aae1f91b0a600538f3b2924e0f69c0080b97e50cd6f8763546",
      },
    ],
  },
  {
    id: "noto-serif",
    family: "Noto Serif SC",
    coverage: "cjk",
    latin: true,
    yields: "§±¶×÷‘’",
    metrics: { ascent: "100%", descent: "26%", lineGap: "0%" },
    release: notoSerif,
    weights: [
      {
        weight: [400, 900],
        file: "NotoSerifSC-VF.ttf",
        bytes: 25_125_232,
        sha256: "5326cfb097e3ab26fcb39329752b5c0a439bf8d5c4649520e4b492939c352a09",
      },
    ],
  },
  {
    id: "noto-sans",
    family: "Noto Sans SC",
    coverage: "cjk",
    yields: "§±¶·×÷‘’",
    release: notoSans,
    weights: [
      {
        weight: [400, 900],
        file: "NotoSansSC-VF.ttf",
        bytes: 17_773_132,
        sha256: "d68bafcb48a2707749396aa12bbbd833cb70401f3a9a689fd2902c7e0d295964",
      },
    ],
  },
]);

export const FONT_LICENSES = [...new Set(FAMILIES.map(({ release }) => release.license))];

/**
 * 分片大小按「一个字约 250 字节」折算成下载量：常用字块要大到少发请求，越往后越稀有，
 * 块越小——页面里零星出现一个冷僻字时，只该多下一小片，而不是一整片两千字（约 0.5MB）。
 */
export const CHUNK_SIZES = Object.freeze({
  base: 700,
  common: 400,
  frequent: 250,
  gb2312: 400,
  jis: 400,
  big5: 400,
  rest: 2_000,
});
export const COMMON_CHAR_COUNT = 2_000;

/**
 * 可变字体的一个字约是单字重的两倍大。rest 层是国标、日文与繁体常用字之外的冷僻字，
 * 只存一档中间字重：声明的字重区间不变，浏览器不会再去合成粗体。
 */
export const RARE_WEIGHT = 500;

/**
 * 中文字体排在栈首以保留中文引号与省略号。中文分片（含扩展区）都让出 ASCII、拉丁字母与
 * 组合重音，英文、数字由栈里负责西文的那款绘制。全角字母仍用中文字形。
 */
export function isChineseFontCodepoint(codepoint) {
  if (codepoint < 0xa0 || (codepoint >= 0x0300 && codepoint <= 0x036f)) return false;
  return codepoint >= 0xff00 || !/\p{Script=Latin}/u.test(String.fromCodePoint(codepoint));
}

/** 把一份字体的字符分给中文分片与自带的西文片；控制字符与让出去的符号两边都不收。 */
export function splitCoverage(codepoints, { latin = false, yields = "" } = {}) {
  const yielded = new Set([...yields].map((character) => character.codePointAt(0)));
  const coverage = { chinese: [], latin: [] };
  for (const codepoint of codepoints) {
    if (codepoint < 0x20 || (codepoint >= 0x7f && codepoint < 0xa0) || yielded.has(codepoint)) {
      continue;
    }
    if (isChineseFontCodepoint(codepoint)) coverage.chinese.push(codepoint);
    else if (latin) coverage.latin.push(codepoint);
  }
  return coverage;
}

export const CJK_BASE_RANGES = Object.freeze([
  [0x00a0, 0x024f],
  [0x02b0, 0x02ff],
  [0x0300, 0x036f],
  [0x0370, 0x04ff],
  [0x1e00, 0x1eff],
  [0x2000, 0x206f],
  [0x2070, 0x209f],
  [0x20a0, 0x20cf],
  [0x2100, 0x214f],
  [0x2150, 0x218f],
  [0x2190, 0x22ff],
  [0x2300, 0x23ff],
  [0x2460, 0x24ff],
  [0x2500, 0x257f],
  [0x25a0, 0x25ff],
  [0x2600, 0x27bf],
  [0x27f0, 0x2bff],
  [0x3000, 0x303f],
  [0x3040, 0x30ff],
  [0x3100, 0x312f],
  [0x31a0, 0x31bf],
  [0x31f0, 0x31ff],
  [0xfe30, 0xfe4f],
  [0xff00, 0xffef],
]);

/**
 * 等宽体只承载房间号、链接、哈希、时间戳与代码片段，CJK 与假名交给后面的 WenKai。
 * 这里保留代码里常见的制表、箭头、数学与全角符号，避免回退到系统等宽体后宽度跳变。
 */
export const MONO_BASE_RANGES = Object.freeze([
  [0x0020, 0x007e],
  [0x00a0, 0x024f],
  [0x0300, 0x036f],
  [0x0370, 0x04ff],
  [0x2000, 0x206f],
  [0x2070, 0x209f],
  [0x20a0, 0x20cf],
  [0x2100, 0x214f],
  [0x2150, 0x218f],
  [0x2190, 0x22ff],
  [0x2300, 0x23ff],
  [0x2460, 0x24ff],
  [0x2500, 0x257f],
  [0x25a0, 0x25ff],
  [0x27f0, 0x2bff],
  [0xff00, 0xffef],
]);

const CJK_RANGES = Object.freeze([
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xf900, 0xfaff],
  [0x20000, 0x2fa1f],
]);

const standardCache = new Map();

/**
 * 从标准编码的区间解码出汉字表，避免把来源不明的字表塞进仓库。
 * 运行时自带完整 ICU 才能解出东亚编码；Node 24 起默认满足，缺失时直接报错而不是静默少字。
 */
function standardCodepoints({ encoding, high, low, minimum }) {
  const cached = standardCache.get(encoding);
  if (cached) return cached;
  let decoder;
  try {
    decoder = new TextDecoder(encoding, { fatal: true });
  } catch {
    throw new Error(`当前 Node 缺少 ${encoding} TextDecoder，无法生成常用字表`);
  }
  const codepoints = new Set();
  for (let first = high[0]; first <= high[1]; first += 1) {
    for (const [start, end] of low) {
      for (let second = start; second <= end; second += 1) {
        try {
          const [character] = decoder.decode(Uint8Array.from([first, second]));
          if (character) codepoints.add(character.codePointAt(0));
        } catch {
          // 区间里存在未分配的码位，跳过即可。
        }
      }
    }
  }
  if (codepoints.size < minimum) {
    throw new Error(`${encoding} 解码结果异常：只有 ${codepoints.size} 个汉字`);
  }
  const result = [...codepoints];
  standardCache.set(encoding, result);
  return result;
}

/** GB2312 一级与二级汉字。 */
export function gb2312Codepoints() {
  return standardCodepoints({
    encoding: "gb2312",
    high: [0xb0, 0xf7],
    low: [[0xa1, 0xfe]],
    minimum: 6_000,
  });
}

/** JIS X 0208 第一、第二水准汉字：日文曲名与人名用字。 */
export function jisCodepoints() {
  return standardCodepoints({
    encoding: "euc-jp",
    high: [0xb0, 0xf4],
    low: [[0xa1, 0xfe]],
    minimum: 6_000,
  });
}

/** Big5 常用字区：繁体文本的常用汉字。 */
export function big5Codepoints() {
  return standardCodepoints({
    encoding: "big5",
    high: [0xa4, 0xc6],
    low: [
      [0x40, 0x7e],
      [0xa1, 0xfe],
    ],
    minimum: 5_000,
  });
}

export function isCjkCodepoint(codepoint) {
  return CJK_RANGES.some(([start, end]) => codepoint >= start && codepoint <= end);
}

export function codepointsFromRanges(ranges) {
  const codepoints = [];
  for (const [start, end] of ranges) {
    for (let codepoint = start; codepoint <= end; codepoint += 1) {
      codepoints.push(codepoint);
    }
  }
  return codepoints;
}

/** 合并连续码位，输出 Google Fonts 同款的 unicode-range 文本。 */
export function formatUnicodeRange(codepoints) {
  const sorted = [...new Set(codepoints)].sort((left, right) => left - right);
  if (sorted.length === 0) return "";
  const parts = [];
  let start = sorted[0];
  let previous = sorted[0];
  for (const codepoint of sorted.slice(1)) {
    if (codepoint === previous + 1) {
      previous = codepoint;
      continue;
    }
    parts.push(start === previous ? `U+${hex(start)}` : `U+${hex(start)}-${hex(previous)}`);
    start = previous = codepoint;
  }
  parts.push(start === previous ? `U+${hex(start)}` : `U+${hex(start)}-${hex(previous)}`);
  return parts.join(",");
}

function hex(codepoint) {
  return codepoint.toString(16).toUpperCase();
}

export function chunkCodepoints(codepoints, size) {
  if (!Number.isInteger(size) || size <= 0) throw new Error(`分包大小必须是正整数：${size}`);
  const chunks = [];
  for (let index = 0; index < codepoints.length; index += size) {
    chunks.push(codepoints.slice(index, index + size));
  }
  return chunks;
}

/**
 * 分片按「出现概率」从高到低分层，越稀有的层块越小：
 * latin（自带西文的字体才有）→ base（基础字符，按码位）→ common（词频前 N，按词频）
 * → frequent（其余有词频的字，按词频）→ gb2312（词频表之外的国标汉字）→ jis（日文汉字）
 * → big5（繁体常用字）→ rest（完整字符集的剩余，按码位）。
 * 每个字只落在一片里，浏览器按 unicode-range 命中才下载，所以块越小、冷僻字的代价越小。
 * 分片只决定字落在哪个文件，不改任何字形数据；分片不依赖项目源码里出现了哪些字，
 * 新增文案不会使字体缓存失效。
 */
export function buildChunkPlan({
  latinCodepoints = [],
  baseCodepoints,
  extendedCodepoints = [],
  frequencyOrder = [],
  gb2312Order = [],
  jisOrder = [],
  big5Order = [],
  chunkSizes = CHUNK_SIZES,
  commonCodepointCount = COMMON_CHAR_COUNT,
}) {
  const sizes = { ...CHUNK_SIZES, ...chunkSizes };
  const base = new Set(baseCodepoints);
  const extended = new Set(extendedCodepoints);
  for (const codepoint of extended) {
    if (base.has(codepoint)) {
      throw new Error(`基础字符与扩展字符重复：U+${hex(codepoint)}`);
    }
  }
  for (const codepoint of latinCodepoints) {
    if (base.has(codepoint) || extended.has(codepoint)) {
      throw new Error(`西文字符与中文分片重复：U+${hex(codepoint)}`);
    }
  }

  const placed = new Set();
  const takeInOrder = (order, limit = Infinity) => {
    const taken = [];
    for (const codepoint of order) {
      if (!extended.has(codepoint) || placed.has(codepoint)) continue;
      placed.add(codepoint);
      taken.push(codepoint);
      if (taken.length >= limit) break;
    }
    return taken;
  };
  const common = takeInOrder(frequencyOrder, commonCodepointCount);
  const frequent = takeInOrder(frequencyOrder);
  const gb2312 = takeInOrder(gb2312Order);
  const jis = takeInOrder(jisOrder);
  const big5 = takeInOrder(big5Order);
  const rest = [...extended].filter((codepoint) => !placed.has(codepoint)).sort((a, b) => a - b);

  const latin = [...new Set(latinCodepoints)].sort((a, b) => a - b);
  const sections = [
    { kind: "latin", codepoints: latin, size: Math.max(latin.length, 1) },
    { kind: "base", codepoints: [...base].sort((a, b) => a - b), size: sizes.base },
    { kind: "common", codepoints: common, size: sizes.common },
    { kind: "frequent", codepoints: frequent, size: sizes.frequent },
    { kind: "gb2312", codepoints: gb2312, size: sizes.gb2312 },
    { kind: "jis", codepoints: jis, size: sizes.jis },
    { kind: "big5", codepoints: big5, size: sizes.big5 },
    { kind: "rest", codepoints: rest, size: sizes.rest },
  ];
  const chunks = [];
  for (const section of sections) {
    for (const cps of chunkCodepoints(section.codepoints, section.size)) {
      chunks.push({ index: chunks.length, kind: section.kind, cps });
    }
  }
  return chunks;
}

/** 静态字体不带轴；可变字体保留声明的字重区间，冷僻字层固定成一档。 */
export function chunkVariationAxes(weight, kind) {
  if (!Array.isArray(weight)) return undefined;
  if (kind === "rest") return { wght: RARE_WEIGHT };
  const [min, max] = weight;
  return { wght: { min, max, default: min } };
}

export function fontFileName(familyId, weight, index) {
  return `cjk-${familyId}-${[weight].flat().join("-")}-${String(index).padStart(2, "0")}.woff2`;
}

export function fontFaceRule({ family, weight, fileName, codepoints, metrics, urlPrefix }) {
  const range = formatUnicodeRange(codepoints);
  const cssWeight = [weight].flat().join(" ");
  if (!range) throw new Error(`${family} ${cssWeight} 的分片没有任何字符`);
  const overrides = metrics
    ? ` ascent-override: ${metrics.ascent}; descent-override: ${metrics.descent}; line-gap-override: ${metrics.lineGap};`
    : "";
  return `@font-face { font-family: "${family}"; font-style: normal; font-weight: ${cssWeight}; font-display: swap;${overrides} src: url("${urlPrefix ?? GENERATED_ASSET_URL_PREFIX}${fileName}") format("woff2"); unicode-range: ${range}; }`;
}

export function buildFontCss(chunksByFamily) {
  const lines = [
    "/* Generated by Client/scripts/build-fonts.mjs; do not edit. */",
    ...FONT_LICENSES.map((license) => `/* Font license: /assets/fonts/${license} */`),
  ];
  for (const family of FAMILIES) {
    const chunks = chunksByFamily[family.id];
    for (const { weight, covers = weight } of family.weights) {
      for (const chunk of chunks) {
        lines.push(
          fontFaceRule({
            family: family.family,
            weight: covers,
            fileName: fontFileName(family.id, weight, chunk.index),
            codepoints: chunk.cps,
            metrics: family.metrics,
          })
        );
      }
    }
  }
  return `${lines.join("\n")}\n`;
}

export function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function hashCodepoints(codepoints) {
  return sha256([...new Set(codepoints)].sort((a, b) => a - b).join(","));
}

export function hashText(text) {
  return sha256(Buffer.from(text, "utf8"));
}
