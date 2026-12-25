// ==================== 作品系列：从番组数据推算 ====================
// 番组数据里没有「系列」这一项，用两种线索推出来：
// 1. 标签。「高达」「JOJO」几乎只打在名字里带它的作品上；「魔法少女」「第二季」则什么作品上都有。
// 2. 角色。主要角色大体相同的作品是一个系列，剧场版、外传和译名不同的几季多半靠这一条连上。
// 联动作品两家的标签与角色都有，只归其中一家：并组一律由冷门的一组并进热门的一组，联动作品当不成桥。

export interface CEEFranchiseSubject {
  readonly id: number;
  /** 显示用的名字，优先中文。 */
  readonly label: string;
  /** 全部叫法：原名、中文名、别名。 */
  readonly names: readonly string[];
  readonly tags: Readonly<Record<string, number>>;
  /** 官方分类（「TV」「科幻」），不会是系列名。 */
  readonly metaTags: readonly string[];
  readonly heat: number;
}
export interface CEEFranchiseRole {
  readonly characterId: number;
  readonly subjectId: number;
  readonly main: boolean;
}
export interface CEEFranchises {
  /** 作品、角色各属哪个系列；系列用其中编号最小的作品编号表示，数据更新后不易变。 */
  readonly subjects: ReadonlyMap<number, number>;
  readonly characters: ReadonlyMap<number, number>;
  readonly names: ReadonlyMap<number, string>;
}

/** 标签的票数至少要有这部作品最热标签的一成，才算这部作品的标签。 */
const TAG_FLOOR = 0.1;
/** 系列标签：打了它的作品至少一半名字里有它，按热度算至少占这么多。题材词过不了这一关。 */
const TAG_NAMED = { count: 0.5, heat: 0.86 };
/** 名字里没有系列标签的作品（外传、短篇），票数要更高才认。 */
const TAG_UNNAMED = 0.3;
/** 两组的主要角色有多像才算一个系列。 */
const SAME_CAST = 0.3;
/** 一组的角色大半都在另一组里登场过，也算；人太少时不作数。 */
const CONTAINED = { share: 0.6, people: 4 };
/** 一组的作品大半带着另一组的招牌（标签或名字），又有几个共同的角色：外传归本传，改了译名的归原名。 */
const SPIN_OFF = { branded: 0.5, share: 0.2, people: 2 };
/** 招牌：名字里有它的作品几乎都在这一组，也覆盖了这一组不小的一块。太短的词容易撞名。 */
const BRAND = { inside: 0.8, covers: 0.3, length: 3 };
/** 名字至少要管得住系列里这么多的作品（按热度算），才够格当系列的名字。 */
const NAME_COVERS = 0.35;
const SUPPORT_WEIGHT = 0.25;
/** 参演的作品互不相干、连不成片的角色（旁白、路人、吉祥物），不能用来判断系列。 */
const WANDERER_CIRCLES = 4;
const MAX_ROUNDS = 12;

const HAN = /\p{Script=Han}/u;
const FOREIGN = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const NOT_A_SERIES = /^\d+$|^\d+年|^第.{1,3}[季期部]$|^(?:ova|oad|tv|sp|part|season)\d*$/u;
const isChinese = (text: string): boolean => HAN.test(text) && !FOREIGN.test(text);
const keyOf = (text: string): string =>
  text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");

const pushTo = <K, V>(map: Map<K, V[]>, key: K, value: V): void => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};
const addTo = <K>(map: Map<K, number>, key: K, value: number): void => {
  map.set(key, (map.get(key) ?? 0) + value);
};
/** 得分最高的一项；同分取编号小的，结果与读取次序无关。 */
const topOf = (scores: ReadonlyMap<number, number>): readonly [number, number] | undefined => {
  let best: readonly [number, number] | undefined;
  for (const entry of scores)
    if (!best || entry[1] > best[1] || (entry[1] === best[1] && entry[0] < best[0])) best = entry;
  return best;
};

interface Work {
  readonly id: number;
  readonly label: string;
  readonly text: string;
  /** 标签 → 相对这部作品最热标签的票数比例。 */
  readonly tags: ReadonlyMap<string, number>;
  readonly heat: number;
  readonly cast: { readonly characterId: number; readonly main: boolean }[];
  /** 主角有几个。 */
  mains: number;
}
const heatOf = (works: readonly Work[]): number => works.reduce((sum, { heat }) => sum + heat, 0);
const hottestOf = (works: readonly Work[]): Work =>
  works.reduce((best, work) => (work.heat > best.heat ? work : best));

/** 推算过程的工作台：作品读进来以后逐步归组。 */
class FranchiseBuilder {
  readonly works = new Map<number, Work>();
  readonly spellings = new Map<string, Map<string, number>>();
  private readonly meta = new Set<string>();
  /** 标签翻来覆去就那些，规整过的记下来，不必每部作品都算一遍。 */
  private readonly tagKeys = new Map<string, string>();
  private readonly roles = new Map<number, { work: Work; main: boolean }[]>();
  private readonly wanderers = new Set<number>();
  private readonly tagged = new Map<string, Work[]>();
  /** 系列标签 → 它最初归在哪一组。 */
  private readonly seriesKeys = new Map<string, number>();
  /** 各组的招牌，第一遍并完才定得下来。 */
  private readonly brands = new Map<number, string[]>();
  private readonly groupOf = new Map<number, number>();
  private readonly mergedInto = new Map<number, number>();
  private readonly summaries = new Map<number, GroupSummary>();
  /** 角色 → 他登场过的各组；只登场过一次的连不起两组，不记。 */
  private readonly memberOf = new Map<number, number[]>();
  /** 角色 → 他的出处是哪一组。 */
  private readonly homes = new Map<number, number>();

  addSubject({ id, label, names, tags, metaTags, heat }: CEEFranchiseSubject): void {
    for (const tag of metaTags) this.meta.add(keyOf(tag));
    const votes = Object.entries(tags);
    const top = Math.max(1, ...votes.map(([, count]) => count));
    const kept = new Map<string, number>();
    for (const [tag, count] of votes) {
      if (count / top < TAG_FLOOR) continue;
      const key = this.keyOfTag(tag);
      if (!key) continue;
      kept.set(key, Math.max(kept.get(key) ?? 0, count / top));
      const spelling = this.spellings.get(key) ?? new Map<string, number>();
      addTo(spelling, tag, count);
      this.spellings.set(key, spelling);
    }
    const text = names.map(keyOf).filter(Boolean).join("|");
    this.works.set(id, { id, label, text, tags: kept, heat: heat + 1, cast: [], mains: 0 });
  }
  private keyOfTag(tag: string): string {
    const known = this.tagKeys.get(tag);
    if (known !== undefined) return known;
    const key = keyOf(tag);
    this.tagKeys.set(tag, key);
    return key;
  }
  addRole({ characterId, subjectId, main }: CEEFranchiseRole): void {
    const work = this.works.get(subjectId);
    if (!work) return;
    work.cast.push({ characterId, main });
    work.mains += Number(main);
    pushTo(this.roles, characterId, { work, main });
  }

  root(group: number): number {
    let current = group;
    for (let next = this.mergedInto.get(current); next !== undefined;) {
      current = next;
      next = this.mergedInto.get(current);
    }
    return current;
  }
  private groupOfWork(work: Work): number {
    return this.root(this.groupOf.get(work.id)!);
  }

  // ---------- 标签 ----------

  /** 每部作品按系列标签落进一组；没有系列标签的作品各自成组。 */
  groupByTags(): void {
    for (const work of this.works.values())
      for (const key of work.tags.keys()) pushTo(this.tagged, key, work);
    let groups = this.groupSeriesTags();
    for (const work of this.works.values()) {
      const scores = new Map<number, number>();
      for (const [key, share] of work.tags) {
        const group = this.seriesKeys.get(key);
        if (group !== undefined && this.carries(work, key)) addTo(scores, group, share);
      }
      this.groupOf.set(work.id, topOf(scores)?.[0] ?? groups++);
    }
  }
  /** 哪些标签是系列标签，各管着哪些作品；管得多的在前。 */
  private findSeriesTags(): { key: string; works: Work[]; heat: number }[] {
    const series: { key: string; works: Work[]; heat: number }[] = [];
    for (const [key, all] of this.tagged) {
      if (all.length < 2 || [...key].length < 2 || this.meta.has(key) || NOT_A_SERIES.test(key))
        continue;
      const named = all.filter(({ text }) => text.includes(key));
      if (named.length < 2 || named.length / all.length < TAG_NAMED.count) continue;
      if (heatOf(named) / heatOf(all) < TAG_NAMED.heat) continue;
      const works = all.filter((work) => this.carries(work, key));
      series.push({ key, works, heat: heatOf(works) });
    }
    return series.sort(
      (a, b) => b.works.length - a.works.length || b.heat - a.heat || (a.key < b.key ? -1 : 1)
    );
  }
  /** 大半作品已经在某一组里的标签归进那一组（「JOJO」与「JOJO的奇妙冒险」），否则另起一组；返回共几组。 */
  private groupSeriesTags(): number {
    const seen = new Map<number, Set<number>>();
    let groups = 0;
    for (const { key, works, heat } of this.findSeriesTags()) {
      const shared = new Map<number, number>();
      for (const work of works)
        for (const group of seen.get(work.id) ?? []) addTo(shared, group, work.heat);
      const best = topOf(shared);
      const group = best && best[1] / heat >= 0.5 ? best[0] : groups++;
      this.seriesKeys.set(key, group);
      for (const { id } of works) seen.set(id, (seen.get(id) ?? new Set()).add(group));
    }
    return groups;
  }
  private carries({ text, tags }: Work, key: string): boolean {
    return text.includes(key) || tags.get(key)! >= TAG_UNNAMED;
  }

  // ---------- 角色 ----------

  findWanderers(): void {
    // 角色 → 在哪部作品里见过他。一张表用到底：作品从 `base` 起接着往下编号，小于它的是给别的角色记的。
    const met = new Map<number, number>();
    let base = 0;
    for (const [characterId, roles] of this.roles) {
      if (roles.length < WANDERER_CIRCLES) continue;
      const works = roles.map(({ work }) => work).filter(({ cast }) => cast.length > 1);
      if (works.length < WANDERER_CIRCLES) continue;
      const circles = circlesOf(works, characterId, met, base);
      base += works.length;
      if (circles.size >= WANDERER_CIRCLES && topOf(circles)![1] * 2 < works.length)
        this.wanderers.add(characterId);
    }
  }
  /** 角色主要属于哪一组：越热门的作品、主角越少的作品，越能说明他的出处。 */
  private findHome(characterId: number): void {
    const scores = new Map<number, number>();
    for (const { work, main } of this.roles.get(characterId)!)
      addTo(
        scores,
        this.groupOfWork(work),
        main ? work.heat / work.mains : (SUPPORT_WEIGHT * work.heat) / work.cast.length
      );
    this.homes.set(characterId, topOf(scores)![0]);
  }

  /** 反复并组，直到没有可并的；第一遍只看角色，第二遍加上各组的招牌。 */
  merge(): void {
    for (const [id, works] of this.worksByGroup()) {
      const summary = this.summarize(works);
      this.summaries.set(id, summary);
      for (const characterId of summary.people.keys())
        if (this.roles.get(characterId)!.length > 1) pushTo(this.memberOf, characterId, id);
    }
    for (const characterId of this.roles.keys()) this.findHome(characterId);
    this.mergeUntilStable();
    this.findBrands();
    this.mergeUntilStable();
  }
  private mergeUntilStable(): void {
    let touched: ReadonlySet<number> = new Set(this.summaries.keys());
    for (let round = 0; round < MAX_ROUNDS && touched.size; round += 1)
      touched = this.mergeOnce(touched);
  }
  private findBrands(): void {
    for (const [key, all] of this.tagged) {
      if ([...key].length < BRAND.length || this.meta.has(key) || NOT_A_SERIES.test(key)) continue;
      const named = all.filter(({ text }) => text.includes(key));
      if (!named.length) continue;
      const inside = new Map<number, number>();
      for (const work of named) addTo(inside, this.groupOfWork(work), work.heat);
      const [group, heat] = topOf(inside)!;
      if (
        heat >= BRAND.inside * heatOf(named) &&
        heat >= BRAND.covers * this.summaries.get(group)!.heat
      )
        pushTo(this.brands, group, key);
    }
    for (const [group, { works }] of this.summaries) {
      const key = keyOf(hottestOf(works).label);
      if ([...key].length >= BRAND.length) pushTo(this.brands, group, key);
    }
  }
  /** 给这些组各找去处并掉，返回下一轮要重看的组：长大了的，以及和它们有共同角色的。 */
  private mergeOnce(candidates: ReadonlySet<number>): Set<number> {
    const partners = new Map<number, number>();
    for (const id of candidates) {
      const target = this.partnerOf(id, this.summaries.get(id)!);
      if (target !== undefined) partners.set(id, target);
    }
    for (const [id, target] of partners) this.mergedInto.set(id, target);

    const grown = new Map<number, Work[]>();
    for (const id of partners.keys()) {
      const target = this.root(id);
      const works = grown.get(target) ?? [...this.summaries.get(target)!.works];
      works.push(...this.summaries.get(id)!.works);
      grown.set(target, works);
      this.summaries.delete(id);
    }
    const touched = new Set<number>();
    for (const [id, works] of grown) {
      const summary = this.summarize(works);
      this.summaries.set(id, summary);
      touched.add(id);
      for (const characterId of summary.people.keys()) {
        this.findHome(characterId);
        const members = this.memberOf.get(characterId);
        if (!members) continue;
        const now = [...new Set(members.map((group) => this.root(group)))];
        this.memberOf.set(characterId, now);
        for (const group of now) touched.add(group);
      }
    }
    return touched;
  }
  /** 每个角色在组里占多大分量：在多大比例的热度里登场，主角按 1、配角按折扣算。 */
  private summarize(works: readonly Work[]): GroupSummary {
    const people = new Map<number, number>();
    const mains = new Set<number>();
    const total = heatOf(works.filter(({ cast }) => cast.length)) || 1;
    for (const { heat, cast } of works)
      for (const { characterId, main } of cast) {
        if (this.wanderers.has(characterId)) continue;
        addTo(people, characterId, ((main ? 1 : SUPPORT_WEIGHT) * heat) / total);
        if (main) mains.add(characterId);
      }
    return { works, heat: heatOf(works), people, mains };
  }
  private worksByGroup(): Map<number, Work[]> {
    const groups = new Map<number, Work[]>();
    for (const work of this.works.values()) pushTo(groups, this.groupOfWork(work), work);
    return groups;
  }
  /** 这一组该并进哪一组；只往更热门的并，热度相同按编号，不会互相并。 */
  private partnerOf(id: number, group: GroupSummary): number | undefined {
    const shared = this.hotterNeighbours(id, group);
    if (!shared.size) return undefined;
    const origin = this.originOf(id, group);
    if (origin !== undefined && shared.has(origin)) return origin;

    const alike = new Map<number, number>();
    const contained = new Map<number, number>();
    const spinOff = new Map<number, number>();
    for (const [other, people] of shared) {
      const theirs = this.summaries.get(other)!;
      const likeness = likenessOf(group.people, theirs.people);
      if (likeness >= SAME_CAST) alike.set(other, likeness);
      const share = people / group.people.size;
      if (
        share >= CONTAINED.share &&
        people >= CONTAINED.people &&
        this.isAtHome(theirs, other, id)
      )
        contained.set(other, share);
      const smaller = Math.min(group.people.size, theirs.people.size);
      if (people < SPIN_OFF.people || people / smaller < SPIN_OFF.share) continue;
      const branded = Math.max(this.brandedShare(group, other), this.brandedShare(theirs, id));
      if (branded >= SPIN_OFF.branded) spinOff.set(other, branded);
    }
    return (topOf(alike) ?? topOf(contained) ?? topOf(spinOff))?.[0];
  }
  /** 和这一组有共同角色、又比它热门的各组，以及共同角色有几个。 */
  private hotterNeighbours(id: number, { heat, people }: GroupSummary): Map<number, number> {
    const shared = new Map<number, number>();
    for (const characterId of people.keys())
      for (const other of this.memberOf.get(characterId) ?? []) {
        const theirs = this.summaries.get(other)!.heat;
        if (other !== id && (theirs > heat || (theirs === heat && other < id)))
          addTo(shared, other, 1);
      }
    return shared;
  }
  /** 主要角色过半出自另外同一组时，就是那一组。 */
  private originOf(id: number, { mains, people }: GroupSummary): number | undefined {
    const leads = mains.size ? [...mains] : [...people.keys()];
    const votes = new Map<number, number>();
    for (const characterId of leads) addTo(votes, this.homes.get(characterId)!, 1);
    const [home, count] = topOf(votes)!;
    return home !== id && count * 2 > leads.length ? home : undefined;
  }
  /** 角色过半出自自家或对方。大乱斗一类的联动作品什么角色都有，装得下谁都不说明问题。 */
  private isAtHome({ people }: GroupSummary, ...groups: number[]): boolean {
    let own = 0;
    for (const characterId of people.keys())
      own += Number(groups.includes(this.homes.get(characterId)!));
    return own * 2 >= people.size;
  }
  /** 这组作品按热度算有多大比例带着另一组的招牌。 */
  private brandedShare({ works, heat }: GroupSummary, other: number): number {
    const brands = this.brands.get(other);
    if (!brands) return 0;
    const branded = works.filter(({ tags, text }) =>
      brands.some((brand) => tags.has(brand) || text.includes(brand))
    );
    return heatOf(branded) / heat;
  }

  // ---------- 结果 ----------

  finish(): CEEFranchises {
    const keys = new Map<number, string[]>();
    for (const [key, group] of this.seriesKeys) pushTo(keys, this.root(group), key);
    const idOf = new Map<number, number>();
    const subjects = new Map<number, number>();
    const names = new Map<number, string>();
    for (const [group, list] of this.worksByGroup()) {
      const id = Math.min(...list.map((work) => work.id));
      idOf.set(group, id);
      names.set(id, this.nameOf(list, keys.get(group) ?? []));
      for (const work of list) subjects.set(work.id, id);
    }
    const characters = new Map<number, number>();
    for (const [characterId, group] of this.homes)
      if (!this.wanderers.has(characterId)) characters.set(characterId, idOf.get(group)!);
    return { subjects, characters, names };
  }
  /**
   * 系列叫什么：各作品名字共同的开头最正式，管得住整个系列就用它；
   * 开头各不相同的（「化物语」「伤物语」）才用系列标签。中文的优先，玩家看得懂。
   */
  private nameOf(works: readonly Work[], keys: readonly string[]): string {
    const total = heatOf(works);
    const lead = hottestOf(works).label.replace(/^剧场版\s+/u, "");
    const leadKey = keyOf(lead);
    const shareOf = (key: string): number =>
      heatOf(works.filter(({ text, tags }) => text.includes(key) || tags.has(key))) / total;
    const shares = keys.map((key) => ({ key, share: shareOf(key) }));
    const floor = Math.max(NAME_COVERS, ...shares.map(({ share }) => share * 0.75));
    const tagOf = (accept: (key: string) => boolean): string | undefined => {
      const [best] = shares
        .filter(({ key, share }) => share >= floor && accept(key))
        .sort((a, b) => b.key.length - a.key.length || b.share - a.share);
      return best && [...this.spellings.get(best.key)!].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
    };
    const prefix = prefixOf(lead, works, total);
    const prefixKey = keyOf(prefix);
    // 「Love Live!」也有写成「LoveLive!」的，按空格切会只剩「Love」；标签更长时以标签为准。
    const isCutShort = shares.some(
      ({ key, share }) =>
        share >= floor &&
        key.length > prefixKey.length &&
        key.startsWith(prefixKey) &&
        leadKey.startsWith(key)
    );
    const common = !isCutShort && shareOf(prefixKey) >= floor ? prefix : undefined;
    return (
      (isChinese(prefix) ? common : undefined) ??
      tagOf((key) => leadKey.includes(key) && isChinese(key)) ??
      tagOf(isChinese) ??
      common ??
      tagOf((key) => leadKey.includes(key)) ??
      prefix
    );
  }
}
interface GroupSummary {
  readonly works: readonly Work[];
  readonly heat: number;
  readonly people: ReadonlyMap<number, number>;
  readonly mains: ReadonlySet<number>;
}

/**
 * 这个角色参演的作品分成几片：除了他还有别的共同角色的两部连成一片。返回每片的作品数。
 * `met` 记着在哪部作品里见过谁，各角色共用一张表，本次的作品从 `base` 起编号。
 */
function circlesOf(
  works: readonly Work[],
  characterId: number,
  met: Map<number, number>,
  base: number
): Map<number, number> {
  const up = works.map((_, index) => index);
  const top = (index: number): number => (up[index] === index ? index : top(up[index]!));
  works.forEach(({ cast }, index) => {
    for (const { characterId: other } of cast) {
      if (other === characterId) continue;
      const seen = met.get(other) ?? -1;
      if (seen < base) met.set(other, base + index);
      else up[top(index)] = top(seen - base);
    }
  });
  const circles = new Map<number, number>();
  works.forEach((_, index) => addTo(circles, top(index), 1));
  return circles;
}
/** 两组的主要角色有多像：分量按角色取小的加起来，除以取大的加起来。 */
function likenessOf(
  mine: ReadonlyMap<number, number>,
  theirs: ReadonlyMap<number, number>
): number {
  let both = 0;
  let either = 0;
  for (const [characterId, weight] of mine) {
    const there = theirs.get(characterId) ?? 0;
    both += Math.min(weight, there);
    either += Math.max(weight, there);
  }
  for (const [characterId, weight] of theirs) if (!mine.has(characterId)) either += weight;
  return both / either;
}

/** 「无职转生～到了异世界就拿出真本事～ 第2部分」→「无职转生」：砍到各作品仍大多以它开头的最短一段。 */
function prefixOf(lead: string, works: readonly Work[], total: number): string {
  const cuts = [...lead.matchAll(/[\s～〜\-–—:：「『【（(]/gu)].map(({ index }) => index);
  const shareOf = (head: string): number =>
    heatOf(works.filter(({ label }) => label.includes(head))) / total;
  let best = lead;
  let share = shareOf(lead);
  for (const cut of cuts.reverse()) {
    const head = lead.slice(0, cut).trim();
    if ([...head].length < 3) continue;
    // 「～副标题～」「-副标题-」一律砍掉；冒号与空格后面往往也是名字的一部分，砍了能多管住几部作品才砍。
    const isSubtitle = /[～〜]/u.test(lead[cut]!) || (lead[cut] === "-" && lead.endsWith("-"));
    const wider = shareOf(head);
    if (!isSubtitle && (works.length === 1 || wider <= share * 1.1)) continue;
    best = head;
    share = wider;
  }
  return best;
}

/**
 * 推算作品系列。输入量是整个番组库，跑一次要几秒，放在单独的线程里做。
 * `roles` 里一个角色要么全是主角与配角，要么（只客串过的）全是客串，由调用方先筛好。
 */
export function deriveCEEFranchises(
  subjects: Iterable<CEEFranchiseSubject>,
  roles: Iterable<CEEFranchiseRole>
): CEEFranchises {
  const builder = new FranchiseBuilder();
  for (const subject of subjects) builder.addSubject(subject);
  for (const role of roles) builder.addRole(role);
  builder.groupByTags();
  builder.findWanderers();
  builder.merge();
  return builder.finish();
}
