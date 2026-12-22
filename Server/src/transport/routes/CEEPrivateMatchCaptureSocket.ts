import { takeCEEPrivateMatchLease, type CEEPrivateMatchDrain } from "./CEEPrivateMatchDrain";
import { Elysia } from "elysia";

import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";
import {
  CEEPrivateMatchSocketPresence,
  type CEEPrivateMatchPresenceOptions,
} from "../../application/CEEPrivateMatchSocketPresence";

const prefix = "/api/cee/private-matches/";
const suffix = "/capture-socket";
const deny = () =>
  Response.json(
    { error: "not_found" },
    {
      status: 404,
      headers: { "cache-control": "private, no-store" },
    }
  );

export type VerifyAssignedCapture = (
  headers: Headers,
  matchId: string
) => Promise<{
  userId: string;
  assignmentGeneration: number;
  writerGeneration: number;
  revision: number;
} | null>;

interface CaptureRuntime {
  captureConnectionKey(userId: string): number | null;
  observeCapturePresence(userId: string, online: boolean, generation: number): void;
}

/** Dedicated capture connection: no join role, no game packets, no publishing capability. */
export function ceePrivateMatchCaptureSocketRoutes(
  access: Pick<CEEPrivateMatchAccess, "readSiteUser">,
  findRuntime: (matchId: string) => CaptureRuntime | null | undefined,
  trustedOrigin: string,
  options: CEEPrivateMatchPresenceOptions = {},
  canReadApprovedCapture?: (headers: Headers, matchId: string) => boolean | Promise<boolean>,
  verifyAssignedCapture?: VerifyAssignedCapture,
  drain?: CEEPrivateMatchDrain
) {
  const presence = new CEEPrivateMatchSocketPresence(options);
  const runtimeIds = new WeakMap<CaptureRuntime, string>();
  interface Connection {
    runtime: CaptureRuntime;
    userId: string;
    generation: number;
    writerGeneration?: number;
    matchId: string;
    lastSeen: number;
    checking?: boolean;
    processingPong?: boolean;
    leave?: () => void;
    heartbeat: ReturnType<typeof setInterval>;
  }
  const clients = new WeakMap<Request, Connection>();
  const spawned = new WeakSet<Request>();
  const disconnect = (request: Request) => {
    spawned.delete(request);
    const client = clients.get(request);
    if (!client) return;
    clients.delete(request);
    clearInterval(client.heartbeat);
    client.leave?.();
  };
  const resolveAuthorized = async (request: Request, matchId: string) => {
    const userId = await access.readSiteUser(request.headers);
    if (
      !userId ||
      (canReadApprovedCapture && !(await canReadApprovedCapture(request.headers, matchId)))
    )
      return null;
    let durableGrant = verifyAssignedCapture
      ? await verifyAssignedCapture(request.headers, matchId)
      : undefined;
    if (verifyAssignedCapture && durableGrant?.userId !== userId) return null;
    const runtime = findRuntime(matchId);
    if (!runtime) return null;
    if (verifyAssignedCapture) {
      const rechecked = await verifyAssignedCapture(request.headers, matchId);
      if (
        rechecked?.userId !== userId ||
        rechecked.assignmentGeneration !== durableGrant?.assignmentGeneration
      )
        return null;
      durableGrant = rechecked;
    }
    const generation = runtime.captureConnectionKey(userId);
    return runtime &&
      generation != null &&
      (!durableGrant || durableGrant.assignmentGeneration === generation)
      ? { userId, runtime, generation, writerGeneration: durableGrant?.writerGeneration }
      : null;
  };
  return new Elysia({ name: "cee-private-match-capture-socket" })
    .onRequest(async ({ request }) => {
      const path = new URL(request.url).pathname;
      if (!path.startsWith(prefix) || !path.endsWith(suffix)) return;
      const release = takeCEEPrivateMatchLease(drain);
      if (!release) return deny();
      try {
        const origin = request.headers.get("origin");
        if (origin !== null && origin !== trustedOrigin) return deny();
        const part = path.slice(prefix.length, -suffix.length);
        if (
          !part ||
          part.includes("/") ||
          !(await resolveAuthorized(request, decodeURIComponent(part)))
        )
          return deny();
      } catch {
        return deny();
      } finally {
        release();
      }
    })
    .ws(prefix + ":matchId" + suffix, {
      open(socket) {
        const { request } = socket.data;
        const release = takeCEEPrivateMatchLease(drain);
        if (!release) return socket.close(1008);
        spawned.add(request);
        void (async () => {
          try {
            const matchId = decodeURIComponent(
              new URL(request.url).pathname.slice(prefix.length, -suffix.length)
            );
            if (!matchId) return socket.close(1008);
            const authorized = await resolveAuthorized(request, matchId);
            if (!authorized) return socket.close(1008);
            if (!spawned.has(request)) return;
            const { userId, runtime, generation, writerGeneration } = authorized;
            const client: Connection = {
              runtime,
              userId,
              generation,
              writerGeneration,
              matchId,
              lastSeen: performance.now(),
              heartbeat: setInterval(() => {
                if (performance.now() - client.lastSeen >= presence.leaseMs) {
                  disconnect(request);
                  socket.close(1008);
                  return;
                }
                if (client.checking) return;
                const releaseHeartbeat = takeCEEPrivateMatchLease(drain);
                if (!releaseHeartbeat) {
                  if (!client.processingPong) {
                    disconnect(request);
                    socket.close(1008);
                  }
                  return;
                }
                client.checking = true;
                void (async () => {
                  try {
                    const current = await resolveAuthorized(request, matchId);
                    if (clients.get(request) !== client) return;
                    if (
                      current?.userId !== userId ||
                      current.runtime !== runtime ||
                      current.generation !== generation ||
                      current.writerGeneration !== writerGeneration ||
                      performance.now() - client.lastSeen >= presence.leaseMs
                    ) {
                      disconnect(request);
                      socket.close(1008);
                      return;
                    }
                    socket.raw.ping();
                  } catch {
                    disconnect(request);
                    socket.close(1008);
                  } finally {
                    client.checking = false;
                    releaseHeartbeat();
                  }
                })();
              }, presence.heartbeatMs),
            };
            clients.set(request, client);
            client.heartbeat.unref?.();
            socket.raw.ping();
          } catch {
            disconnect(request);
            socket.close(1008);
          } finally {
            release();
          }
        })();
      },
      // Bun's Elysia adapter does not forward a pong payload here. The mere native control
      // response proves this authorized source still owns its connection; access is rechecked.
      pong(socket) {
        const { request } = socket.data;
        const client = clients.get(request);
        if (!client || client.processingPong) return;
        const release = takeCEEPrivateMatchLease(drain);
        if (!release) {
          disconnect(request);
          return socket.close(1008);
        }
        client.processingPong = true;
        void (async () => {
          try {
            const authorized = await resolveAuthorized(request, client.matchId);
            if (
              authorized?.userId === client.userId &&
              authorized.generation === client.generation &&
              authorized.writerGeneration === client.writerGeneration &&
              authorized.runtime === client.runtime
            ) {
              if (clients.get(request) !== client) return;
              client.lastSeen = performance.now();
              if (!client.leave) {
                if (!runtimeIds.has(client.runtime))
                  runtimeIds.set(client.runtime, crypto.randomUUID());
                const scope = JSON.stringify([client.matchId, runtimeIds.get(client.runtime)]);
                client.leave = presence.join(
                  scope,
                  JSON.stringify([client.userId, client.generation]),
                  (online) => {
                    const releasePresence = online ? () => {} : takeCEEPrivateMatchLease(drain);
                    if (!releasePresence) return;
                    try {
                      authorized.runtime.observeCapturePresence(
                        client.userId,
                        online,
                        client.generation
                      );
                    } catch (error) {
                      // An asynchronous close may poison the durable writer, not the process.
                      if (online) throw error;
                    } finally {
                      releasePresence();
                    }
                  }
                );
                // observeCapturePresence is synchronous and durable mode commits before we acknowledge.
                socket.sendText(JSON.stringify({ operation: "capture-ready" }));
              }
            } else {
              disconnect(request);
              socket.close(1008);
            }
          } catch {
            disconnect(request);
            socket.close(1011);
          } finally {
            client.processingPong = false;
            release();
          }
        })();
      },
      message(socket) {
        disconnect(socket.data.request);
        socket.close(1008);
      },
      close(socket) {
        disconnect(socket.data.request);
      },
    });
}
