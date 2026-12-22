/** Ordered names refer to permanent team-N identifiers. No identifier is derived from display text. */
export function validCEEPrivateTeamNames(input: unknown, count: number): input is string[] {
  if (!Array.isArray(input) || input.length !== count || count > 12) return false;
  const seen = new Set<string>();
  return input.every((name) => {
    if (
      typeof name !== "string" ||
      name.trim() !== name ||
      !name ||
      [...name].length > 32 ||
      /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name)
    )
      return false;
    const key = name.normalize("NFKC").toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
