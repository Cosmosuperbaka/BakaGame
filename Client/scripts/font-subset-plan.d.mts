export type FontFamilyId = "wenkai" | "wenkai-mono" | "neo-zhisong" | "neo-xihei";
export type FontCoverage = "cjk" | "data";
export type FontChunkKind = "base" | "common" | "frequent" | "gb2312" | "rest";

export interface ChunkSizes {
  base: number;
  common: number;
  frequent: number;
  gb2312: number;
  rest: number;
}

export interface FontWeightSource {
  weight: number;
  file: string;
  bytes: number;
  sha256: string;
}

export interface FontFamilyDefinition {
  id: FontFamilyId;
  family: string;
  coverage: FontCoverage;
  release: FontRelease;
  weights: readonly FontWeightSource[];
}

export interface FontChunk {
  index: number;
  kind: FontChunkKind;
  cps: number[];
}

export interface ChunkPlanOptions {
  baseCodepoints: readonly number[];
  extendedCodepoints?: readonly number[];
  frequencyOrder?: readonly number[];
  gb2312Order?: readonly number[];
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
export const CJK_BASE_RANGES: readonly (readonly [number, number])[];
export const MONO_BASE_RANGES: readonly (readonly [number, number])[];

export function gb2312Codepoints(): number[];
export function isChineseFontCodepoint(codepoint: number): boolean;
export function isCjkCodepoint(codepoint: number): boolean;
export function codepointsFromRanges(ranges: readonly (readonly [number, number])[]): number[];
export function formatUnicodeRange(codepoints: readonly number[]): string;
export function chunkCodepoints(codepoints: readonly number[], size: number): number[][];
export function buildChunkPlan(options: ChunkPlanOptions): FontChunk[];
export function fontFileName(familyId: FontFamilyId, weight: number, index: number): string;
export function fontFaceRule(input: {
  family: string;
  weight: number;
  fileName: string;
  codepoints: readonly number[];
  urlPrefix?: string;
}): string;
export function buildFontCss(chunks: Record<FontFamilyId, readonly FontChunk[]>): string;
export function sha256(buffer: Buffer): string;
export function hashCodepoints(codepoints: readonly number[]): string;
export function hashText(text: string): string;
