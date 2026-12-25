// ==================== 赛事：分清检索结果里的同名角色 ====================
// 名字一模一样的几行看不出谁是谁，选错就白扣一次机会。只给这几行补上代表作品：
// 平白多写作品等于多给线索，所以名字分得清的一律不带。
import type { CEECharacterMatch, CEECharacterSummary } from "../../shared/CEE";
import type { CEEDataProvider } from "../../infrastructure/CEEData";

/** 界面上看到的就是这两个名字；中文名与原名相同时只显示一个。 */
const shownAs = ({ name, nameCn }: CEECharacterSummary): string =>
  JSON.stringify([name, nameCn === name ? "" : nameCn]);

/** 代表作品取最多人看过的一部。不看这一场的出题范围，免得从写没写作品反推出来。 */
async function workOf(data: CEEDataProvider, id: number): Promise<string | undefined> {
  const { appearances } = await data.getRawCharacter(id);
  const [work] = [...appearances].sort((left, right) => right.heat - left.heat);
  return work && (work.nameCn || work.name);
}

export function tellCEENamesakesApart(
  data: CEEDataProvider,
  characters: readonly CEECharacterSummary[]
): Promise<CEECharacterMatch[]> {
  const count = new Map<string, number>();
  for (const character of characters) {
    const shown = shownAs(character);
    count.set(shown, (count.get(shown) ?? 0) + 1);
  }
  return Promise.all(
    characters.map(async (character) => {
      if (count.get(shownAs(character)) === 1) return character;
      const work = await workOf(data, character.id);
      return work === undefined ? character : { ...character, work };
    })
  );
}
