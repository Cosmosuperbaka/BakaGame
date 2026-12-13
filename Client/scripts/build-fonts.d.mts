import type { FontFamilyId } from "./font-subset-plan.mjs";

export interface GeneratedFontManifest {
  version: number;
  inputHash: string;
  cssSha256: string;
  families: Record<
    FontFamilyId,
    {
      version: string;
      characters: number;
      chunks: Record<string, number>;
    }
  >;
  sourceFiles: Record<string, string>;
  files: Record<string, string>;
  fileBytes: Record<string, number>;
}

export interface GeneratedFonts {
  css: string;
  manifest: GeneratedFontManifest;
}

export function ensureFonts(options?: { force?: boolean }): Promise<GeneratedFonts>;
export function checkFonts(): Promise<GeneratedFonts>;
