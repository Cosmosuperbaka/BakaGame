import type PQueue from "p-queue";
import type { CEECharacterView, CEEComparisonAppearance, CEESettings } from "../shared/CEE";
import type { CEEDataProvider, CEERawCharacter } from "../infrastructure/CEEData";
import type { CEEOriginalCharacter } from "../infrastructure/CEEOriginalProtocol";
import { selectCEEExtraTags } from "../infrastructure/CEECharacterDerivation";
import extraSubjectIds from "../shared/CEEExtraSubjects.json";
import { AppError } from "../domain/Errors";

type Supplement = Pick<CEERawCharacter, "characterTags" | "extraTagsBySubject"> & {
  appearances: CEEComparisonAppearance[];
};

/** 同房同局共享角色资料，玩家各自的反馈和标签遮蔽仍由会话生成。 */
export class CEEOriginalRoundData {
  private readonly characters = new Map<number, Promise<CEECharacterView>>();
  private readonly supplements = new Map<number, Promise<Supplement | null>>();
  private readonly guessPopularity = new Map<number, number>();
  private readonly guessTimes = new Map<string, number>();
  private completedAnswer?: CEECharacterView;
  constructor(
    private readonly data: CEEDataProvider,
    private readonly supplementQueue: PQueue,
    private readonly answer: CEEOriginalCharacter,
    private readonly useCommonCharacterTags: boolean
  ) {}

  /** 两端取人气的时间可能不同，同一角色沿用上游历史首次送达的值。 */
  freezeGuess(source: CEEOriginalCharacter): CEEOriginalCharacter {
    const { view } = source;
    const popularity = this.guessPopularity.get(view.id) ?? view.popularity;
    this.guessPopularity.set(view.id, popularity);
    return { ...source, view: { ...view, popularity } };
  }

  /**
   * 某人第几次猜测是什么时候的：上游的历史按人分组、不带时间，只有第一次送到时知道先后。
   * 同房共用一份，后来的人也看得到真实先后；按昵称记，重连换了玩家号仍认得。
   */
  guessedAt(playerName: string, index: number, now: number): number {
    const key = `${index}:${playerName}`;
    const seen = this.guessTimes.get(key) ?? now;
    this.guessTimes.set(key, seen);
    return seen;
  }

  getCharacter(id: number, settings: CEESettings): Promise<CEECharacterView> {
    let pending = this.characters.get(id);
    if (!pending) {
      pending = this.data
        .getCharacter(id, settings)
        .then((character) => structuredClone(character))
        .catch((error) => {
          this.characters.delete(id);
          throw error;
        });
      this.characters.set(id, pending);
    }
    return pending;
  }

  private readSupplement(id: number): Promise<Supplement | null> {
    let pending = this.supplements.get(id);
    if (!pending) {
      pending = this.supplementQueue
        .add(() => this.data.getRawCharacter(id), { priority: id === this.answer.view.id ? 1 : 0 })
        .then(({ characterTags, appearances, extraTagsBySubject }) => ({
          characterTags: [...characterTags],
          appearances: appearances.map(({ id, name, nameCn }) => ({ id, name, nameCn })),
          extraTagsBySubject: structuredClone(extraTagsBySubject),
        }))
        .catch((error) => {
          if (error instanceof AppError && error.code === "CEE_CHARACTER_NOT_FOUND") return null;
          this.supplements.delete(id);
          throw error;
        });
      this.supplements.set(id, pending);
    }
    return pending;
  }

  get answerView(): CEECharacterView {
    return this.completedAnswer ?? this.answer.view;
  }

  get awaitingAnswerTags(): boolean {
    return this.useCommonCharacterTags && this.answer.missingCharacterTags && !this.completedAnswer;
  }

  async supplementAnswer(): Promise<CEECharacterView> {
    if (!this.completedAnswer) this.completedAnswer = await this.supplement(this.answer);
    return this.completedAnswer;
  }

  async supplement({
    view: character,
    missingCharacterTags,
  }: CEEOriginalCharacter): Promise<CEECharacterView> {
    const needsTags = this.useCommonCharacterTags && missingCharacterTags;
    const hasExtras = character.comparisonAppearances.some((item) =>
      extraSubjectIds.includes(item.id)
    );
    const raw = needsTags || hasExtras ? await this.readSupplement(character.id) : null;
    const characterTags = needsTags && raw ? raw.characterTags : character.characterTags;
    if (!hasExtras) return { ...character, characterTags, extraTags: [] };
    const comparisonAppearances = character.comparisonAppearances.map((item) => {
      const local = raw?.appearances.find((appearance) => appearance.id === item.id);
      const name = item.name || local?.name || (item.id > 0 ? `作品 ${item.id}` : "");
      return { id: item.id, name, nameCn: item.nameCn || local?.nameCn || name };
    });
    return {
      ...character,
      characterTags,
      comparisonAppearances,
      extraTags: selectCEEExtraTags(comparisonAppearances, raw?.extraTagsBySubject ?? {}),
    };
  }
}
