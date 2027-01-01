import type {
  CEECharacterView,
  CEEComparisonAppearance,
  CEEExtraTagSection,
  CEESettings,
} from "../shared/CEE";
import type { CEERawAppearance, CEERawCharacter } from "./CEEData";
import extraSubjectIds from "../shared/CEEExtraSubjects.json";

const SOURCE_NAMES = new Map([
  ["GAL改", "游戏改"],
  ["轻小说改", "小说改"],
  ["轻改", "小说改"],
  ["原创动画", "原创"],
  ["网文改", "小说改"],
  ["漫改", "漫画改"],
  ["漫画改编", "漫画改"],
  ["游戏改编", "游戏改"],
  ["小说改编", "小说改"],
]);
const SOURCES = new Set(["原创", "游戏改", "小说改", "漫画改"]);
const EXPANDED_CHARACTERS = new Set([56822, 56823, 17529, 10956]);
const EXTRA_SUBJECTS = new Set(extraSubjectIds);
const weighted = (values: Map<string, number>) => [...values].sort((a, b) => b[1] - a[1]);
const add = (values: Map<string, number>, key: string, value: number) =>
  values.set(key, (values.get(key) ?? 0) + value);

export function selectCEEExtraTags(
  appearances: CEEComparisonAppearance[],
  bySubject: Record<number, CEEExtraTagSection[]>
): CEEExtraTagSection[] {
  const subject = appearances.find((item) => EXTRA_SUBJECTS.has(item.id));
  return (subject ? (bySubject[subject.id] ?? []) : []).map((section) => ({
    section: section.section,
    tags: [...section.tags],
  }));
}

/** 抽题和登场共用首项作品分类，后两项来源、题材不改变作品类型。 */
export function resolveCEESubjectTypes(tags: string[]): number[] {
  const category = tags[0];
  if (category === "游戏" || category === "Galgame") return [4];
  if (category === "书籍") return [1];
  if (category === "三次元") return [6];
  if (category === "全部") return [1, 2, 4, 6];
  return [2];
}

function commonSubjectTags(selected: CEERawAppearance[], limit: number): string[] {
  // 标签池固定走原版「常见标签」口径：作品标签按票数累积，来源标签归并后并入同一池。
  const sources = new Map<string, number>();
  const rawTags = new Map<string, number>();
  for (const appearance of selected) {
    const factor = appearance.relationType === 1 ? 3 : 1;
    const order = appearance.tagOrder?.length
      ? new Set([...appearance.tagOrder, ...Object.keys(appearance.rawTags)])
      : Object.keys(appearance.rawTags);
    for (const tag of order) {
      if (!Object.hasOwn(appearance.rawTags, tag)) continue;
      const votes = appearance.rawTags[tag]!;
      if (SOURCES.has(tag)) add(sources, tag, votes * factor);
      else if (SOURCE_NAMES.has(tag)) add(sources, SOURCE_NAMES.get(tag)!, votes * factor);
      else add(rawTags, tag, votes * factor);
    }
  }
  const topSource = weighted(sources)[0];
  if (topSource) add(rawTags, topSource[0], topSource[1]);
  const entries = weighted(rawTags).filter(([tag]) => !tag.includes("20"));
  const threshold = (entries[0]?.[1] ?? 0) * 0.1;
  const cutoff = entries.findIndex(([, weight]) => weight < threshold);
  // 保留原版的截断语义：无低于阈值项时，仅保留设置要求的数量。
  return entries.slice(0, Math.max(cutoff, limit)).map(([tag]) => tag);
}

export function deriveCEECharacter(
  raw: CEERawCharacter,
  settings: CEESettings,
  now: number
): CEECharacterView {
  const types = resolveCEESubjectTypes(settings.metaTags);
  const principal = raw.appearances.filter(
    (item) => item.relationType === 1 || item.relationType === 2
  );
  const preferred = principal.filter((item) => types.includes(item.type));
  const hasPreferred =
    preferred.length > 0 || raw.principalTypes?.some((type) => types.includes(type));
  const selected = (hasPreferred ? preferred : principal).filter((item) => {
    if (item.locked || item.nsfw) return false;
    const year = Number(item.date.slice(0, 4));
    const date = Date.parse(item.date);
    return Number.isInteger(year) && year > 0 && Number.isFinite(date) && date <= now;
  });
  const hasPrincipal = principal.length > 0 || Boolean(raw.principalTypes?.length);
  const voiceActors = !hasPrincipal
    ? []
    : EXPANDED_CHARACTERS.has(raw.id)
      ? ["展开"]
      : [...new Set(raw.voiceActors)];
  const appearances = selected
    .map((item) => ({
      id: item.id,
      name: item.name,
      nameCn: item.nameCn,
      year: Number(item.date.slice(0, 4)),
      rating: item.rating,
      ratingCount: item.ratingCount,
    }))
    .sort((a, b) => b.ratingCount - a.ratingCount);
  const comparisonAppearances = appearances.map(({ id, name, nameCn }) => ({ id, name, nameCn }));
  const comparisonIds = new Set(comparisonAppearances.map((item) => item.id));
  for (const item of principal) {
    if (item.locked || item.nsfw) continue;
    if (!EXTRA_SUBJECTS.has(item.id) || comparisonIds.has(item.id)) continue;
    comparisonAppearances.push({ id: item.id, name: item.name, nameCn: item.nameCn });
    comparisonIds.add(item.id);
  }
  return {
    id: raw.id,
    name: raw.name,
    nameCn: raw.nameCn,
    imageUrl: raw.imageUrl,
    gender: raw.gender,
    popularity: raw.popularity,
    summary: raw.summary,
    appearances,
    highestRating: appearances.length ? Math.max(...appearances.map((item) => item.rating)) : -1,
    earliestAppearance: appearances.length ? Math.min(...appearances.map((item) => item.year)) : -1,
    latestAppearance: appearances.length ? Math.max(...appearances.map((item) => item.year)) : -1,
    subjectTags: commonSubjectTags(selected, settings.subjectTagNum),
    characterTags: [...raw.characterTags],
    voiceActors,
    metaTags: [...voiceActors],
    comparisonAppearances,
    extraTags: selectCEEExtraTags(comparisonAppearances, raw.extraTagsBySubject),
  };
}
