/** The website and the private server must each opt in. This is not authorization. */
export const ceeTournamentEnabled = import.meta.env.VITE_CEE_TOURNAMENT_ENABLED === "true";
export const ceeTournamentPath = "/cee/tournament";
export function validTournamentId(value: unknown): value is string {
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value);
}
export function tournamentApplicationPath(id: string) {
  return "/private-tools/cee/matches/" + encodeURIComponent(id) + "/apply";
}
