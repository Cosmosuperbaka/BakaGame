import type { SongAudioQuality } from "../../shared/Index";

/** 指定音质取到的播放地址。实际档位可能低于请求的档位：曲目没有那一档或账号没有权限时上游会降档。 */
export interface SongAudioVariant {
  url: string;
  quality: SongAudioQuality;
  /** 上游报的文件格式（小写，如 `flac`、`mp3`、`m4a`）；没报时缺席，交给客户端试播判定。 */
  format?: string;
}

/** 上游的文件格式字段归一成小写短名；空串与非字符串都按「没报」处理。 */
export const readAudioFormat = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const format = value.trim().toLowerCase().replace(/^\./, "");
  return /^[a-z0-9-]{1,12}$/.test(format) ? format : undefined;
};
