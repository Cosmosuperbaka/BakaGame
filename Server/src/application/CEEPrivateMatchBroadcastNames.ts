/** Construct once from the complete, pinned, authoritative pool of guessable characters
 * (including both display aliases). Never derive it from the answer, round history or a
 * truncated search. Without such a pool, capture must render neutral wrong-guess names.
 * This is only a public display policy, not a game/score rule. */
export function createCEEPublicGuessNameIndex(
  characters: readonly { id: number; name: string; nameCn?: string | null }[]
): CEEPublicGuessNameIndex {
  const aliases = new Map<string, number | null>();
  for (const character of characters) {
    if (!Number.isSafeInteger(character.id) || character.id < 1 || !character.name.trim()) {
      throw new TypeError("Invalid character in broadcast name catalog");
    }
    for (const alias of [character.name, character.nameCn]) {
      if (!alias?.trim()) continue;
      const key = folded(alias);
      const existing = aliases.get(key);
      aliases.set(key, existing === undefined || existing === character.id ? character.id : null);
    }
  }
  return Object.freeze({
    permits: (id: number, label: string) => aliases.get(folded(label)) === id,
  });
}

export interface CEEPublicGuessNameIndex {
  readonly permits: (submittedId: number, submittedAlias: string) => boolean;
}

const folded = (label: string) =>
  label.normalize("NFKC").trim().replace(/\s+/gu, " ").toLowerCase();
