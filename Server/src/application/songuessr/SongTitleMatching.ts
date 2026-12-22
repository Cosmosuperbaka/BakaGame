/** 曲名/专辑/歌手的归一、相似度与匹配门禁（出题候选过滤的纯函数）。 */
import type { CatalogMusicTrack, CatalogSubject } from "../../infrastructure/BangumiDataProvider";
import { normalizedArtists, recordingArtists } from "../../infrastructure/music/RecordingMatch";
import { AppError } from "../../domain/Errors";
import { stripVersionInfo } from "../../domain/TitlePatterns";
import {
  artistsOverlap,
  extractArtistTokens,
  extractCanonicalTitle,
  normalizeComparableText,
} from "../../infrastructure/music/MusicDeduplicator";
import {
  BangumiMusicTrack,
  BangumiMusicTrackKind,
  BangumiSubjectDetails,
  SongDetails,
  SongSearchResult,
  isBangumiCreditsEntry,
} from "../../shared/Index";

/**
 * Bangumi 曲目与平台候选比对用的归一：与去重、判对同一口径（繁简、全半角、大小写、
 * 空白、标点与符号）。Bangumi 的曲目名、番剧名多是人工录入，波浪线、顿号与繁简写法
 * 常和平台不一样；两边口径不一致时，同一首歌在出题门禁里会被当成两首。
 */
export const normalizeSongText = (value: string) => normalizeComparableText(value);

export const normalizeSongTitle = (value: string) => normalizeSongText(stripVersionInfo(value));

/** 原始标题优先，译名仍参与召回、核对和展示。两者不能拆成两份抽签权重。 */
export const trackTitles = (track: CatalogMusicTrack): string[] =>
  track.originalTitle && track.originalTitle !== track.title
    ? [track.originalTitle, track.title]
    : [track.title];

/** 作品别名只用于核对，不用来扩张上游请求或给短缩写做子串匹配。 */
export const attributionNames = (anime: CatalogSubject): string[] => [
  ...new Set(
    [
      anime.name,
      anime.nameCn,
      ...(anime.aliases ?? []).filter((alias) => normalizeSongText(alias).length >= 4),
    ].filter(Boolean)
  ),
];

/**
 * 「候选名是期望名的截断」这一方向的匹配门槛：截断名既够长、又占原名足够比例才算匹配。
 * 反方向（候选名**包含**期望名，如 `曲名 - 番剧名`、`曲名 (TV Size)`）是合法常态，保持宽松。
 */
export const MIN_TRUNCATED_TITLE_LENGTH = 4;
export const MIN_TRUNCATED_TITLE_RATIO = 0.6;

/**
 * 曲名里的「多曲并列」分隔符：双 A 面单曲、合作曲会把两首歌写进同一个条目名，
 * 必须先拆段再比对，否则会被「截断门槛」误判成「候选只是原名的一小段」而拒掉。
 * **只认真正的曲目列表分隔符**（`/` `／` `・` 与合作署名），不认 `;` `&` `,` `、`：
 * 后者常是作品名内部的标点，拆出来的「段」并不是歌名。
 */
export const TITLE_SEGMENT_SEPARATOR_PATTERN = /[/／・]|\bfeat(?:uring)?\.?\b|\bwith\b/iu;

export const splitTitleSegments = (value: string): string[] =>
  value.split(TITLE_SEGMENT_SEPARATOR_PATTERN).map(normalizeSongTitle).filter(Boolean);

export const songTitleSimilarity = (candidateTitle: string, expectedTitle: string): number => {
  // 版权署名 / 制作委员会条目不是歌曲，直接判不匹配。
  if (isBangumiCreditsEntry(candidateTitle) || isBangumiCreditsEntry(expectedTitle)) return 0;
  const normCandidate = normalizeSongTitle(candidateTitle);
  const normExpected = normalizeSongTitle(expectedTitle);
  if (!normCandidate || !normExpected) return 0;
  if (normCandidate === normExpected) return 2;
  // 多曲并列：条目名或候选名拆段后任一段完全一致，即视为同一首。
  const expectedSegments = splitTitleSegments(expectedTitle);
  if (expectedSegments.length > 1) {
    const candidateSegments = new Set(splitTitleSegments(candidateTitle));
    if (expectedSegments.some((segment) => segment.length >= 2 && candidateSegments.has(segment))) {
      return 1;
    }
  }
  const minLen = Math.min(normCandidate.length, normExpected.length);
  if (minLen < 2) return 0;
  // 候选名更长：`曲名 - 番剧名` / `曲名 (TV Size)` 这类合法形态，照旧放行。
  if (normCandidate.includes(normExpected)) return 1;
  // 候选名更短：只接受「截断得不多」的情形（见上面的门槛注释）。
  const maxLen = Math.max(normCandidate.length, normExpected.length);
  return Number(
    normExpected.includes(normCandidate) &&
      minLen >= MIN_TRUNCATED_TITLE_LENGTH &&
      minLen / maxLen >= MIN_TRUNCATED_TITLE_RATIO
  );
};

export const isSongTitleMatch = (candidateTitle: string, expectedTitle: string): boolean =>
  songTitleSimilarity(candidateTitle, expectedTitle) > 0;

/**
 * 判对用的曲名键：先去掉版本后缀，再走聚合去重同一套归一（繁简、全半角、标点）。
 * 判对与去重必须同源：去重已把两个平台的同一作品并成一个代表，
 * 判对若用更弱的归一，玩家选到「对的那首」仍会被判错。
 */
const answerTitleKey = (title: string) => extractCanonicalTitle(stripVersionInfo(title));

/**
 * 猜测是否就是答案：歌曲 id 相同或是答案的备用音源 id，
 * 否则曲名（归一后）相同且歌手有交集（含别名）。
 * 归一后为空串的曲名（纯符号）没有可比较的内容，不能互相判对。
 */
export const isSameAnswerSong = (
  guess: Pick<SongDetails, "id" | "title" | "artist">,
  answer: Pick<SongDetails, "id" | "title" | "artist">,
  alternateSongIds: readonly string[]
): boolean => {
  if (guess.id === answer.id || alternateSongIds.includes(guess.id)) return true;
  const guessTitle = answerTitleKey(guess.title);
  if (!guessTitle || guessTitle !== answerTitleKey(answer.title)) return false;
  return artistsOverlap(extractArtistTokens(guess.artist), extractArtistTokens(answer.artist));
};

/** 明确指向翻唱、改编或非原唱的标记（标题、专辑与标签通用）。 */
export const COVER_MARKER_PATTERN =
  /翻唱|翻錄|翻录|カバー|커버|\bcover(?:ed|s|ing)?\b|重唱|再唱|自翻|试唱|試唱|模仿|リミックス|カヴァー/iu;
/** 没有人声的版本标记：伴奏、纯音乐、卡拉 OK —— 这类音轨根本无法当题面。 */
export const NO_VOCAL_VERSION_PATTERN =
  /伴奏|純伴奏|纯伴奏|纯音乐|纯音楽|純音樂|純音楽|(?:off|without|no)[\s-]*vocals?\b|インスト|karaoke|カラオケ|伴唱|和声伴奏|ボーカルレス|\binstrumental\b|\binst\.?(?=\s*[)）\]】]|$)/iu;
/** 非原唱演绎版本标记：无人声版本 + 现场 / 不插电 / demo 等演绎形态。 */
export const NON_ORIGINAL_VERSION_PATTERN = new RegExp(
  `${NO_VOCAL_VERSION_PATTERN.source}|\\blive\\b|现场|現場|演唱会|演唱會|acoustic|不插电|不插電|demo|试听|試聽`,
  "iu"
);
/**
 * 台词 / 广播剧音轨标记：这类「曲目」里没有人唱歌，放进题面等于放一段对白，
 * 玩家根本无从猜起。注意「ドラマチック / ドラマティック」（dramatic）是正常曲名，必须排除。
 */
export const DRAMA_TRACK_PATTERN =
  /ドラマ(?!チック|ティック|ツルギー)|(?:sound|mini)\s*drama|口白|对白轨|對白軌|voice\s*drama|audio\s*drama|\bdrama\s*(?:cd|part|track)\b|ミニドラマ|ボイスドラマ|短編ドラマ|台詞|セリフ/iu;
/**
 * 电台 / 谈话节目分轨标记：玩家听到一段谈话根本无从猜番，与台词轨同类。
 * 只认「节目分轨」形态（ラジオ + 出張版 / 第 N 回 / #NN），不碰叫《ラジオ》的正常歌名。
 */
export const RADIO_TALK_TRACK_PATTERN =
  /ラジオ[^\n]{0,20}(?:出張版|第\s*\d+\s*回|#\s*\d+)|フリートーク|トーク\s*コーナー|\bradio\s*digest\b|广播节目|廣播節目/iu;
/**
 * 纯编号音轨名（`M-815` / `Track 01` / `BGM 12`）：原声带里的曲目常只有编号，
 * 玩家听到的是一段配乐而不是一首歌。
 */
export const TRACK_NUMBER_TITLE_PATTERN =
  /^\s*(?:(?:m|track|inst|bgm|音轨|音軌|トラック)[\s\-_#.]*\d{1,4}|\d+[a-z]?m\d{1,3}_[a-z]\d{1,3})\s*$/iu;
/**
 * 专辑名里能证明「这是动画的盘」的发行上下文。
 * 用于番剧级兜底：**专辑名含番剧名**本身不足以证明归属（泛用名会撞车），
 * 真正的动画盘几乎总带这类发行标记。
 */
export const ANIME_RELEASE_CONTEXT_PATTERN =
  /アニメ|animation|オリジナルサウンドトラック|サウンドトラック|original\s*sound\s*track|sound\s*track|\bost\b|オリジナル|原声|原聲|主題歌|主题歌|テーマソング|キャラクターソング|キャラソン|特典|ソング集|ボーカル|vocal|ベスト|best|音楽|音乐|アルバム|album|コレクション|collection|コンプリート|complete|劇伴|cd|盤|盘/iu;
/**
 * 器乐改编 / 二次演奏标记：管弦、交响、钢琴、八音盒等。它们与原唱原版
 * 完全不是同一次录音，即使曲名一模一样也必须排在原版之后。
 */
export const INSTRUMENTAL_ARRANGEMENT_PATTERN =
  /交响|交響|管弦|オーケストラ|\borchestra\b|吹奏楽|吹奏乐|すいそうがく団|弦乐|弦樂|钢琴|鋼琴|ピアノ|\bpiano\b|八音盒|音乐盒|音樂盒|オルゴール|music\s*box|演奏|器乐版|純器樂|instrumental|アレンジ|\barra[gn]\w*|改编|改編|アコースティック/iu;
/**
 * 非原唱标记与其降权分。命中即降权，但**只在 Bangumi 曲目自身没有该标记时生效**：
 * 题面本身就是 Cover / Arrange / Remix 版本时，不该把候选都当成「非原版」罚一遍
 * （否则该曲目所有候选一起被降权，等于随机）。
 */
export const NON_ORIGINAL_MARKERS: ReadonlyArray<readonly [RegExp, number]> = [
  [COVER_MARKER_PATTERN, 5],
  [NON_ORIGINAL_VERSION_PATTERN, 4],
  [INSTRUMENTAL_ARRANGEMENT_PATTERN, 5],
];

/** 同一唱片在搜索中可能带字面量换行，详情中则真的换行。只去掉末行的作曲署名。 */
export const stripAlbumCredit = (name: string): string =>
  name.replace(/(?:\r?\n|\\n)\s*(?:音[楽乐樂]|作曲|music)\s*[:：][^\r\n\\]+$/iu, "");

/** 同一发行物常有动画前缀和卷号标法的差别。只剥固定包装，保留作品名、卷数和副标题。 */
const releaseName = (name: string) =>
  normalizeSongTitle(
    stripAlbumCredit(name)
      .normalize("NFKC")
      .replace(/^TV(?:アニメ(?:ーション)?|动画|動畫)\s*/iu, "")
      .replace(/CD\s*Vol(?:ume)?\.?\s*(?=\d)/iu, "CD")
  );

const releaseVolume = (name: string): number | undefined => {
  const hit = name
    .normalize("NFKC")
    .match(
      /(?:第\s*(\d+)\s*[卷巻]|(?:cd\s*(?:vol(?:ume)?\.?)?|vol(?:ume)?\.?|サウンドトラック|sound\s*track|\bost|原[声聲]带?)\s*(\d+))/iu
    );
  return hit ? Number(hit[1] ?? hit[2]) : undefined;
};

/**
 * 候选歌曲的专辑名与 Bangumi 曲目名完全一致（规范化后）时，视为「原版发行」特征。
 *
 * 为什么必须认这个特征：
 * 1. **单曲版原版**：原唱原版通常发行在同名单曲/专辑里（YOASOBI《勇者》的专辑名
 *    就是《勇者》），而同名翻唱挂在《勇者-葬送的芙莉莲OP》这类自建合辑下。两者曲名
 *    完全相同（相似度并列）时，专辑名是否命中是唯一能区分原版的免费信号。
 * 2. **整张原声带条目**：Bangumi 会把动画原声带整张专辑挂成一条关联曲目
 *    （曲目名 = 专辑名，如《君の名は。》），此时按曲名检索只能召回同名翻奏
 *    （《交响组曲「君の名は。」》），官方原声带里真正的曲目（前前前世 / スパークル…）
 *    只有专辑名能命中。允许专辑名命中，才能让官方原版进入候选池。
 */
export const isSongAlbumMatch = (
  candidateAlbum: string | undefined,
  expectedTitle: string
): boolean => {
  if (!candidateAlbum) return false;
  const normalizedAlbum = releaseName(candidateAlbum);
  const normalizedTitle = releaseName(expectedTitle);
  return Boolean(normalizedAlbum) && normalizedAlbum === normalizedTitle;
};

/** 歌手名是否与 Bangumi 记录有交集，无记录时返回 undefined（不参与加减分）。 */
export const artistOverlap = (
  candidate: SongSearchResult,
  track: BangumiMusicTrack
): boolean | undefined => {
  const trackArtists = track.artist ? normalizedArtists(track.artist) : new Set<string>();
  if (trackArtists.size === 0) return undefined;
  const candidateArtists = recordingArtists(candidate);
  if (candidateArtists.size === 0) return undefined;
  for (const artist of trackArtists) {
    if (candidateArtists.has(artist)) return true;
    // 「甲と乙 / 乙」可由重复的独立署名划出甲。不能按单个假名拆所有艺名。
    if (trackArtists.size < 2 || !artist.includes("と")) continue;
    const pair = /^([^と]{2,})と([^と]{2,})$/u.exec(artist);
    if (!pair) continue;
    if (
      (trackArtists.has(pair[2]!) && candidateArtists.has(pair[1]!)) ||
      (trackArtists.has(pair[1]!) && candidateArtists.has(pair[2]!))
    )
      return true;
  }
  return false;
};

/**
 * 「候选名只是条目名的一截」时，专辑名能否把候选锚到这条目 / 这部番上。
 * 只靠「出现在带番剧名的检索结果里」不算锚点（网易云模糊检索会把无关同名曲一起召回）。
 * 认可的锚点：专辑名含**番剧名**（且带发行上下文，见 `albumNameScore` 的同一道闸门），
 * 或专辑名含**条目名**（官方盘与自建上传常直接以条目名 / 曲名命名专辑）。
 */
export const albumAnchorsWork = (
  albumName: string | undefined,
  track: BangumiMusicTrack,
  animeNames: readonly string[]
): boolean => {
  if (!albumName) return false;
  const normalizedAlbum = normalizeSongTitle(albumName);
  if (!normalizedAlbum) return false;
  const animeLinked = animeNames.some((name) => {
    const normalizedName = normalizeSongTitle(name);
    return normalizedName.length >= 4 && normalizedAlbum.includes(normalizedName);
  });
  if (animeLinked) return ANIME_RELEASE_CONTEXT_PATTERN.test(albumName);
  const normalizedEntry = normalizeSongTitle(track.title);
  return normalizedEntry.length >= 4 && normalizedAlbum.includes(normalizedEntry);
};

/**
 * 候选出现在「曲名 + 番剧名 / 中文名」检索结果里的加分：原版的专辑名多为
 * 「番剧名 - 曲名」形态只拿曲名分，加 3 后能反超拿满「曲名 + 专辑名」分的同名原创，
 * 又不会盖过「歌手与 Bangumi 记录有交集 +4」这条更硬的证据。
 */
export const ANIME_SCOPED_BONUS = 3;

/**
 * 「非音乐」曲目 kind：条目本身是广播剧 / 电台 / 朗读，走专辑路径会把分轨对白当歌出题。
 * 其余 kind 一律允许专辑兜底（**黑名单制**）：看似「单曲型」的 `opening` / `ending`
 * 条目里同样可能塞着整张角色歌 CD，排除它们会让这些条目永远零候选；撞名风险由
 * 「仅常规检索完全无候选时才走这条路 + 专辑名与条目名对得上（`albumNameScore`）」压住。
 */
export const NON_MUSIC_TRACK_KINDS: ReadonlySet<BangumiMusicTrackKind> =
  new Set<BangumiMusicTrackKind>(["drama", "radio", "reading"]);

export const isAlbumLikeTrackKind = (kind: BangumiMusicTrackKind): boolean =>
  !NON_MUSIC_TRACK_KINDS.has(kind);

/** 专辑检索取回的候选专辑数。 */
export const ALBUM_SEARCH_LIMIT = 10;

/**
 * 专辑名里的通用词：不承载「这是哪部作品」的信息，不能作为匹配依据。
 * 判重时必须先剔除，否则同系列的两张专辑（《X 角色歌集》与《Y 角色歌集》）会因为
 * 共享「角色歌集」而被判成同一张。
 */
export const ALBUM_GENERIC_TOKENS: ReadonlySet<string> = new Set([
  "tv",
  "tvアニメ",
  "アニメ",
  "アニメーション",
  "剧场版",
  "劇場版",
  "映画",
  "ova",
  "oad",
  "character",
  "キャラクター",
  "キャラクターソング",
  "キャラソン",
  "角色歌",
  "角色曲",
  "soundtrack",
  "サウンドトラック",
  "オリジナルサウンドトラック",
  "ost",
  "原声",
  "原声带",
  "原声集",
  "album",
  "アルバム",
  "mini",
  "ミニアルバム",
  "collection",
  "コレクション",
  "best",
  "ベスト",
  "song",
  "songs",
  "ソング",
  "ソングス",
  "music",
  "ミュージック",
  "vocal",
  "ボーカル",
  "theme",
  "テーマ",
  "主题歌",
  "主題歌",
  "opening",
  "ending",
  "オープニング",
  "エンディング",
  "vol",
  "シリーズ",
  "series",
  "disc",
  "cd",
  "特典",
  "初回",
  "限定",
  "盤",
  "编",
  "篇",
]);

/** 短番名出现在另一部作品名中时，即使带原声标记也不能证明归属。保留原文边界再判定。 */
export function hasEmbeddedAnimeName(album: string | undefined, names: readonly string[]): boolean {
  if (!album || !ANIME_RELEASE_CONTEXT_PATTERN.test(album)) return false;
  const text = album.normalize("NFKC").toLowerCase();
  let embedded = false;
  for (const name of names) {
    const key = name.normalize("NFKC").trim().toLowerCase();
    if (!key) continue;
    for (let at = text.indexOf(key); at !== -1; at = text.indexOf(key, at + key.length)) {
      const right = text.slice(at + key.length);
      // 续作编号紧随片名。它与「原声带 Vol. 2」的唱片卷号位置不同。
      if (
        /^\s*(?:[2-9]\d?(?!\d)|(?:ii|iii|iv|vi{0,3}|ix|x)\b|第\s*[\d二三四五六七八九十]+\s*[期季部]|season\s*[2-9]\d?\b)/u.test(
          right
        )
      ) {
        embedded = true;
        continue;
      }
      if (key.length >= 4) return false;
      const left = text.slice(0, at).replace(/(?:tv)?(?:アニメ|动画|動畫|动漫|動漫)$/u, "");
      const joinedLeft = /[\p{L}\p{N}]$/u.test(left);
      const joinedRight =
        /^[\p{L}\p{N}]/u.test(right) &&
        !/^(?:原[声聲]|主[题題]歌|特典|音[乐楽]|キャラ|オリジナル|サウンドトラック|ost\b|[oe]p\d*)/u.test(
          right
        );
      if (!joinedLeft && !joinedRight) return false;
      embedded = true;
    }
  }
  return embedded;
}

/** 把名称拆成有区分度的词元（归一化 → 按分隔符切分 → 去通用词、纯数字与单字）。 */
export const albumNameTokens = (value: string): string[] =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .split(/[\s/／・,，、＆&+＋\-–—_:：'"'"'"'"「」『』【】()（）[\]]+/u)
    .map((token) => token.trim())
    .filter(
      (token) => token.length >= 2 && !/^\d+$/u.test(token) && !ALBUM_GENERIC_TOKENS.has(token)
    );

/** 名称里的数字词元（归一化去掉前导零）：专辑系列号靠它区分。 */
export const nameDigits = (value: string): Set<string> =>
  new Set((value.normalize("NFKC").match(/\d+/gu) ?? []).map((digits) => String(Number(digits))));

/**
 * 专辑名与条目名的相似度分（0 表示不是同一张专辑）。
 * 分档：100 = 归一化后全等；60 = 互相包含且短名 ≥ 4 字符；10 + 特征词元数 × 5
 * （数字词元命中再 +20）= 专辑名含番剧名且与条目名共享 ≥ 4 字符特征词元。
 * 例外（直接 0）：专辑名恰好等于番剧名且没有发行上下文、歌手也对不上（见函数内注释）。
 */
/** 专辑名与条目名归一化后**全等**的得分档：搜到的就是同名那张盘，证据最稳。 */
export const ALBUM_NAME_EXACT_SCORE = 100;

export const albumNameScore = (
  albumName: string,
  trackTitle: string,
  animeNames: readonly string[] = [],
  /**
   * 专辑歌手与 Bangumi 条目歌手是否有交集。用来给「专辑名恰好等于番剧名」这个
   * 高危形态留一条例外：官方同名盘（歌手与条目记录对得上）仍认，陌生歌手的
   * 同名自建盘不认。
   */
  albumArtistMatches = false
): number => {
  const albumVolume = releaseVolume(albumName);
  const trackVolume = releaseVolume(trackTitle);
  const normalizedAlbum = releaseName(albumName);
  const normalizedTitle = releaseName(trackTitle);
  if (!normalizedAlbum || !normalizedTitle) return 0;
  // 平台会省略末尾卷号。只允许完整前缀继续接受下方的发行与歌手校验；
  // 仅共享系列词元的另一张专辑不能顶替指定的卷，两个明确卷号也不能相悖。
  if (
    trackVolume !== undefined &&
    albumVolume !== trackVolume &&
    (albumVolume !== undefined || !normalizedTitle.startsWith(normalizedAlbum))
  )
    return 0;
  if (hasEmbeddedAnimeName(albumName, animeNames)) return 0;
  if (normalizedAlbum === normalizedTitle) return ALBUM_NAME_EXACT_SCORE;
  // 泛用名撞车：专辑名恰好等于**番剧名**（且完全没有发行上下文、歌手也对不上）时，
  // 条目名与它的「互相包含 / 共享特征词元」几乎是必然 —— 这条证据是循环的，不能算。
  const bareWorkName = animeNames.some((name) => {
    const normalizedName = normalizeSongTitle(name);
    return Boolean(normalizedName) && normalizedName === normalizedAlbum;
  });
  if (bareWorkName && !albumArtistMatches && !ANIME_RELEASE_CONTEXT_PATTERN.test(albumName))
    return 0;
  const shorter =
    normalizedAlbum.length <= normalizedTitle.length ? normalizedAlbum : normalizedTitle;
  const longer = shorter === normalizedAlbum ? normalizedTitle : normalizedAlbum;
  if (shorter.length >= 4 && longer.includes(shorter)) return 60;

  const albumTokens = new Set(albumNameTokens(albumName));
  const shared = albumNameTokens(trackTitle).filter((token) => albumTokens.has(token));
  if (!shared.some((token) => token.length >= 4)) return 0;
  const hasAnimeName = animeNames.filter(Boolean).some((name) => {
    const normalizedName = normalizeSongTitle(name);
    return Boolean(normalizedName) && normalizedAlbum.includes(normalizedName);
  });
  if (!hasAnimeName) return 0;

  const albumDigits = nameDigits(albumName);
  const digitHit = [...nameDigits(trackTitle)].some((digits) => albumDigits.has(digits)) ? 20 : 0;
  return 10 + shared.length * 5 + digitHit;
};

/**
 * 歌手名作为检索词的长度上限：Bangumi 的 `artist` 常是整串声优列表，拼进检索词后
 * 网易云什么都搜不到——超过这个长度就只用番剧名去搜。
 */
export const MAX_ARTIST_QUERY_LENGTH = 32;

/**
 * 专辑型条目的类型关键词：用于拼「番剧名 + 角色曲」这类检索词。
 */
export const ALBUM_KIND_KEYWORDS: readonly string[] = [
  "キャラクターソング",
  "キャラソン",
  "オリジナルサウンドトラック",
  "サウンドトラック",
  "オープニングテーマ",
  "エンディングテーマ",
  "主題歌",
  "テーマソング",
  "ボーカルアルバム",
  "イメージアルバム",
  "ミュージックコレクション",
  "ソングコレクション",
  "ドラマ",
  "ベスト",
];

/** 去掉「TVアニメ『番剧名』」「アニメ「番剧名」」这类包裹，只留专辑自身的名字。 */
export const stripAnimeWrapper = (title: string, animeNames: readonly string[]): string => {
  let result = title;
  for (const name of animeNames) {
    if (!name) continue;
    for (const wrapper of [
      `TVアニメ『${name}』`,
      `TVアニメ「${name}」`,
      `アニメ『${name}』`,
      `アニメ「${name}」`,
      `TVアニメ ${name}`,
      `TV动画《${name}》`,
      `动画《${name}》`,
      `『${name}』`,
      `「${name}」`,
    ]) {
      result = result.split(wrapper).join(" ");
    }
  }
  return result
    .replace(/^(?:TVアニメ|TV动画|アニメ|劇場版|映画)\s*/u, "")
    .replace(/\s+/gu, " ")
    .trim();
};

/**
 * 专辑型条目的检索词序列（按优先级）：按「条目名 → 剥掉番剧名包裹后的余部 →
 * 番剧名 + 类型关键词 → 番剧名」逐级放宽，只用条目名检索经常因双方命名差异搜不到。
 */
export const buildAlbumQueries = (
  track: BangumiMusicTrack,
  anime: BangumiSubjectDetails
): string[] => {
  const animeNames = [anime.name, anime.nameCn].filter((name): name is string => Boolean(name));
  const queries: string[] = [];
  const push = (value: string) => {
    const trimmed = value.trim();
    if (trimmed && !queries.includes(trimmed)) queries.push(trimmed);
  };
  const titles = trackTitles(track);
  for (const title of titles) push(title);
  push(stripAnimeWrapper(titles[0], animeNames));
  const kindKeyword = ALBUM_KIND_KEYWORDS.find((keyword) =>
    titles.some((title) => title.includes(keyword))
  );
  if (kindKeyword) {
    for (const name of animeNames) push(`${name} ${kindKeyword}`);
  }
  for (const name of animeNames) push(name);
  return queries;
};

export const ALBUM_RETRY_DELAY_MS = 1_200;

/**
 * 上游偶发失败时重试一次。限流和队列拥塞时直接将错误交给调用方，避免在冷却期重复请求。
 */
export const retryOnce = async <T>(task: () => Promise<T>): Promise<T> => {
  try {
    return await task();
  } catch (error) {
    const code = error instanceof AppError ? error.code : "";
    if (code === "MUSIC_API_RATE_LIMITED" || code === "MUSIC_API_BUSY") throw error;
    await Bun.sleep(ALBUM_RETRY_DELAY_MS);
    return task();
  }
};

/**
 * 专辑路径取回的曲目里要直接剔除的非歌形态：伴奏 / 纯音乐 / 现场 / 翻唱 / 台词。
 * 专辑（尤其 OST 与角色歌合辑）通常把 off vocal 版一并收录，它们不是可出的原曲。
 */
export const isUnplayableAlbumTrack = (title: string): boolean =>
  NON_ORIGINAL_VERSION_PATTERN.test(title) ||
  COVER_MARKER_PATTERN.test(title) ||
  INSTRUMENTAL_ARRANGEMENT_PATTERN.test(title) ||
  DRAMA_TRACK_PATTERN.test(title) ||
  RADIO_TALK_TRACK_PATTERN.test(title);

/**
 * 专辑里的二次创作分轨标记：Remix / TV Size / Game Size / Short 版。
 * 与 isUnplayableAlbumTrack 的区别：这些分轨仍是**可出的歌**（原版不在这张盘时
 * 降级可出），但**原版存在时不得随机抢先**。
 */
