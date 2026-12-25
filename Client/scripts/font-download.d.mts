export function downloadFont(
  release: { baseUrls: readonly string[] },
  file: string,
  expected: { bytes: number; sha256: string },
  target: string
): Promise<Buffer>;
