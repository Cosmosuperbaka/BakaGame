// 导出界面故事时用的真实角色：编号的百位是作品系列，个位是系列里的第几个。
import type { CEECharacterView } from "../../src/shared/CEE";

type Role = [
  nameCn: string,
  name: string,
  gender: "male" | "female",
  popularity: number,
  tags: string,
  voice: string,
];
interface Series {
  nameCn: string;
  /** 各部作品：译名、原名、年份、评分、评分人数。 */
  works: Array<[nameCn: string, name: string, year: number, rating: number, votes: number]>;
  tags: string;
  cast: Role[];
}

const SERIES: Series[] = [
  {
    nameCn: "孤独摇滚！",
    works: [["孤独摇滚！", "ぼっち・ざ・ろっく！", 2022, 8.9, 31250]],
    tags: "音乐 乐队 漫画改 搞笑",
    cast: [
      ["后藤一里", "後藤ひとり", "female", 15800, "粉发 社恐 吉他手 高中生", "青山吉能"],
      ["伊地知虹夏", "伊地知虹夏", "female", 6800, "金发 侧马尾 鼓手 高中生", "铃代纱弓"],
      ["山田凉", "山田リョウ", "female", 9800, "蓝发 三无 贝斯手 高中生", "水野朔"],
      ["喜多郁代", "喜多郁代", "female", 7100, "红发 现充 吉他手 高中生", "长谷川育美"],
    ],
  },
  {
    nameCn: "轻音少女",
    works: [
      ["轻音少女", "けいおん！", 2009, 7.9, 18500],
      ["轻音少女 第二季", "けいおん！！", 2010, 8.3, 16200],
      ["轻音少女 剧场版", "映画けいおん！", 2011, 8.2, 9800],
    ],
    tags: "音乐 京阿尼 日常 治愈",
    cast: [
      ["平泽唯", "平沢唯", "female", 7900, "棕发 天然呆 吉他手 高中生", "丰崎爱生"],
      ["秋山澪", "秋山澪", "female", 11200, "黑长直 害羞 贝斯手 高中生", "日笠阳子"],
      ["田井中律", "田井中律", "female", 4300, "棕发 元气 鼓手 高中生", "佐藤聪美"],
      ["中野梓", "中野梓", "female", 8600, "双马尾 后辈 吉他手 高中生", "竹达彩奈"],
    ],
  },
  {
    nameCn: "命运石之门",
    works: [
      ["命运石之门", "STEINS;GATE", 2011, 8.9, 27300],
      ["命运石之门 0", "STEINS;GATE 0", 2018, 8.0, 9600],
    ],
    tags: "科幻 穿越 悬疑 游戏改",
    cast: [
      ["牧濑红莉栖", "牧瀬紅莉栖", "female", 17600, "红发 傲娇 科学家 天才", "今井麻美"],
      ["冈部伦太郎", "岡部倫太郎", "male", 12100, "黑发 中二病 大学生 白大褂", "宫野真守"],
      ["椎名真由理", "椎名まゆり", "female", 5200, "黑发 天然呆 青梅竹马", "花泽香菜"],
      ["桥田至", "橋田至", "male", 2900, "宅男 黑客 大学生", "关智一"],
    ],
  },
  {
    nameCn: "魔法少女小圆",
    works: [
      ["魔法少女小圆", "魔法少女まどか☆マギカ", 2011, 8.7, 24800],
      ["剧场版 魔法少女小圆 叛逆的物语", "劇場版 叛逆の物語", 2013, 8.5, 11900],
    ],
    tags: "魔法少女 原创 致郁 奇幻",
    cast: [
      ["鹿目圆", "鹿目まどか", "female", 9100, "粉发 双马尾 善良 初中生", "悠木碧"],
      ["晓美焰", "暁美ほむら", "female", 14700, "黑长直 时间能力 初中生", "斋藤千和"],
      ["美树沙耶香", "美樹さやか", "female", 4800, "蓝发 短发 剑士 初中生", "喜多村英梨"],
      ["巴麻美", "巴マミ", "female", 6300, "金发 学姐 初中生", "水桥香织"],
    ],
  },
  {
    nameCn: "凉宫春日的忧郁",
    works: [
      ["凉宫春日的忧郁", "涼宮ハルヒの憂鬱", 2006, 8.2, 20100],
      ["凉宫春日的消失", "涼宮ハルヒの消失", 2010, 8.8, 17400],
    ],
    tags: "校园 京阿尼 轻小说改 奇幻",
    cast: [
      ["凉宫春日", "涼宮ハルヒ", "female", 13900, "棕发 发带 团长 高中生", "平野绫"],
      ["长门有希", "長門有希", "female", 16400, "短发 三无 外星人 高中生", "茅原实里"],
      ["朝比奈实玖瑠", "朝比奈みくる", "female", 4500, "棕发 学姐 高中生", "后藤邑子"],
      ["古泉一树", "古泉一樹", "male", 2700, "棕发 超能力 高中生", "小野大辅"],
    ],
  },
  {
    nameCn: "进击的巨人",
    works: [
      ["进击的巨人", "進撃の巨人", 2013, 8.2, 25600],
      ["进击的巨人 第三季", "進撃の巨人 Season 3", 2018, 8.4, 15100],
      ["进击的巨人 最终季", "進撃の巨人 The Final Season", 2020, 8.3, 13800],
    ],
    tags: "战斗 漫画改 热血 末世",
    cast: [
      ["艾伦·耶格尔", "エレン・イェーガー", "male", 8800, "黑发 热血 军人", "梶裕贵"],
      ["三笠·阿克曼", "ミカサ・アッカーマン", "female", 10500, "黑发 围巾 军人", "石川由依"],
      ["阿尔敏·阿诺德", "アルミン・アルレルト", "male", 4100, "金发 智将 军人", "井上麻里奈"],
      ["利威尔", "リヴァイ", "male", 13200, "黑发 最强 军人 洁癖", "神谷浩史"],
    ],
  },
  {
    nameCn: "咒术回战",
    works: [
      ["咒术回战", "呪術廻戦", 2020, 7.6, 21300],
      ["咒术回战 第二季", "呪術廻戦 懐玉・玉折／渋谷事変", 2023, 8.1, 14600],
    ],
    tags: "战斗 漫画改 奇幻 热血",
    cast: [
      ["五条悟", "五条悟", "male", 18400, "白发 眼罩 最强 教师", "中村悠一"],
      ["虎杖悠仁", "虎杖悠仁", "male", 5600, "粉发 热血 高中生", "榎木淳弥"],
      ["伏黑惠", "伏黒恵", "male", 6100, "黑发 式神 高中生", "内田雄马"],
      ["钉崎野蔷薇", "釘崎野薔薇", "female", 5900, "棕发 毒舌 高中生", "濑户麻沙美"],
    ],
  },
  {
    nameCn: "鬼灭之刃",
    works: [
      ["鬼灭之刃", "鬼滅の刃", 2019, 7.2, 23900],
      ["鬼灭之刃 无限列车篇", "鬼滅の刃 無限列車編", 2020, 7.7, 12700],
    ],
    tags: "战斗 漫画改 飞碟社 热血",
    cast: [
      ["灶门炭治郎", "竈門炭治郎", "male", 5400, "红发 长男 剑士 善良", "花江夏树"],
      ["灶门祢豆子", "竈門禰豆子", "female", 9300, "黑发 妹妹 鬼", "鬼头明里"],
      ["我妻善逸", "我妻善逸", "male", 6500, "金发 胆小 剑士", "下野纮"],
      ["嘴平伊之助", "嘴平伊之助", "male", 5100, "头套 野性 剑士", "松冈祯丞"],
    ],
  },
  {
    nameCn: "摇曳露营△",
    works: [
      ["摇曳露营△", "ゆるキャン△", 2018, 8.1, 16900],
      ["摇曳露营△ 第二季", "ゆるキャン△ SEASON2", 2021, 8.3, 9400],
    ],
    tags: "日常 治愈 漫画改 露营",
    cast: [
      ["志摩凛", "志摩リン", "female", 8700, "蓝发 丸子头 独行 高中生", "东山奈央"],
      ["各务原抚子", "各務原なでしこ", "female", 6900, "粉发 元气 吃货 高中生", "花守由美里"],
      ["大垣千明", "大垣千明", "female", 2300, "棕发 眼镜 高中生", "原纱友里"],
      ["犬山葵", "犬山あおい", "female", 3100, "棕发 关西腔 高中生", "丰崎爱生"],
    ],
  },
  {
    nameCn: "葬送的芙莉莲",
    works: [["葬送的芙莉莲", "葬送のフリーレン", 2023, 8.6, 22700]],
    tags: "奇幻 冒险 漫画改 治愈",
    cast: [
      ["芙莉莲", "フリーレン", "female", 14100, "白发 双马尾 精灵 魔法使", "种崎敦美"],
      ["菲伦", "フェルン", "female", 7700, "紫发 长发 魔法使 徒弟", "市之濑加那"],
      ["修塔尔克", "シュタルク", "male", 3600, "红发 战士 胆小", "小林千晃"],
      ["欣梅尔", "ヒンメル", "male", 8200, "蓝发 勇者 自恋", "冈本信彦"],
    ],
  },
  {
    nameCn: "间谍过家家",
    works: [["间谍过家家", "SPY×FAMILY", 2022, 7.8, 19800]],
    tags: "搞笑 漫画改 家庭 间谍",
    cast: [
      ["阿尼亚·福杰", "アーニャ・フォージャー", "female", 13400, "粉发 读心 小学生", "种崎敦美"],
      ["约尔·福杰", "ヨル・フォージャー", "female", 9900, "黑发 杀手 人妻", "早见沙织"],
      ["劳埃德·福杰", "ロイド・フォージャー", "male", 6000, "金发 间谍 奶爸", "江口拓也"],
    ],
  },
  {
    nameCn: "冰菓",
    works: [["冰菓", "氷菓", 2012, 8.1, 17800]],
    tags: "推理 京阿尼 校园 小说改",
    cast: [
      ["千反田爱瑠", "千反田える", "female", 10900, "黑长直 大小姐 高中生 好奇", "佐藤聪美"],
      ["折木奉太郎", "折木奉太郎", "male", 7300, "黑发 节能主义 侦探 高中生", "中村悠一"],
      ["福部里志", "福部里志", "male", 2600, "棕发 数据库 高中生", "阪口大助"],
      ["伊原摩耶花", "伊原摩耶花", "female", 3300, "棕发 短发 毒舌 高中生", "茅野爱衣"],
    ],
  },
];

const cast = new Map<number, CEECharacterView>(
  SERIES.flatMap(({ works, tags, cast: roles }, series) => {
    const appearances = works.map(([nameCn, name, year, rating, ratingCount], index) => ({
      id: (series + 1) * 1_000 + index + 1,
      name,
      nameCn,
      year,
      rating,
      ratingCount,
    }));
    const years = appearances.map(({ year }) => year);
    return roles.map(([nameCn, name, gender, popularity, traits, voice], index) => {
      const id = (series + 1) * 100 + index + 1;
      const character: CEECharacterView = {
        id,
        name,
        nameCn,
        gender,
        popularity,
        summary: "",
        appearances,
        highestRating: Math.max(...appearances.map(({ rating }) => rating)),
        earliestAppearance: Math.min(...years),
        latestAppearance: Math.max(...years),
        subjectTags: tags.split(" "),
        characterTags: traits.split(" "),
        voiceActors: [voice],
        metaTags: ["TV"],
        comparisonAppearances: appearances.map((work) => ({
          id: work.id,
          name: work.name,
          nameCn: work.nameCn,
        })),
        extraTags: [],
      };
      return [id, character] as const;
    });
  })
);

export const CEE_CAST_IDS: readonly number[] = [...cast.keys()];
export const ceeCastOf = (id: number): CEECharacterView => {
  const character = cast.get(id);
  if (!character) throw new Error(`角色表里没有 ${id}`);
  return character;
};
export const ceeCastFranchiseOf = (id: number) => {
  const series = SERIES[Math.floor(id / 100) - 1];
  return series ? { id: `f${Math.floor(id / 100)}`, name: series.nameCn } : null;
};
