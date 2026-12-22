import type { CEECharacterView } from "../../src/shared/Index";

// Snapshot scope: four confirmed TV works. Locally namespaced character IDs are
// distinct from Bangumi IDs. Only necessary factual credits/community tags retained.
// Source URLs and coverage limits are in scripts/CEEPrivateTournamentPreview.zh.md.
const shows = [
  [
    135275,
    "この素晴らしい世界に祝福を！",
    "为美好的世界献上祝福！",
    2016,
    ["奇幻", "异世界", "搞笑"],
    "金﨑貴臣",
    "スタジオディーン",
  ],
  [
    9717,
    "魔法少女まどか☆マギカ",
    "魔法少女小圆",
    2011,
    ["奇幻", "魔法少女", "原创"],
    "新房昭之",
    "SHAFT",
  ],
  [
    1424,
    "けいおん！",
    "轻音少女",
    2009,
    ["音乐", "校园", "日常"],
    "山田尚子",
    "京都アニメーション",
  ],
] as const;
const kOnSecond = { id: 3774, name: "けいおん！！", nameCn: "轻音少女 第二季", year: 2010 };
const members = [
  [9101, 0, "めぐみん", "惠惠", "female", "高橋李依", "魔法使"],
  [9102, 0, "アクア", "阿库娅", "female", "雨宮天", "女神"],
  [9103, 0, "佐藤和真", "佐藤和真", "male", "福島潤", "冒险者"],
  [9201, 1, "鹿目まどか", "鹿目圆", "female", "悠木碧", "学生"],
  [9202, 1, "暁美ほむら", "晓美焰", "female", "斎藤千和", "转学生"],
  [9203, 1, "巴マミ", "巴麻美", "female", "水橋かおり", "前辈"],
  [9204, 1, "鹿目タツヤ", "鹿目达也", "male", "水橋かおり", "弟弟"],
  [9301, 2, "平沢唯", "平泽唯", "female", "豊崎愛生", "吉他"],
  [9302, 2, "秋山澪", "秋山澪", "female", "日笠陽子", "贝斯"],
  [9303, 2, "田井中律", "田井中律", "female", "佐藤聡美", "架子鼓"],
] as const;

export const offlineCast: CEECharacterView[] = members.map(
  ([id, show, name, nameCn, gender, actor, tag]) => {
    const [subjectId, title, titleCn, year, tags, director, studio] = shows[show];
    const subject = { id: subjectId, name: title, nameCn: titleCn, year };
    const works = show === 2 ? [subject, kOnSecond] : [subject];
    const characterTags = show === 2 ? ["轻音部", tag] : [tag];
    return {
      id,
      name,
      nameCn,
      gender,
      imageUrl: undefined,
      popularity: 0,
      highestRating: -1,
      earliestAppearance: year,
      latestAppearance: works.at(-1)!.year,
      summary: "",
      subjectTags: [...tags],
      characterTags,
      voiceActors: [actor],
      metaTags: [...tags, ...characterTags, actor],
      appearances: works.map((work) => ({ ...work, rating: 0, ratingCount: 0 })),
      comparisonAppearances: works.map(({ id, name, nameCn }) => ({ id, name, nameCn })),
      extraTags: [
        { section: "导演", tags: [director] },
        { section: "动画制作", tags: [studio] },
      ],
    };
  }
);

/** Search menu facts only. Guess feedback comes exclusively from authorized server actions. */
export const offlineLookupRows = offlineCast.map(({ id, name, nameCn, appearances }) => ({
  id,
  name,
  nameCn,
  appearances: appearances.map(({ id, name, nameCn }) => ({ id, name, nameCn })),
}));

const offlineReviewedKeyByCharacter = new Map<number, string>(
  members.map(([id, show]) => [id, "offline-series-" + shows[show][0]])
);
const offlineReviewedTitles = new Map<string, string>(
  shows.map((show) => ["offline-series-" + show[0], show[2]])
);
export const offlineCatalog = {
  version: "local-offline-tv-cast-v2",
  displayNameForSeries: (key: string) => offlineReviewedTitles.get(key),
  seriesKeyFor: (id: number) => {
    return offlineReviewedKeyByCharacter.get(id);
  },
};

export function makeOfflineData() {
  let previous: number | undefined;
  return {
    catalog: offlineCatalog,
    pickAnswer: async () => {
      const available = offlineCast.filter((c) => c.id !== previous);
      const chosen = available[Math.floor(Math.random() * available.length)]!;
      previous = chosen.id;
      return chosen;
    },
    getCharacter: async (id: number) => {
      const found = offlineCast.find((c) => c.id === id);
      if (!found) throw new Error("Unknown offline cast entry");
      return found;
    },
    searchCharacters: async (term: string) => {
      const query = term.trim().toLowerCase();
      return query
        ? offlineCast
            .filter((c) =>
              [c.nameCn, c.name, ...c.appearances.map((s) => s.nameCn)].some((n) =>
                n.toLowerCase().includes(query)
              )
            )
            .map((c) => ({ id: c.id, label: c.nameCn }))
        : [];
    },
  };
}
