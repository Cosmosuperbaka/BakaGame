export type FontFamilyId = "wenkai" | "wenkai-mono" | "noto-serif" | "noto-sans";
export type FontCoverage = "cjk" | "data";
export type FontChunkKind =
  "latin" | "base" | "common" | "frequent" | "gb2312" | "jis" | "big5" | "rest";
/** 静态字体写单个字重，可变字体写它覆盖的区间。 */
export type FontWeight = number | readonly [min: number, max: number];

export interface FontMetricOverrides {
  ascent: string;
  descent: string;
  lineGap: string;
}

export interface ChunkSizes {
  base: number;
  common: number;
  frequent: number;
  gb2312: number;
  jis: number;
  big5: number;
  rest: number;
}

export interface FontWeightSource {
  weight: FontWeight;
  covers?: FontWeight;
  file: string;
  bytes: number;
  sha256: string;
}

export interface FontFamilyDefinition {
  id: FontFamilyId;
  family: string;
  coverage: FontCoverage;
  latin?: boolean;
  yields?: string;
  metrics?: FontMetricOverrides;
  release: FontRelease;
  weights: readonly FontWeightSource[];
}

export interface FontChunk {
  index: number;
  kind: FontChunkKind;
  cps: number[];
}

export interface ChunkPlanOptions {
  latinCodepoints?: readonly number[];
  baseCodepoints: readonly number[];
  extendedCodepoints?: readonly number[];
  frequencyOrder?: readonly number[];
  gb2312Order?: readonly number[];
  jisOrder?: readonly number[];
  big5Order?: readonly number[];
  chunkSizes?: Partial<ChunkSizes>;
  commonCodepointCount?: number;
}

export interface FontRelease {
  source: string;
  version: string;
  baseUrls: readonly string[];
  license: string;
}

export const FONT_LICENSES: readonly string[];
export const GENERATED_FAMILY_DIR: string;
export const GENERATED_CSS_NAME: string;
export const GENERATED_MANIFEST_NAME: string;
export const GENERATED_ASSET_URL_PREFIX: string;
export const FAMILIES: readonly FontFamilyDefinition[];
export const CHUNK_SIZES: ChunkSizes;
export const COMMON_CHAR_COUNT: number;
export const RARE_WEIGHT: number;
export const CJK_BASE_RANGES: readonly (readonly [number, number])[];
export const MONO_BASE_RANGES: readonly (readonly [number, number])[];

export function gb2312Codepoints(): number[];
export function jisCodepoints(): number[];
export function big5Codepoints(): number[];
export function isChineseFontCodepoint(codepoint: number): boolean;
export function splitCoverage(
  codepoints: Iterable<number>,
  options?: { latin?: boolean; yields?: string }
): { chinese: number[]; latin: number[] };
export function isCjkCodepoint(codepoint: number): boolean;
export function codepointsFromRanges(ranges: readonly (readonly [number, number])[]): number[];
export function formatUnicodeRange(codepoints: readonly number[]): string;
export function chunkCodepoints(codepoints: readonly number[], size: number): number[][];
export function buildChunkPlan(options: ChunkPlanOptions): FontChunk[];
export function chunkVariationAxes(
  weight: FontWeight,
  kind: FontChunkKind
): { wght: number | { min: number; max: number; default: number } } | undefined;
export function fontFileName(familyId: FontFamilyId, weight: FontWeight, index: number): string;
export function fontFaceRule(input: {
  family: string;
  weight: FontWeight;
  fileName: string;
  codepoints: readonly number[];
  metrics?: FontMetricOverrides;
  urlPrefix?: string;
}): string;
export function buildFontCss(chunks: Record<FontFamilyId, readonly FontChunk[]>): string;
export function sha256(buffer: Buffer): string;
export function hashCodepoints(codepoints: readonly number[]): string;
export function hashText(text: string): string;
