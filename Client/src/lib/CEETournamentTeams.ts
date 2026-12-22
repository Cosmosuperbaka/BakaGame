export type NamedMatchTeam = { id: string; label: string };

export function defaultTeamLabel(index: number) {
  return `第 ${index + 1} 队`;
}

export function normalizedTeamNames(values: readonly string[]) {
  const names = values.map((v) => v.trim().normalize("NFC"));
  if (names.some((name) => !name || [...name].length > 32 || /[\p{Cc}\p{Cf}]/u.test(name)))
    return null;
  if (new Set(names.map((name) => name.normalize("NFKC").toLowerCase())).size !== names.length)
    return null;
  return names;
}

export function readNamedTeams(ids: string[], value: unknown): NamedMatchTeam[] | null {
  if (value === undefined) return ids.map((id, index) => ({ id, label: defaultTeamLabel(index) }));
  if (!Array.isArray(value) || value.length !== ids.length) return null;
  const list: NamedMatchTeam[] = [];
  for (const [index, entry] of value.entries()) {
    if (!entry || entry.id !== ids[index] || typeof entry.label !== "string") return null;
    list.push({ id: ids[index], label: entry.label });
  }
  return normalizedTeamNames(list.map(({ label }) => label)) ? list : null;
}
