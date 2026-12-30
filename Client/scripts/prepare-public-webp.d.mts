export interface PreparedPublicWebp {
  publicDir: string;
  assetMap: Record<string, string>;
  dispose: () => Promise<void>;
}

export function preparePublicWebp(source?: string): Promise<PreparedPublicWebp>;
export function stickerAssetUrl(relativePath: string, contents: Uint8Array): string;
