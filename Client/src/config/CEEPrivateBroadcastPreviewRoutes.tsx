import type { RouteObject } from "react-router";
import {
  BroadcastPreview,
  CapturePreviewRoute,
} from "@/components/cee/CEEPrivateMatchBroadcastOperator";
import { previewRoute, capturePreviewRoute } from "@/lib/CEEPrivateBroadcastPaths";

/** Append explicitly to a local sandbox router. Not mounted by the production route tree. */
export function createCEEPrivateMatchBroadcastPreviewRoutes(enabled = false): RouteObject[] {
  return enabled
    ? [
        { path: previewRoute, element: <BroadcastPreview /> },
        { path: capturePreviewRoute, element: <CapturePreviewRoute /> },
      ]
    : [];
}
