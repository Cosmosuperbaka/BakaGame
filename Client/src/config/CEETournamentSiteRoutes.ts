import type { RouteObject } from "react-router";
import { loadChunk } from "@/lib/ChunkRecovery";

/** The private deployment must explicitly opt in; this flag is not authorization. */
export function tournamentSiteRoutes(enabled: boolean): RouteObject[] {
  if (!enabled) return [];
  const enrollment = () => loadChunk(() => import("@/pages/CEEPrivateMatchEnrollmentPages"));
  const base = "/private-tools/cee/matches";
  return [
    {
      lazy: async () => ({
        Component: (await loadChunk(() => import("@/pages/CEETournamentAccountLayout"))).default,
      }),
      children: [
        {
          path: base + "/new",
          lazy: async () => ({
            Component: (await loadChunk(() => import("@/pages/CEEPrivateMatchCreatePage")))
              .CEEPrivateMatchCreatePage,
          }),
        },
        {
          path: base + "/:matchId/enrollment",
          lazy: async () => ({ Component: (await enrollment()).CEEPrivateMatchEnrollmentPage }),
        },
        {
          path: base + "/:matchId/apply",
          lazy: async () => ({
            Component: (await loadChunk(() => import("@/pages/CEEPrivateMatchApplicationPage")))
              .CEEPrivateMatchApplicationPage,
          }),
        },
      ],
    },
  ];
}
