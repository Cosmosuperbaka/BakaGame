import { takeCEEPrivateMatchLease, type CEEPrivateMatchDrain } from "./CEEPrivateMatchDrain";
import { Elysia } from "elysia";

import type { CEEMatchRosterGrant } from "../../domain/CEEMatchRoster";
import type { CEEPrivateMatchAccess } from "../../application/CEEPrivateMatchAccess";
import {
  CEEPrivateMatchSocketPresence,
  type CEEPrivateMatchPresenceOptions,
} from "../../application/CEEPrivateMatchSocketPresence";

import {
  CEEPrivateMatchSocketClock,
  type CEEPrivateMatchTimerWake,
} from "../../application/CEEPrivateMatchSocketClock";

const pathPrefix = "/api/cee/private-matches/";
const pathSuffix = "/socket";

type Packet =
  | { operation: "entry" | "open" | "resume" }
  | { operation: "guess"; roundId: string; characterId: number }
  | { operation: "search"; keyword: string };
/** All returns are purpose-built player/host views, never raw CEERoom state. */
interface FixedMatchSocketRuntime<View extends object> {
  enter(headers: Headers): Promise<View | null>;
  readonly durableIdentity?: object;
  isSearchEligible?(view: View): boolean;
  timedClock?: {
    readonly identity?: object;
    readWake(onlineSeatIds: readonly string[]): CEEPrivateMatchTimerWake | null;
    runWake(roundId: string, at: number): void;
  };
  observePlayerPresence?(seatId: string, online: boolean): void;
  resume?(headers: Headers): Promise<View | null>;
  open(headers: Headers): Promise<View | null>;
  search?(
    headers: Headers,
    keyword: string
  ): Promise<readonly { id: number; label: string }[] | null>;
  guess(headers: Headers, roundId: string, characterId: number): Promise<View | null>;
}

function matchFrom(request: Request): string | null {
  const path = new URL(request.url).pathname;
  if (!path.startsWith(pathPrefix) || !path.endsWith(pathSuffix)) return null;
  const segment = path.slice(pathPrefix.length, -pathSuffix.length);
  if (!segment || segment.includes("/")) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

function packet(value: unknown): Packet | null {
  if (!value || typeof value !== "object" || !("operation" in value)) return null;
  const { operation } = value;
  if (operation === "entry" || operation === "open" || operation === "resume") return { operation };
  if (operation === "search") {
    if (!("keyword" in value) || typeof value.keyword !== "string") return null;
    const keyword = value.keyword.trim();
    return keyword && keyword.length <= 80 ? { operation, keyword } : null;
  }
  if (operation !== "guess" || !("roundId" in value) || !("characterId" in value)) return null;
  const { roundId, characterId } = value;
  if (
    typeof roundId !== "string" ||
    !roundId ||
    roundId.length > 128 ||
    typeof characterId !== "number" ||
    !Number.isSafeInteger(characterId) ||
    characterId < 1
  )
    return null;
  return { operation, roundId, characterId };
}

const keyFor = (grant: CEEMatchRosterGrant, userId: string) =>
  JSON.stringify([
    userId,
    grant.role,
    ...(grant.role === "player" ? [grant.seatId, grant.teamId] : []),
  ]);

const denied = { operation: "denied" };
const notFound = () =>
  Response.json(
    { error: "not_found" },
    {
      status: 404,
      headers: { "cache-control": "private, no-store" },
    }
  );

/**
 * Explicit local opt-in: do not mount alongside public room join. No subscription or idle
 * polling; every state response requires fresh session and roster, including reconnect.
 */
export function ceePrivateMatchSocketRoutes<View extends object>(
  access: Pick<CEEPrivateMatchAccess, "withAccess">,
  findRuntime: (matchId: string) => FixedMatchSocketRuntime<View> | null | undefined,
  trustedOrigin: string,
  presenceOptions?: true | CEEPrivateMatchPresenceOptions,
  drain?: CEEPrivateMatchDrain
) {
  if (trustedOrigin !== new URL(trustedOrigin).origin)
    throw new TypeError("Expected a configured origin");
  const presence =
    presenceOptions &&
    new CEEPrivateMatchSocketPresence(presenceOptions === true ? {} : presenceOptions);
  const clocks = new CEEPrivateMatchSocketClock();
  const idleAuth = new CEEPrivateMatchSocketPresence();
  let timedPresence: CEEPrivateMatchSocketPresence | undefined;
  const runtimePresenceEpochs = new WeakMap<object, string>();
  interface Connection {
    busy: boolean;
    closed: boolean;
    grantKey: string | null;
    leave?: () => void;
    leaveClock?: () => void;
    runtimeIdentity?: object;
    tick?: ReturnType<typeof setInterval>;
    checking?: boolean;
    lastSeen: number;
  }
  const connections = new WeakMap<Request, Connection>();

  const readGrant = async (request: Request, matchId: string) => {
    const result = await access.withAccess(request.headers, matchId, "view", (grant, userId) => ({
      key: keyFor(grant, userId),
      seatId: grant.role === "player" ? grant.seatId : null,
    }));
    return result.ok ? result.value : null;
  };
  const readGrantKey = async (request: Request, matchId: string) =>
    (await readGrant(request, matchId))?.key ?? null;

  const identity = (runtime: FixedMatchSocketRuntime<View> | null | undefined) =>
    runtime?.durableIdentity ?? runtime?.timedClock?.identity;

  const holdsRuntime = (matchId: string, connection: Connection) =>
    !connection.runtimeIdentity || identity(findRuntime(matchId)) === connection.runtimeIdentity;

  const closed = (request: Request) => {
    const connection = connections.get(request);
    if (!connection || connection.closed) return;
    connection.closed = true;
    clearInterval(connection.tick);
    connection.leaveClock?.();
    connection.leave?.();
    connections.delete(request);
  };
  type SocketPort = {
    close(code: number): unknown;
    send(data: object): unknown;
    raw: { ping(): unknown };
  };
  type Runtime = FixedMatchSocketRuntime<View>;
  async function handleSearch(
    socket: SocketPort,
    request: Request,
    matchId: string,
    connection: Connection,
    grantKey: string,
    runtime: Runtime,
    command: Extract<Packet, { operation: "search" }>
  ) {
    const result = await access.withAccess(request.headers, matchId, "play", (grant, userId) =>
      keyFor(grant, userId) === grantKey && !connection.closed && holdsRuntime(matchId, connection)
        ? (runtime.search?.(request.headers, command.keyword) ?? null)
        : null
    );
    if ((await readGrantKey(request, matchId)) !== grantKey) return socket.close(1008);
    if (connection.closed) return;
    if (!result.ok || !result.value) return socket.send(denied);
    if (runtime.durableIdentity) {
      const current = await runtime.enter(request.headers);
      if (!holdsRuntime(matchId, connection)) return socket.close(1011);
      if ((await readGrantKey(request, matchId)) !== grantKey) return socket.close(1008);
      if (!current || (runtime.isSearchEligible && !runtime.isSearchEligible(current))) {
        if (!connection.closed) socket.send(denied);
        return;
      }
    }
    if (connection.closed || !holdsRuntime(matchId, connection)) return socket.close(1011);
    const results = result.value.slice(0, 20).map(({ id, label }) => {
      if (
        !Number.isSafeInteger(id) ||
        id < 1 ||
        typeof label !== "string" ||
        !label.trim() ||
        label.length > 160
      )
        throw new TypeError("Invalid private search result");
      return { id, label };
    });
    socket.send({ operation: "search", results });
  }
  async function handleRoomCommand(
    socket: SocketPort,
    request: Request,
    matchId: string,
    connection: Connection,
    grantKey: string,
    runtime: Runtime,
    command: Exclude<Packet, { operation: "search" }>
  ) {
    const headers = request.headers;
    const action = (
      {
        resume: "manage",
        open: "officiate",
        guess: "play",
        entry: "view",
      } as const
    )[command.operation];
    const result = await access.withAccess(headers, matchId, action, (grant, userId) => {
      if (
        keyFor(grant, userId) !== grantKey ||
        connection.closed ||
        !holdsRuntime(matchId, connection)
      )
        return null;
      if (command.operation === "entry") return runtime.enter(headers);
      if (command.operation === "guess")
        return runtime.guess(headers, command.roundId, command.characterId);
      return command.operation === "open"
        ? runtime.open(headers)
        : (runtime.resume?.(headers) ?? null);
    });
    if ((await readGrantKey(request, matchId)) !== grantKey) return socket.close(1008);
    if (!holdsRuntime(matchId, connection)) return socket.close(1011);
    clocks.refresh(matchId, runtime.timedClock);
    if (!connection.closed && result.ok && result.value) {
      // A durable action may have settled while the packet was awaiting session checks.
      // Acknowledge the action with today's authoritative view, never its obsolete snapshot.
      const needsFreshState =
        (runtime.durableIdentity || runtime.timedClock) && command.operation !== "entry";
      const state = needsFreshState ? await runtime.enter(headers) : result.value;
      if (!state || (needsFreshState && (await readGrantKey(request, matchId)) !== grantKey))
        return socket.close(1008);
      if (!holdsRuntime(matchId, connection)) return socket.close(1011);
      if (!connection.closed) socket.send({ operation: command.operation, state });
      return;
    }
    if (!connection.closed) socket.send(denied);
  }
  type Grant = NonNullable<Awaited<ReturnType<typeof readGrant>>>;
  function attachPresence(
    socket: SocketPort,
    request: Request,
    matchId: string,
    connection: Connection,
    grant: Grant,
    runtime: Runtime | null | undefined,
    activePresence: CEEPrivateMatchSocketPresence | undefined
  ) {
    if (!activePresence || !grant.seatId || !runtime?.observePlayerPresence) return false;
    const { seatId } = grant;
    const identity = connection.runtimeIdentity;
    if (identity && !runtimePresenceEpochs.has(identity))
      runtimePresenceEpochs.set(identity, crypto.randomUUID());
    const presenceScope = identity
      ? JSON.stringify([matchId, runtimePresenceEpochs.get(identity)])
      : matchId;
    connection.leave = activePresence.join(presenceScope, seatId, (online) => {
      const releasePresence = takeCEEPrivateMatchLease(drain);
      if (!releasePresence) return;
      try {
        runtime.observePlayerPresence?.(seatId, online);
      } catch (error) {
        // Persisting a confirmed loss may throw after the socket is gone. Native
        // already poisons that writer; never turn a delayed callback into a process error.
        if (online) throw error;
      } finally {
        try {
          clocks.refresh(matchId);
        } finally {
          releasePresence();
        }
      }
    });
    if (runtime.timedClock) {
      connection.leaveClock = clocks.attach(
        matchId,
        {
          seatId,
          authorized: async () => {
            if (connection.closed) return false;
            const releaseClock = takeCEEPrivateMatchLease(drain);
            if (!releaseClock) return false;
            try {
              if ((await readGrantKey(request, matchId)) === grant.key) return !connection.closed;
              if (!connection.busy) {
                closed(request);
                socket.close(1008);
              }
              return false;
            } finally {
              releaseClock();
            }
          },
        },
        runtime.timedClock
      );
    }
    return true;
  }
  return new Elysia({ name: "cee-private-match-socket" })
    .onRequest(async ({ request }) => {
      const path = new URL(request.url).pathname;
      if (!path.startsWith(pathPrefix) || !path.endsWith(pathSuffix)) return;
      const origin = request.headers.get("origin");
      if (origin !== null && origin !== trustedOrigin) return notFound();
      const matchId = matchFrom(request);
      const release = takeCEEPrivateMatchLease(drain);
      if (!release) return notFound();
      try {
        if (!matchId || !(await readGrantKey(request, matchId)) || !findRuntime(matchId))
          return notFound();
      } catch {
        return notFound();
      } finally {
        release();
      }
    })
    .ws(pathPrefix + ":matchId" + pathSuffix, {
      open(socket) {
        const request = socket.data.request;
        const release = takeCEEPrivateMatchLease(drain);
        if (!release) return socket.close(1008);
        const connection: Connection = {
          busy: true,
          closed: false,
          grantKey: null,
          lastSeen: performance.now(),
        };
        connections.set(request, connection);
        void (async () => {
          try {
            const matchId = matchFrom(request);
            if (!matchId) return socket.close(1008);
            const grant = await readGrant(request, matchId);
            if (!grant) return socket.close(1008);
            const runtime = findRuntime(matchId);
            let initial = await runtime?.enter(request.headers);
            if (!initial || (await readGrantKey(request, matchId)) !== grant.key)
              return socket.close(1008);
            if (connection.closed) return;
            connection.grantKey = grant.key;
            connection.runtimeIdentity = identity(runtime);
            if (!holdsRuntime(matchId, connection)) return socket.close(1011);
            const activePresence = runtime?.timedClock
              ? (timedPresence ??= new CEEPrivateMatchSocketPresence({
                  ...(presenceOptions && presenceOptions !== true ? presenceOptions : {}),
                  disconnectGraceMs: 0,
                }))
              : presence;
            if (
              attachPresence(
                socket,
                request,
                matchId,
                connection,
                grant,
                runtime,
                activePresence
              ) &&
              runtime
            ) {
              connection.lastSeen = performance.now();
              initial = await runtime.enter(request.headers);
              if (!initial || (await readGrantKey(request, matchId)) !== grant.key)
                return socket.close(1008);
            }
            const heartbeat = activePresence ?? idleAuth;
            connection.tick = setInterval(() => {
              if (connection.closed) return;
              if (performance.now() - connection.lastSeen >= heartbeat.leaseMs) {
                closed(request);
                socket.close(1008);
                return;
              }
              if (connection.checking) return;
              const releaseHeartbeat = takeCEEPrivateMatchLease(drain);
              if (!releaseHeartbeat) {
                if (!connection.busy) {
                  closed(request);
                  socket.close(1008);
                }
                return;
              }
              connection.checking = true;
              void (async () => {
                try {
                  if (
                    (await readGrantKey(request, matchId)) !== grant.key ||
                    performance.now() - connection.lastSeen >= heartbeat.leaseMs
                  ) {
                    closed(request);
                    socket.close(1008);
                    return;
                  }
                  if (!holdsRuntime(matchId, connection)) {
                    closed(request);
                    socket.close(1011);
                    return;
                  }
                  if (!connection.closed) socket.raw.ping();
                } catch {
                  closed(request);
                  socket.close(1008);
                } finally {
                  connection.checking = false;
                  releaseHeartbeat();
                }
              })();
            }, heartbeat.heartbeatMs);
            connection.tick.unref?.();
            clocks.refresh(matchId, runtime?.timedClock);
            if (!holdsRuntime(matchId, connection)) return socket.close(1011);
            if (!connection.closed) socket.send({ operation: "entry", state: initial });
          } catch {
            closed(request);
            socket.close(1011);
          } finally {
            connection.busy = false;
            release();
          }
        })();
      },
      message(socket, input) {
        const request = socket.data.request;
        const connection = connections.get(request);
        if (!connection || connection.closed) return;
        if (connection.busy) return;
        const release = takeCEEPrivateMatchLease(drain);
        if (!release) {
          closed(request);
          return socket.close(1008);
        }
        connection.busy = true;
        void (async () => {
          try {
            const matchId = matchFrom(request);
            if (!matchId) return socket.close(1008);
            const grantKey = await readGrantKey(request, matchId);
            if (!grantKey) return socket.close(1008);
            if (grantKey !== connection.grantKey) return socket.close(1008);
            connection.lastSeen = performance.now();
            const runtime = findRuntime(matchId);
            if (!runtime) return socket.close(1008);
            if (identity(runtime) !== connection.runtimeIdentity) {
              closed(request);
              return socket.close(1011);
            }
            const command = packet(input);
            if (command?.operation === "search" && !connection.closed) {
              await handleSearch(socket, request, matchId, connection, grantKey, runtime, command);
              return;
            }
            if (command && command.operation !== "search" && !connection.closed) {
              await handleRoomCommand(
                socket,
                request,
                matchId,
                connection,
                grantKey,
                runtime,
                command
              );
              return;
            }
            if (!connection.closed) socket.send(denied);
          } catch {
            closed(request);
            // A storage or runtime exception is not a rejected action: no outcome was delivered.
            socket.close(1011);
          } finally {
            connection.busy = false;
            release();
          }
        })();
      },
      pong(socket) {
        const request = socket.data.request;
        const connection = connections.get(request);
        if (!connection?.tick || connection.closed) return;
        const release = takeCEEPrivateMatchLease(drain);
        if (!release) {
          if (!connection.busy) {
            closed(request);
            socket.close(1008);
          }
          return;
        }
        void (async () => {
          try {
            const matchId = matchFrom(request);
            if (!matchId || (await readGrantKey(request, matchId)) !== connection.grantKey) {
              closed(request);
              socket.close(1008);
            } else if (!holdsRuntime(matchId, connection)) {
              closed(request);
              socket.close(1011);
            } else if (!connection.closed) {
              connection.lastSeen = performance.now();
            }
          } catch {
            closed(request);
            socket.close(1008);
          } finally {
            release();
          }
        })();
      },
      close(socket) {
        closed(socket.data.request);
      },
    });
}
