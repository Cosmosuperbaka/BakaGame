import type { RouteObject } from "react-router";
import { loadChunk } from "@/lib/ChunkRecovery";
import { ceeTournamentPath } from "./CEETournamentEntry";

/** Don't import any private pages into the ordinary landing page bundle. */
export function tournamentSiteRoutes(enabled: boolean): RouteObject[] {
  if (!enabled) return [];
  const enrollment = () => loadChunk(() => import("@/pages/CEEPrivateMatchEnrollmentPages"));
  const broadcasts = () =>
    loadChunk(() => import("@/components/cee/CEEPrivateMatchBroadcastOperator"));
  const base = "/private-tools/cee/matches";
  return [
    {
      path: ceeTournamentPath,
      lazy: async () => ({
        Component: (await loadChunk(() => import("@/pages/CEETournamentLobbyPage"))).default,
      }),
    },
    {
      lazy: async () => ({
        Component: (await loadChunk(() => import("@/pages/CEETournamentAccountLayout"))).default,
      }),
      children: [
        {
          path: "/cee/tournament/new",
          lazy: async () => ({
            Component: (await loadChunk(() => import("@/pages/CEETournamentEventPage")))
              .CEETournamentEventCreate,
          }),
        },
        {
          path: "/cee/tournament/events/:eventId",
          lazy: async () => ({
            Component: (await loadChunk(() => import("@/pages/CEETournamentEventPage")))
              .CEETournamentEventPage,
          }),
        },
        {
          path: base + "/new",
          lazy: async () => ({ Component: (await enrollment()).CEEPrivateMatchCreatePage }),
        },
        {
          path: base + "/:matchId/enrollment",
          lazy: async () => ({ Component: (await enrollment()).CEEPrivateMatchEnrollmentPage }),
        },
        {
          path: base + "/:matchId/apply",
          lazy: async () => ({ Component: (await enrollment()).CEEPrivateMatchApplicationPage }),
        },
      ],
    },
    {
      path: base + "/:matchId/player",
      lazy: async () => ({
        Component: (await loadChunk(() => import("@/pages/CEETournamentPlayerRoute"))).default,
      }),
    },
    {
      path: base + "/:matchId/organizer",
      lazy: async () => ({
        Component: (await loadChunk(() => import("@/pages/CEEPrivateMatchOrganizerPage"))).default,
      }),
    },
    {
      path: base + "/:matchId/broadcast-view",
      lazy: async () => ({ Component: (await enrollment()).CEEPrivateMatchStaffBroadcastPage }),
    },
    {
      path: base + "/:matchId/broadcast-preview",
      lazy: async () => ({ Component: (await broadcasts()).BroadcastPreview }),
    },
    {
      path: base + "/:matchId/capture-preview",
      lazy: async () => ({ Component: (await broadcasts()).CapturePreviewRoute }),
    },
  ];
}
