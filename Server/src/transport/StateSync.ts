import { compare } from "fast-json-patch";
import { CEE_LOBBY_ROOMS_EVENT, CEE_STATE_EVENTS } from "../shared/CEE";
import { CEE_RANKED_STATE_EVENT } from "../shared/CEERanked";
import {
  CEE_TOURNAMENT_LOBBY_EVENT,
  CEE_TOURNAMENT_MATCH_EVENT,
  CEE_TOURNAMENT_PREDICTIONS_EVENT,
  CEE_TOURNAMENT_SELF_EVENT,
  CEE_TOURNAMENT_STATE_EVENT,
  CEE_TOURNAMENT_STATS_EVENT,
  CEE_TOURNAMENT_WALLET_EVENT,
} from "../shared/CEETournament";
import type { EventPacket, StatePatchOperation, StateSyncPayload } from "../shared/Index";
import { SONGUESSR_LOBBY_ROOMS_EVENT } from "../shared/SonGuessr";
import { WHOISFAKER_LOBBY_ROOMS_EVENT } from "../shared/WhoIsFaker";
import { isRecord } from "../shared/Json";

export const STATE_FULL_SYNC_INTERVAL_MS = 60_000;
/**
 * 赛事的几条由成批观众同时看着，一处改动又同时发给所有人：照上面的周期校准，大家的整份会挤在同一秒，
 * 把源站出口占满，别的房间也跟着卡。链路有序可靠，断过差量链时本来就从整份重新开始，周期校准只是兜底，
 * 所以放长，并在这个范围里给每条连接随机错开。
 */
export const CROWD_FULL_SYNC_INTERVAL_MS = { min: 10 * 60_000, max: 20 * 60_000 } as const;
export const STATE_MAX_PATCHES_BEFORE_FULL = 1_024;
export const STATE_PATCH_TO_FULL_RATIO = 0.82;
/** 单条连接攒着没发出去的状态字节超过这个水位就先丢状态帧：慢客户端不该把整台进程的内存吃穿。 */
export const STATE_BACKLOG_SHED_BYTES = 128 * 1024;
/** 回落到这个水位以下才恢复；补丁链已经断过，恢复后的第一份一定是全量。 */
export const STATE_BACKLOG_RESUME_BYTES = 32 * 1024;

const CROWD_EVENTS: ReadonlySet<string> = new Set([
  CEE_TOURNAMENT_LOBBY_EVENT,
  CEE_TOURNAMENT_STATE_EVENT,
  CEE_TOURNAMENT_SELF_EVENT,
  CEE_TOURNAMENT_MATCH_EVENT,
  CEE_TOURNAMENT_STATS_EVENT,
  CEE_TOURNAMENT_PREDICTIONS_EVENT,
  CEE_TOURNAMENT_WALLET_EVENT,
]);

const STATE_EVENTS = new Set([
  "room.snapshot",
  "game.privateState",
  "song.room.snapshot",
  "song.game.privateState",
  ...CEE_STATE_EVENTS,
  CEE_RANKED_STATE_EVENT,
  ...CROWD_EVENTS,
]);

/**
 * 全量刷新帧：每一帧都自带完整视图，丢一帧由下一帧补回，因此和状态帧共用同一条积压水位。
 * 大厅列表是这一类里最贵的一条（一次房间变更 = 全部订阅者 × 整张表）；它不进 `STATE_EVENTS`，
 * 因为差量通道要为每条连接维护基线并按周期全量校准，而大厅订阅者可能一辈子只收一份列表。
 */
const FULL_REFRESH_EVENTS = new Set([
  WHOISFAKER_LOBBY_ROOMS_EVENT,
  SONGUESSR_LOBBY_ROOMS_EVENT,
  CEE_LOBBY_ROOMS_EVENT,
]);

/**
 * 这一帧属于哪条丢弃闸门？ACK、错误与聊天有去无回，丢了客户端就一直等，所以归为 `undefined`。
 * 两条可丢通道各自回滞：丢掉一份大厅列表不该让房间快照的差量链断掉、退回全量。
 */
const shedKindOf = (event: string): "state" | "refresh" | undefined =>
  STATE_EVENTS.has(event) ? "state" : FULL_REFRESH_EVENTS.has(event) ? "refresh" : undefined;

const isEventPacket = (value: unknown): value is EventPacket =>
  isRecord(value) && value.type === "event" && typeof value.event === "string";

// 状态快照都是 JSON 纯数据（同一棵树随后就会被 JSON.stringify 发出去）。
// structuredClone 要为 Date/Map/原型链这些用不上的能力付全套成本，而这一步在每个房间的
// 每次发布上都要付一次，所以手写只覆盖 JSON 可表达形态的拷贝。
const copyJsonValue = (value: unknown): unknown => {
  if (Array.isArray(value)) {
    const list = new Array<unknown>(value.length);
    for (let index = 0; index < value.length; index++) list[index] = copyJsonValue(value[index]);
    return list;
  }
  if (value && typeof value === "object") {
    const source = value as Record<string, unknown>;
    const copy: Record<string, unknown> = {};
    for (const key in source) {
      const item = source[key];
      // JSON.stringify 同样跳过 undefined 的键，基线要和发出去的字节一致。
      if (item !== undefined) copy[key] = copyJsonValue(item);
    }
    return copy;
  }
  return value;
};

const sameScalar = (left: unknown, right: unknown) => Object.is(left, right);

const sameJsonValue = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    for (let index = 0; index < left.length; index++)
      if (!sameJsonValue(left[index], right[index])) return false;
    return true;
  }
  if (left && right && typeof left === "object" && typeof right === "object") {
    const source = left as Record<string, unknown>;
    const target = right as Record<string, unknown>;
    const keys = Object.keys(source);
    if (keys.length !== Object.keys(target).length) return false;
    for (const key of keys)
      if (!(key in target) || !sameJsonValue(source[key], target[key])) return false;
    return true;
  }
  return false;
};

// 只用来比较「补丁有没有接近全量」，不需要精确字节，所以不真的序列化。
const numberLength = (value: number): number => {
  if (!Number.isFinite(value)) return 9;
  if (!Number.isInteger(value)) return String(value).length;
  const magnitude = value < 0 ? -value : value;
  if (magnitude < 10) return 1;
  if (magnitude < 1_000) return 3;
  if (magnitude < 1_000_000) return 6;
  if (magnitude < 1_000_000_000) return 9;
  if (magnitude < 1e12) return 12;
  if (magnitude < 1e15) return 15;
  return 18;
};

const estimateSerializedLength = (value: unknown): number => {
  if (value === null || value === undefined) return 4;
  if (typeof value === "string") return value.length + 2;
  if (typeof value === "number") return numberLength(value);
  if (typeof value === "boolean") return value ? 4 : 5;
  if (Array.isArray(value)) {
    let total = 2;
    for (const item of value) total += estimateSerializedLength(item) + 1;
    return total;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    let total = 2;
    for (const key in record) {
      const item = record[key];
      if (item === undefined) continue;
      total += key.length + 3 + estimateSerializedLength(item);
    }
    return total;
  }
  return 4;
};

/**
 * 滑动窗口数组的补丁。
 *
 * `room.chat` 这类「装到 CHAT_LIMIT 就挤掉最旧一条」的数组，通用差分按同下标对齐：一条新消息
 * 要把窗口里每个元素的每个字段都 replace 一次，产出的补丁比整份快照还大 —— 于是「补丁接近
 * 全量」那条规则把它退回整份重发，每房间每个成员各付一次。认出「头部挤掉若干个、尾部追加
 * 若干个」这个形状后，同样的改动只要 drop+append 个操作。
 */
const WINDOW_PROBE_BUDGET = 96;
const WINDOW_MAX_REWRITE = 8;
/** 影子标记：换成同一个引用，通用差分就不会再碰这段子树。 */
const SHADOWED_ARRAY: Record<string, never> = {};

const windowShiftOperations = (
  path: string,
  previous: unknown[],
  next: unknown[],
  probe: { budget: number }
): StatePatchOperation[] | undefined => {
  // 只认「头部挤掉至少一个、尾部追加至少一个、中间仍有重叠」的滑动窗口形状：
  // 其余形状（纯追加、原地改一条、整体缩短）通用差分本来就更准，不该被这里接管。
  for (let drop = 1; drop <= Math.min(previous.length - 1, WINDOW_MAX_REWRITE); drop++) {
    const keep = previous.length - drop;
    if (keep < 1) continue;
    const appended = next.length - keep;
    if (appended < 1 || appended > WINDOW_MAX_REWRITE) continue;
    let aligned = true;
    for (let index = 0; index < keep; index++) {
      if (--probe.budget < 0) return undefined;
      if (!sameJsonValue(previous[drop + index]!, next[index]!)) {
        aligned = false;
        break;
      }
    }
    if (!aligned) continue;
    const operations: StatePatchOperation[] = [];
    for (let removed = 0; removed < drop; removed++)
      operations.push({ op: "remove", path: `${path}/0` });
    for (let added = 0; added < appended; added++)
      operations.push({ op: "add", path: `${path}/${keep + added}`, value: next[keep + added] });
    return operations;
  }
  return undefined;
};

/** 只探查顶层数组和赛事聊天的消息列表，所有窗口共用一次探查预算。 */
const patchWindowedArrays = (
  previous: Record<string, unknown>,
  next: Record<string, unknown>
): StatePatchOperation[] | undefined => {
  const operations: StatePatchOperation[] = [];
  let shadow: { previous: Record<string, unknown>; next: Record<string, unknown> } | undefined;
  const probe = { budget: WINDOW_PROBE_BUDGET };
  for (const key of Object.keys(previous)) {
    const from = previous[key];
    const to = next[key];
    const chat = key === "chat" && isRecord(from) && isRecord(to);
    const before = chat ? from.messages : from;
    const after = chat ? to.messages : to;
    if (!Array.isArray(before) || !Array.isArray(after)) continue;
    // 长度没变、末条也一样，就不可能既是挤出又是追加：留给通用差分，别把比较预算花光。
    if (
      before.length === after.length &&
      sameJsonValue(before[before.length - 1] ?? null, after[after.length - 1] ?? null)
    )
      continue;
    const path = chat ? "/chat/messages" : `/${key}`;
    const shifted = windowShiftOperations(path, before, after, probe);
    if (!shifted || shifted.length === 0) continue;
    operations.push(...shifted);
    // 只遮住已经处理的数组，频道、权限和其他字段仍交给通用差分。
    shadow ??= { previous: { ...previous }, next: { ...next } };
    shadow.previous[key] = chat ? { ...from, messages: SHADOWED_ARRAY } : SHADOWED_ARRAY;
    shadow.next[key] = chat ? { ...to, messages: SHADOWED_ARRAY } : SHADOWED_ARRAY;
  }
  if (!shadow) return;
  return [...(compare(shadow.previous, shadow.next) as StatePatchOperation[]), ...operations];
};

/**
 * 测试缝：一份快照每轮只该准备一次，视图复用测试数的就是这里的调用次数。
 * 生产路径只读它，不要改写。
 */
export const preparedStateClone = { clone: copyJsonValue };

interface PreparedState {
  state: unknown;
  stateLength: number;
  patchesByPrevious: WeakMap<object, StatePatchOperation[]>;
  /** 全量帧里的状态子树文本：同一份快照发给房内所有连接，只序列化一次。 */
  stateJson?: string;
}

// 同一组补丁操作发给所有基线相同的连接：序列化文本按操作数组的引用共享。
const operationsJsonCache = new WeakMap<StatePatchOperation[], string>();

const operationsJson = (operations: StatePatchOperation[]): string => {
  let json = operationsJsonCache.get(operations);
  if (json === undefined) {
    json = JSON.stringify(operations);
    operationsJsonCache.set(operations, json);
  }
  return json;
};

const stateJsonOf = (prepared: PreparedState): string =>
  (prepared.stateJson ??= JSON.stringify(prepared.state));

/** 事件信封里除 `payload` 之外的部分：同一个事件对象发给多条连接时只序列化一次。 */
// 占位值带控制字符（写成转义，源码里不留不可见字符）：事件名与信封里别的字段都不可能与它重合。
const ENVELOPE_MARK = "\u0001state\u0001";
const envelopeCache = new WeakMap<object, { head: string; tail: string }>();

const envelopeOf = (packet: EventPacket): { head: string; tail: string } => {
  let envelope = envelopeCache.get(packet);
  if (!envelope) {
    const text = JSON.stringify({ ...packet, payload: ENVELOPE_MARK });
    const at = text.lastIndexOf(JSON.stringify(ENVELOPE_MARK));
    envelope = {
      head: text.slice(0, at),
      tail: text.slice(at + JSON.stringify(ENVELOPE_MARK).length),
    };
    envelopeCache.set(packet, envelope);
  }
  return envelope;
};

// 同一次公共快照会传给房内所有连接；克隆与深比较只做一次。
const preparedStates = new WeakMap<object, PreparedState>();

const prepareState = (value: unknown): PreparedState => {
  if (value && typeof value === "object") {
    const cached = preparedStates.get(value);
    if (cached) return cached;
    const state = preparedStateClone.clone(value);
    const prepared = {
      state,
      stateLength: estimateSerializedLength(state),
      patchesByPrevious: new WeakMap<object, StatePatchOperation[]>(),
    };
    preparedStates.set(value, prepared);
    return prepared;
  }
  const state = preparedStateClone.clone(value);
  return {
    state,
    stateLength: estimateSerializedLength(state),
    patchesByPrevious: new WeakMap<object, StatePatchOperation[]>(),
  };
};

export function buildStatePatch(previous: unknown, next: unknown): StatePatchOperation[] {
  if (sameScalar(previous, next)) return [];

  if (
    previous !== null &&
    typeof previous === "object" &&
    next !== null &&
    typeof next === "object"
  ) {
    if (isRecord(previous) && isRecord(next)) {
      const windowed = patchWindowedArrays(previous, next);
      if (windowed) return windowed;
    }
    return compare(previous as object, next as object) as StatePatchOperation[];
  }

  return [{ op: "replace", path: "", value: next }];
}

interface ChannelState {
  revision: number;
  changesSinceFull: number;
  /** 到这个时刻该校准一次整份。 */
  fullDueAt: number;
  state: unknown;
}

export interface StateSyncEncoderOptions {
  now?: () => number;
  fullSyncIntervalMs?: number;
  random?: () => number;
}

export interface StateSyncEncodeOptions {
  /** housekeeping 校准调用允许在状态未变化时重发当前全量。 */
  calibration?: boolean;
}

type EncodeStep =
  | { kind: "raw"; packet: unknown }
  | {
      kind: "state";
      packet: EventPacket;
      sync: StateSyncPayload<unknown>;
      prepared: PreparedState;
    };

export class StateSyncEncoder {
  private readonly channels = new Map<string, ChannelState>();
  private readonly now: () => number;
  private readonly fullSyncIntervalMs: number;
  private readonly random: () => number;

  constructor(options: StateSyncEncoderOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.fullSyncIntervalMs = options.fullSyncIntervalMs ?? STATE_FULL_SYNC_INTERVAL_MS;
    this.random = options.random ?? Math.random;
  }

  private nextFullAt(event: string, now: number): number {
    if (!CROWD_EVENTS.has(event)) return now + this.fullSyncIntervalMs;
    const { min, max } = CROWD_FULL_SYNC_INTERVAL_MS;
    return now + min + this.random() * (max - min);
  }

  reset(events?: readonly string[]): void {
    if (!events) return this.channels.clear();
    for (const event of events) this.channels.delete(event);
  }

  /**
   * 状态帧直接产出文本。`revision` / `baseRevision` 按连接独立计数，整帧不能共享，
   * 但状态子树与补丁操作是同一份，序列化一次后按连接拼接，字节与逐连接序列化相同。
   * 其余事件原样透传，由发送方各自序列化。
   */
  encode(payload: unknown, options: StateSyncEncodeOptions = {}): unknown[] {
    return this.plan(payload, options).map((step) => {
      if (step.kind === "raw") return step.packet;
      const { head, tail } = envelopeOf(step.packet);
      const { sync, prepared } = step;
      const body =
        sync.mode === "full"
          ? `{"mode":"full","revision":${sync.revision},"state":${stateJsonOf(prepared)}}`
          : `{"mode":"patch","baseRevision":${sync.baseRevision},"revision":${sync.revision},"operations":${operationsJson(sync.operations)}}`;
      return head + body + tail;
    });
  }

  private plan(payload: unknown, options: StateSyncEncodeOptions): EncodeStep[] {
    if (!isEventPacket(payload) || !STATE_EVENTS.has(payload.event))
      return [{ kind: "raw", packet: payload }];

    const previous = this.channels.get(payload.event);
    const prepared = prepareState(payload.payload);
    const nextState = prepared.state;
    const now = this.now();
    if (!previous) {
      const sync: StateSyncPayload<unknown> = {
        mode: "full",
        revision: 1,
        state: nextState,
      };
      this.channels.set(payload.event, {
        revision: 1,
        changesSinceFull: 0,
        fullDueAt: this.nextFullAt(payload.event, now),
        state: nextState,
      });
      return [{ kind: "state", packet: payload, sync, prepared }];
    }

    let operations: StatePatchOperation[] | undefined;
    if (previous.state && typeof previous.state === "object") {
      operations = prepared.patchesByPrevious.get(previous.state);
      if (!operations) {
        operations = buildStatePatch(previous.state, nextState);
        prepared.patchesByPrevious.set(previous.state, operations);
      }
    } else {
      operations = buildStatePatch(previous.state, nextState);
    }
    if (operations.length === 0) {
      if (!options.calibration || now < previous.fullDueAt) return [];

      this.channels.set(payload.event, {
        ...previous,
        changesSinceFull: 0,
        fullDueAt: this.nextFullAt(payload.event, now),
      });
      return [
        {
          kind: "state",
          packet: payload,
          sync: {
            mode: "full",
            revision: previous.revision,
            state: nextState,
          } satisfies StateSyncPayload<unknown>,
          prepared,
        },
      ];
    }

    const revision = previous.revision + 1;
    const patch: StateSyncPayload<unknown> = {
      mode: "patch",
      baseRevision: previous.revision,
      revision,
      operations,
    };
    const full: StateSyncPayload<unknown> = {
      mode: "full",
      revision,
      state: nextState,
    };
    const shouldSendFull =
      now >= previous.fullDueAt ||
      previous.changesSinceFull + 1 >= STATE_MAX_PATCHES_BEFORE_FULL ||
      estimateSerializedLength(operations) >= prepared.stateLength * STATE_PATCH_TO_FULL_RATIO;

    this.channels.set(payload.event, {
      revision,
      changesSinceFull: shouldSendFull ? 0 : previous.changesSinceFull + 1,
      fullDueAt: shouldSendFull ? this.nextFullAt(payload.event, now) : previous.fullDueAt,
      state: nextState,
    });

    return [{ kind: "state", packet: payload, sync: shouldSendFull ? full : patch, prepared }];
  }
}

export function createStateSyncSender(
  send: (payload: unknown) => void,
  measureBacklog?: () => number
) {
  const encoder = new StateSyncEncoder();
  const shedding = { state: false, refresh: false };
  /**
   * 只 gate 可丢弃帧：ACK、错误与聊天都是有去无回的业务消息，丢了客户端就一直等。
   * 状态帧可以丢——恢复后第一份是全量，客户端拿到的永远是完整视图。
   */
  const accepts = (payload: unknown): boolean => {
    if (!measureBacklog) return true;
    if (!isEventPacket(payload)) return true;
    // 赛事撤销订阅后没有下一次巡检能补发 null。仍走编码器去重，也不提前解除其他状态的积压。
    if (payload.payload === null && CROWD_EVENTS.has(payload.event)) return true;
    const kind = shedKindOf(payload.event);
    if (!kind) return true;
    if (shedding[kind]) {
      if (measureBacklog() > STATE_BACKLOG_RESUME_BYTES) return false;
      shedding[kind] = false;
      // 只有断过差量链才需要重置基线；全量刷新帧不带基线，恢复它不该让快照退回全量。
      if (kind === "state") encoder.reset();
      return true;
    }
    if (measureBacklog() <= STATE_BACKLOG_SHED_BYTES) return true;
    shedding[kind] = true;
    return false;
  };
  const emit = (payload: unknown, options: StateSyncEncodeOptions): void => {
    if (!accepts(payload)) return;
    for (const encoded of encoder.encode(payload, options)) send(encoded);
  };
  return {
    send: (payload: unknown): void => {
      emit(payload, {});
    },
    calibrate: (payload: unknown): void => {
      emit(payload, { calibration: true });
    },
    reset: (events?: readonly string[]): void => {
      shedding.state = false;
      shedding.refresh = false;
      encoder.reset(events);
    },
  };
}
