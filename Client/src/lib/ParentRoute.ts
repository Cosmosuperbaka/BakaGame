function tournamentParentOf(rest: readonly string[]): string {
  const [tournamentId, section, matchId, sub] = rest;
  if (!tournamentId) return "/";
  if (section === "match" && matchId) {
    return sub === "screen"
      ? `/cee/tournament/${tournamentId}/match/${matchId}`
      : `/cee/tournament/${tournamentId}/bracket`;
  }
  return "/cee/tournament";
}

function gameParentOf(first: string, second?: string, third?: string): string {
  if (first === "cee") {
    if (second === "tournament") return "/";
    return second === "room" && third ? "/cee" : "/";
  }
  if (first === "whoisfaker") return second === "room" && third ? "/whoisfaker" : "/";
  if (first === "songuessr") {
    return (second === "room" && third) || second === "solo" ? "/songuessr" : "/";
  }
  return "/";
}

/**
 * 安卓系统返回按页面层级回到上级页面，而不是按浏览器历史来回跳转。
 * 本函数与 `Mobile/bridge/baka-bridge.js` 中的 `parentPathOf` 保持同一套层级映射。
 */
export function parentRouteOf(pathname: string): string | null {
  const clean = pathname.replace(/\/+$/, "") || "/";
  if (clean === "/") return null;
  const [first = "", second, ...rest] = clean.split("/").filter(Boolean);
  if (first === "cee" && second === "tournament") return tournamentParentOf(rest);
  return gameParentOf(first, second, rest[0]);
}
