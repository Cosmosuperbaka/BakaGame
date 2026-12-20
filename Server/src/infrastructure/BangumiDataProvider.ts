import type {
  AnimeAutoFilters,
  BangumiMusicTrack,
  BangumiSubjectDetails,
  BangumiSubjectSearchResult,
} from "../shared/Index";
import type { RecordingCredit } from "./BangumiRecordingCredits";

/** 数据集工作线程与服务端之间的检索资料。原名和译名共用同一条关联。 */
export interface CatalogMusicTrack extends BangumiMusicTrack {
  originalTitle?: string;
  /** 仅同一音乐编号的其他关联动画，不是本番别名。 */
  sharedWith?: string[];
  /** 唱片目录中已核实用于该动画的分轨，不能外推到同盘其他曲目。 */
  recordings?: readonly RecordingCredit[];
}

export interface CatalogSubject extends BangumiSubjectDetails {
  aliases?: string[];
  musicTracks: CatalogMusicTrack[];
}

export interface BangumiGetSubjectOptions {
  waitForImage?: boolean;
}

export interface BangumiDataProvider {
  initialize?: () => Promise<void>;
  searchSubjects(
    keyword: string,
    limit?: number,
    filters?: AnimeAutoFilters
  ): Promise<BangumiSubjectSearchResult[]>;
  /**
   * 条目详情。本地库缺封面时默认**不等回源**（猜测判定在热路径上，不能被上游往返拖慢），
   * 封面在后台补取落库；出题这类可以等一下的调用方传 `waitForImage` 换完整封面。
   * 在线 provider 的详情本就带封面，忽略该选项。
   */
  getSubject(subjectId: string, options?: BangumiGetSubjectOptions): Promise<CatalogSubject>;
  /** 角色立绘：本地数据集不含图片，只能回源取，结果写进回填缓存。 */
  resolveCharacterImage(characterId: number): Promise<string | undefined>;
  /**
   * 番剧封面：只读数据集没有图片列，命中回填缓存就直接返回，否则回源一次并落盘。
   * 搜索列表缺的封面由客户端滚进视口时经 `song.subject.image` 按需补。
   */
  resolveSubjectImage(subjectId: string): Promise<string | undefined>;
  /**
   * 释放底层资源（SQLite 句柄等）。声明为可选：远端 provider 不需要它。
   * 有了这个声明，回退 provider 就不必再写双重 `as unknown as` 去探测方法是否存在。
   */
  close?: () => void | Promise<void>;
}
