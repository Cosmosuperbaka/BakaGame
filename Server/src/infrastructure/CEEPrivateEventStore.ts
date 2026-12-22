import {
  validEvent,
  type CEETournamentEventRecord,
  type EventStore,
  eventIdentifier,
} from "../domain/CEETournamentEvent";
import type { CEEPrivateMatchProvisionRecord } from "./CEEPrivateMatchProvisionStore";
import type { CEEPrivateMatchRuntimeStore } from "./CEEPrivateMatchRuntimeStore";
const eventKey = (id: string) => "@cee:event:" + id,
  linkKey = (id: string) => "@cee:link:" + id;
const encode = (id: string, body: object) => JSON.stringify({ version: 1, matchId: id, ...body });
export function makeCEEEventStore(
  store: CEEPrivateMatchRuntimeStore,
  readProvision: (id: string) => CEEPrivateMatchProvisionRecord | null,
  encodeProvision: (room: CEEPrivateMatchProvisionRecord) => string
): EventStore {
  const read = (id: string) => {
    if (!eventIdentifier(id)) return null;
    const row = store.read(eventKey(id));
    if (!row) return null;
    const body = JSON.parse(row.snapshotJson);
    if (
      !validEvent(body.event) ||
      body.event.eventId !== id ||
      body.event.revision + 1 !== row.revision ||
      row.generation !== 1
    )
      throw new Error("Invalid event record");
    return body.event;
  };
  const linked = (id: string) => {
    if (!eventIdentifier(id)) return null;
    const row = store.read(linkKey(id));
    if (!row) return null;
    const data = JSON.parse(row.snapshotJson);
    if (!eventIdentifier(data.eventId) || row.revision !== 1 || row.generation !== 1)
      throw new Error("Invalid room binding");
    return data.eventId as string;
  };
  const save = (e: CEETournamentEventRecord, expected: number) => {
    if (!validEvent(e) || e.revision !== expected + 1) return false;
    const current = read(e.eventId);
    if (!current || current.ownerUserId !== e.ownerUserId || current.revision !== expected)
      return false;
    return store.save(eventKey(e.eventId), {
      generation: 1,
      expectedRevision: expected + 1,
      snapshotJson: encode(eventKey(e.eventId), { event: e }),
    }).ok;
  };
  const insert = (e: CEETournamentEventRecord) => {
    if (!validEvent(e) || e.revision !== 0 || store.countProvisionEvents() >= 256) return false;
    return store.initialize(eventKey(e.eventId), encode(eventKey(e.eventId), { event: e })).ok;
  };
  const bind = (id: string, eid: string) => {
    if (!store.initialize(linkKey(id), encode(linkKey(id), { eventId: eid })).ok)
      throw new Error("Room binding conflict");
  };
  return {
    read,
    linked,
    list(actor) {
      return store
        .listProvisionEvents(actor)
        .map((k) => read(k.slice("@cee:event:".length))!)
        .filter(Boolean);
    },
    create: (e) => store.provisionTransaction(() => insert(e)),
    replace: (e, n) => store.provisionTransaction(() => save(e, n)),
    bindNew(e, expected, room) {
      return store.provisionTransaction(() => {
        if (
          !room.sealed ||
          room.revision !== 0 ||
          room.ownerUserId !== e.ownerUserId ||
          !e.rooms.some((r) => r.matchId === room.matchId) ||
          readProvision(room.matchId) ||
          linked(room.matchId)
        )
          return false;
        if (!save(e, expected)) return false;
        if (!store.initialize(room.matchId, encodeProvision(room)).ok)
          throw new Error("Room already exists");
        bind(room.matchId, e.eventId);
        return true;
      });
    },
    importLegacy(e, room) {
      return store.provisionTransaction(() => {
        const current = readProvision(room.matchId);
        if (
          !current?.sealed ||
          current.revision !== room.revision ||
          current.ownerUserId !== e.ownerUserId ||
          linked(room.matchId) ||
          e.rooms[0]?.matchId !== room.matchId ||
          !insert(e)
        )
          return false;
        bind(room.matchId, e.eventId);
        return true;
      });
    },
  };
}
