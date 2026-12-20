/**
 * 发行物与动画的关系可以精确到分轨，但 Bangumi 关联往往只到整张唱片。
 * 按「动画编号 + 音乐编号」查证，不按平台歌曲编号绑定。只录有曲目表或发行方
 * 署名的资料。同盘关联了别的动画时，绝不把这里的歌名复制给它。
 */
export interface RecordingCredit {
  title: string;
  artist: string;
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

const credits = new Map<string, readonly RecordingCredit[]>([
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
