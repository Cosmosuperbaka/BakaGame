export const previewRoute = "/private-tools/cee/matches/:matchId/broadcast-preview";
export const capturePreviewRoute = "/private-tools/cee/matches/:matchId/capture-preview";

export function matchToken(matchId: string | null): string | null {
  if (!matchId || !/^[\w-]{1,128}$/u.test(matchId)) return null;
  return encodeURIComponent(matchId);
}

export function getCEEPrivateMatchBroadcastPreviewPath(matchId: string | null): string | null {
  const token = matchToken(matchId);
  return token ? previewRoute.replace(":matchId", token) : null;
}
