import { isRecord, STICKER_PREFIX } from "@bakagame/shared/values";
import { loadChunk } from "@/lib/ChunkRecovery";

/** 校验贴纸资源路径是否安全合法（允许 /stickers/ 与 /emojis/ 下合法静态图片，阻止外部 URL 注入与路径穿越） */
export const isValidStickerPath = (path: unknown): path is string => {
  if (typeof path !== "string") return false;
  return (
    (path.startsWith("/stickers/") || path.startsWith("/emojis/")) &&
    !path.includes("..") &&
    !path.includes("://") &&
    !path.startsWith("//") &&
    /\.(?:png|jpg|jpeg|gif|webp|apng)$/i.test(path)
  );
};

export interface StickerItem {
  key: string;
  label: string;
  path: string;
  /** 该表情自身是否为动图。同一个包里可能混装动图与静图。 */
  animated: boolean;
}

export interface StickerPack {
  /** 取自 info.txt 的 `# 名称：`，缺失时退化为目录名 */
  name: string;
  /** 目录名，用作稳定的 React key */
  dir: string;
  /** 标签栏展示的代表图，取排序后的首个表情 */
  preview: string;
  /** 整包都是动图时为真；混装包为假，此时只在具体表情上标角标 */
  animated: boolean;
  items: StickerItem[];
}

const readItem = (raw: unknown): StickerItem | null => {
  if (!isRecord(raw)) return null;
  const { key, label, path, animated } = raw;
  if (typeof key !== "string" || typeof path !== "string" || !key || !path) return null;

  return {
    key,
    label: typeof label === "string" && label ? label : key,
    path,
    animated: animated === true,
  };
};

const readPack = (raw: unknown): StickerPack | null => {
  if (!isRecord(raw)) return null;
  const { name, dir, preview, animated, items } = raw;
  if (typeof dir !== "string" || !dir) return null;

  const parsedItems = Array.isArray(items)
    ? items.map(readItem).filter((item): item is StickerItem => item !== null)
    : [];

  if (parsedItems.length === 0) return null;

  return {
    name: typeof name === "string" && name ? name : dir,
    dir,
    preview: typeof preview === "string" && preview ? preview : parsedItems[0].path,
    // 清单已算过，但混装包必须为假，因此再按条目兜底一次。
    animated: animated === true && parsedItems.every((item) => item.animated),
    items: parsedItems,
  };
};

/**
 * 取回表情包清单。清单在构建期定型，用动态 import 加载：
 * 数据随分包产物带 hash，新增表情包后文件名即变，不会被 CDN 的长期缓存挡住；
 * 同时保持按需加载，未打开过表情面板的用户不必下载整份清单。
 *
 * 格式异常时返回空数组，由调用方展示空态，不抛错打断聊天面板。
 */
export async function loadStickerPacks(): Promise<StickerPack[]> {
  try {
    const { default: payload } = await loadChunk(() => import("virtual:sticker-manifest"));
    if (!isRecord(payload) || !Array.isArray(payload.packs)) return [];

    return payload.packs.map(readPack).filter((pack): pack is StickerPack => pack !== null);
  } catch {
    return [];
  }
}

/** 表情消息的全名「包名_表情名」，给看不到图的地方用；不是表情、或清单里没有这一张时为空。 */
export async function stickerNameOf(text: string): Promise<string | undefined> {
  if (!text.startsWith(STICKER_PREFIX)) return undefined;
  const path = text.slice(STICKER_PREFIX.length);
  for (const pack of await loadStickerPacks()) {
    const item = pack.items.find((entry) => entry.path === path);
    if (item) return `${pack.name}_${item.label}`;
  }
  return undefined;
}

/** 表情资源路径到表情名的索引 */
export type StickerLabelIndex = ReadonlyMap<string, string>;

let labelIndex: Promise<StickerLabelIndex> | undefined;

/**
 * 取「资源路径 → 表情名」索引，供已渲染的表情图片写替代文本。
 * 复用 `loadStickerPacks` 的同一份构建期清单，不另建表情表；
 * 索引只建一次并常驻（同一进程内重复调用拿到同一个 Promise），免得每条表情消息都重新解析清单。
 */
export function loadStickerLabels(): Promise<StickerLabelIndex> {
  labelIndex ??= loadStickerPacks().then(
    (packs) =>
      new Map(packs.flatMap((pack) => pack.items.map((item) => [item.path, item.label] as const)))
  );
  return labelIndex;
}
