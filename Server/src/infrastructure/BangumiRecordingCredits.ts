/**
 * 发行物与动画的关系可以精确到分轨，但 Bangumi 关联往往只到整张唱片。
 * 按「动画编号 + 音乐编号」查证，不按平台歌曲编号绑定。只录有曲目表或发行方
 * 署名的资料。同盘关联了别的动画时，绝不把这里的歌名复制给它。
 */
export interface RecordingCredit {
  title: string;
  artist: string;
  /** 发行方明确列出的同曲异名（例如另一种演唱语言）。 */
  aliases?: readonly string[];
  /** 另一部作品冠名的合盘还须核对盘名与录音时长。 */
  sharedRelease?: { album: string; durationMs: number };
}

// https://miabyss.com/news/article_140.html
// https://books.rakuten.co.jp/rb/16119658/
// 总集篇的具体使用段落见 https://nico25eigo.com/bgm-journeys-dawn/ 和 https://nico25eigo.com/bgm-wandering-twilight/
const soundtrack = (title: string, durationMs: number): RecordingCredit => ({
  title,
  artist: "Kevin Penkin",
  sharedRelease: {
    album: "劇場版「メイドインアビス 深き魂の黎明」オリジナルサウンドトラック",
    durationMs,
  },
});

// https://radwimps.jp/music/8451/ 与 https://radwimps.jp/music/8929/
// 有的平台把包含纯配乐的多条分轨都标成插曲，按发行方公布的四首主題歌核对。
const yourName = [
  { title: "夢灯籠", aliases: ["Dream lantern"], artist: "RADWIMPS" },
  { title: "前前前世", aliases: ["Zenzenzense"], artist: "RADWIMPS" },
  { title: "スパークル", aliases: ["Sparkle"], artist: "RADWIMPS" },
  { title: "なんでもないや", aliases: ["Nandemonaiya"], artist: "RADWIMPS" },
] as const;

const credits = new Map<string, readonly RecordingCredit[]>([
  ["160209:187695", yourName],
  ["160209:207556", yourName],
  // https://radwimps.jp/ningenkaika/
  ["160209:198229", [yourName[1], yourName[2]]],
  // https://shingeki.tv/season3/music/soundtrack.php 和 https://times.abema.tv/articles/-/10035872
  // 外传的两集使用女声版片尾，原声带同时收录了伴奏，不能按主系列名借整张盘。
  [
    "221781:283383",
    [
      {
        title: "Call your name <Gv>",
        artist: "Gemie",
        sharedRelease: {
          album: "「進撃の巨人」Season 3 オリジナルサウンドトラック",
          durationMs: 259000,
        },
      },
    ],
  ],
  // https://kobukuro.com/discography/detail/6050/
  ["1443:8905", [{ title: "Summer rain", artist: "コブクロ / Kobukuro" }]],
  // https://www.jvcmusic.co.jp/round/index.html
  ["531:60263", [{ title: "Rainbow", artist: "ROUND TABLE" }]],
  ["768:60263", [{ title: "Groovin' Magic", artist: "ROUND TABLE" }]],
  ["995:60263", [{ title: "パズル", artist: "ROUND TABLE" }]],
  ["10238:60263", [{ title: "Sunny Side Hill", artist: "ROUND TABLE" }]],
  // https://columbia.jp/artist-info/leoimai/info/59328.html
  ["227718:252569", [{ title: "Bite", artist: "LEO今井" }]],
  // https://www.marv.jp/titles/mc/1369/
  ["36957:52150", [{ title: "Fire", artist: "BLAZE" }]],
  ["240798:294206", [soundtrack("Echos", 224000), soundtrack("Faith", 273000)]],
  ["240799:294206", [soundtrack("reBirth ft. Takeshi Saito", 278000)]],
]);

export const recordingCredits = (subjectId: number, musicId: number) => {
  const recordings = credits.get(subjectId + ":" + musicId);
  return recordings ? { recordings } : {};
};
