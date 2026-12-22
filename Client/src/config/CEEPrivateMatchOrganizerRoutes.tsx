import type { RouteObject } from "react-router";

import { createCEEPrivateMatchBroadcastPreviewRoutes } from "@/components/cee/CEEPrivateMatchBroadcastOperator";
import CEEPrivateMatchOrganizerPage from "@/pages/CEEPrivateMatchOrganizerPage";

const organizerRoute = "/private-tools/cee/matches/:matchId/organizer";

/** Explicit opt-in; these routes are not registered or linked on the public homepage. */
export function createCEEPrivateMatchOrganizerRoutes(enabled = false): RouteObject[] {
  return enabled
    ? [
        { path: organizerRoute, element: <CEEPrivateMatchOrganizerPage /> },
        ...createCEEPrivateMatchBroadcastPreviewRoutes(true),
      ]
    : [];
}
