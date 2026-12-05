export const parseFlags = (argv: readonly string[]): Record<string, string> => {
  const out: Record<string, string> = {};
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]!;
    if (!token.startsWith("--")) continue;
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) out[token.slice(2)] = "true";
    else {
      out[token.slice(2)] = next;
      index += 1;
    }
  }
  return out;
};

export const numberValue = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) return fallback;
  const value = Number(raw);
  return Number.isFinite(value) ? value : fallback;
};
