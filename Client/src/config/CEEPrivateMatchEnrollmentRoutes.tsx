import type { RouteObject } from "react-router";

import {
  CEEPrivateMatchApplicationPage,
  CEEPrivateMatchCreatePage,
  CEEPrivateMatchEnrollmentPage,
  CEEPrivateMatchStaffBroadcastPage,
} from "@/pages/CEEPrivateMatchEnrollmentPages";

/** Explicitly mounted by the private deployment or isolated test fixture only. */
export function createCEEPrivateMatchEnrollmentRoutes(enabled = false): RouteObject[] {
  if (!enabled) return [];
  const base = "/private-tools/cee/matches";
  return [
    { path: `${base}/new`, element: <CEEPrivateMatchCreatePage /> },
    { path: `${base}/:matchId/enrollment`, element: <CEEPrivateMatchEnrollmentPage /> },
    { path: `${base}/:matchId/apply`, element: <CEEPrivateMatchApplicationPage /> },
    { path: `${base}/:matchId/broadcast-view`, element: <CEEPrivateMatchStaffBroadcastPage /> },
  ];
}
