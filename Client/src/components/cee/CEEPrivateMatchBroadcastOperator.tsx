import { useEffect, useState } from "react";
import { type RouteObject, useParams } from "react-router";

import { Button } from "@/components/ui/Button";
import { CEEPrivateMatchBroadcastSource } from "./CEEPrivateMatchBroadcast";

const previewRoute = "/private-tools/cee/matches/:matchId/broadcast-preview";
const capturePreviewRoute = "/private-tools/cee/matches/:matchId/capture-preview";

function matchToken(matchId: string | null): string | null {
  if (!matchId || !/^[\w-]{1,128}$/u.test(matchId)) return null;
  return encodeURIComponent(matchId);
}

export function getCEEPrivateMatchBroadcastPreviewPath(matchId: string | null): string | null {
  const token = matchToken(matchId);
  return token ? previewRoute.replace(":matchId", token) : null;
}

function BroadcastPreview() {
  const { matchId } = useParams();
  return <CEEPrivateMatchBroadcastSource matchId={matchToken(matchId ?? null)} />;
}

/** The dedicated capture page owns presence, unlike the organizer's passive preview. */
function CapturePreview({ token }: { token: string }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let disposed = false;
    let wasAuthorized = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;

    function connect() {
      const url = new URL(`/api/cee/private-matches/${token}/capture-socket`, window.location.href);
      url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
      const connection = new WebSocket(url);
      socket = connection;
      connection.addEventListener("message", (event) => {
        if (disposed || socket !== connection || typeof event.data !== "string") return;
        try {
          const value: unknown = JSON.parse(event.data);
          if (
            !value ||
            typeof value !== "object" ||
            !("operation" in value) ||
            value.operation !== "capture-ready"
          )
            return;
          wasAuthorized = true;
          setReady(true);
        } catch {
          // No non-capture frames are interpreted as authorization.
        }
      });
      connection.addEventListener("close", (event) => {
        if (disposed || socket !== connection) return;
        setReady(false);
        if (wasAuthorized && event.code !== 1008) {
          wasAuthorized = false; // One reconnect attempt per successful capture session.
          retry = setTimeout(connect, 1_000);
        }
      });
    }
    connect();
    return () => {
      disposed = true;
      clearTimeout(retry);
      socket?.close();
    };
  }, [token]);
  return <CEEPrivateMatchBroadcastSource matchId={ready ? token : null} access="capture" />;
}

function CapturePreviewRoute() {
  const { matchId } = useParams();
  const token = matchToken(matchId ?? null);
  return token ? <CapturePreview key={token} token={token} /> : null;
}
/** Append explicitly to a local sandbox router. Not mounted by the production route tree. */
export function createCEEPrivateMatchBroadcastPreviewRoutes(enabled = false): RouteObject[] {
  return enabled
    ? [
        { path: previewRoute, element: <BroadcastPreview /> },
        { path: capturePreviewRoute, element: <CapturePreviewRoute /> },
      ]
    : [];
}

/** The link contains only the match key, never a credential. The preview separately verifies session. */
export function CEEPrivateMatchBroadcastOperator({
  enabled = false,
  matchId,
}: {
  enabled?: boolean;
  matchId: string | null;
}) {
  const token = matchToken(matchId);
  const path = getCEEPrivateMatchBroadcastPreviewPath(matchId);
  const [ownerFor, setOwnerFor] = useState<string | null>(null);
  const [copy, setCopy] = useState<{ token: string; text: string } | null>(null);

  useEffect(() => {
    setOwnerFor(null);
    setCopy(null);
    if (!enabled || !token) return;
    const controller = new AbortController();
    const identify = async () => {
      try {
        const response = await fetch(`/api/cee/private-matches/${token}`, {
          cache: "no-store",
          credentials: "same-origin",
          signal: controller.signal,
        });
        if (!response.ok) return;
        const entry: unknown = await response.json();
        if (
          !controller.signal.aborted &&
          entry &&
          typeof entry === "object" &&
          "role" in entry &&
          entry.role === "owner" &&
          "matchId" in entry &&
          entry.matchId === matchId
        ) {
          setOwnerFor(token);
        }
      } catch {
        // Failure and denial both leave the control hidden.
      }
    };
    void identify();
    return () => controller.abort();
  }, [enabled, matchId, token]);

  if (!enabled || !token || !path || ownerFor !== token) return null;

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setCopy({ token, text: "已复制" });
    } catch {
      setCopy({ token, text: "未能复制，可以手动选中上方链接。" });
    }
  };

  return (
    <div className="space-y-2">
      <label className="block text-sm">
        私有转播预览链接
        <input readOnly value={path} className="block w-full rounded border bg-background p-2" />
      </label>
      <Button type="button" onClick={() => void copyLink()}>
        复制预览链接
      </Button>
      <p className="text-sm text-muted-foreground">
        请在同一站点打开，只有登录本场主办方账号后才能查看。
      </p>
      {copy?.token === token ? <p role="status">{copy.text}</p> : null}
    </div>
  );
}
