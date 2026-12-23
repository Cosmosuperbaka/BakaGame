/**
 * 查询缓存：键 → 最近一次读到的结果。
 *
 * 只认键与取数函数，不知道取的是什么，也不认识账号；什么时候该清空由使用方决定（见 `lib/AdminQueries`）。
 * 后台入口要在首屏就能预取，这份代码在首屏包里：保持零依赖，也不往里加只有某个页面用得到的东西。
 */
export interface Query<T> {
  /** 用「/」分段；失效按整段前缀匹配，`users/list` 不会误伤 `users/listing`。 */
  readonly key: string;
  readonly fetch: () => Promise<T>;
  /** 读到之后多久算旧。旧数据照样先显示，只是再次用到时会在后台重取。 */
  readonly staleMs: number;
}

/** 一条结果的快照。没变化时永远是同一个对象，变化时整体换新，供 `useSyncExternalStore` 直接比较引用。 */
export interface QuerySnapshot<T> {
  /** 最近一次成功的结果；重取期间与重取失败后都保留。 */
  readonly data: T | null;
  /** 最近一次请求的失败原因；重新请求时清掉。 */
  readonly error: unknown;
  /** `data` 的读取时刻，没读到过为 0。 */
  readonly updatedAt: number;
  readonly fetching: boolean;
  /** 有写操作让 `data` 变旧、新结果还没到；与「放久了」不是一回事。 */
  readonly outdated: boolean;
}

interface Entry {
  snapshot: QuerySnapshot<unknown>;
  listeners: Set<() => void>;
  fetch: () => Promise<unknown>;
  /** 在途请求；换成别的或置空即作废，迟到的结果直接丢弃。 */
  request: Promise<void> | null;
  /** 请求在途时又有写操作：手上这份结果可能读在写之前，回来后要再取一次。 */
  again: boolean;
}

export const QUERY_CACHE_LIMIT = 80;

const EMPTY: QuerySnapshot<never> = {
  data: null,
  error: null,
  updatedAt: 0,
  fetching: false,
  outdated: false,
};

/** 迭代顺序即最近使用的先后，淘汰从最久没用的开始。 */
const entries = new Map<string, Entry>();

const update = (entry: Entry, patch: Partial<QuerySnapshot<unknown>>): void => {
  entry.snapshot = { ...entry.snapshot, ...patch };
  for (const listener of entry.listeners) listener();
};

const discard = (key: string, entry: Entry): void => {
  entry.request = null;
  entries.delete(key);
};

const touch = (key: string): Entry => {
  const entry = entries.get(key) ?? {
    snapshot: EMPTY,
    listeners: new Set<() => void>(),
    fetch: () => Promise.reject(new Error("还没有取数函数")),
    request: null,
    again: false,
  };
  entries.delete(key);
  entries.set(key, entry);
  for (const [other, candidate] of entries) {
    if (entries.size <= QUERY_CACHE_LIMIT) break;
    if (candidate !== entry && !candidate.listeners.size) discard(other, candidate);
  }
  return entry;
};

const run = (key: string, entry: Entry): Promise<void> => {
  // 取数函数同步抛错也走失败分支。
  const request: Promise<void> = new Promise((resolve) => resolve(entry.fetch())).then(
    (data) => settle(key, entry, request, { data, updatedAt: Date.now() }),
    (cause: unknown) => settle(key, entry, request, { error: cause ?? new Error("读取失败") })
  );
  entry.request = request;
  entry.again = false;
  update(entry, { fetching: true, error: null });
  return request;
};

const settle = (
  key: string,
  entry: Entry,
  request: Promise<void>,
  outcome: Pick<QuerySnapshot<unknown>, "data" | "updatedAt"> | { error: unknown }
): void => {
  if (entry.request !== request) return;
  entry.request = null;
  const { again, snapshot } = entry;
  const watched = entry.listeners.size > 0;
  let patch: Partial<QuerySnapshot<unknown>> = {};
  if ("data" in outcome) {
    // 写操作之前读到的结果：手上有数据就不拿它盖（可能刚写进了回执），一片空白时先顶一下。
    if (!again || snapshot.data === null) patch = { ...outcome, outdated: again };
  } else if (watched && !again) {
    // 没人在看的失败不留痕：预取失败后真正打开时照常重新请求，而不是先看到一条旧错误。
    patch = outcome;
  }
  update(entry, { ...patch, fetching: false });
  if (again && watched) void run(key, entry);
  else if (!watched && entry.snapshot.data === null) discard(key, entry);
};

export const readQuery = <T>(key: string): QuerySnapshot<T> =>
  (entries.get(key)?.snapshot ?? EMPTY) as QuerySnapshot<T>;

export function subscribeQuery(key: string, listener: () => void): () => void {
  const entry = touch(key);
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
    if (!entry.listeners.size && !entry.request && entry.snapshot.data === null)
      discard(key, entry);
  };
}

/** 没有、放久了、上次失败或被写操作标旧时去取；同键在途只有一个请求。返回的 Promise 只表示落定，从不拒绝。 */
export function ensureQuery<T>(query: Query<T>): Promise<void> {
  const entry = touch(query.key);
  entry.fetch = query.fetch;
  if (entry.request) return entry.request;
  const { data, error, updatedAt, outdated } = entry.snapshot;
  const fresh =
    data !== null && error === null && !outdated && Date.now() - updatedAt < query.staleMs;
  return fresh ? Promise.resolve() : run(query.key, entry);
}

/** 不管新旧都再取一次（刷新按钮、重试）；已有请求在途时就用那一个。 */
export function refreshQuery(key: string): void {
  const entry = entries.get(key);
  if (entry && !entry.request) void run(key, entry);
}

/** 写操作之后按前缀失效：正在被看着的立刻重取，其余标旧、下次用到再取。 */
export function invalidateQueries(prefixes: readonly string[]): void {
  for (const [key, entry] of [...entries]) {
    if (!prefixes.some((prefix) => key === prefix || key.startsWith(`${prefix}/`))) continue;
    update(entry, { outdated: true });
    if (entry.request) entry.again = true;
    else if (entry.listeners.size) void run(key, entry);
  }
}

/** 写操作的回执已经带回最新内容时直接写进缓存，不必为它再发请求；没读过的键不凭空造一条。 */
export function writeQuery<T>(key: string, next: (data: T) => T): void {
  const entry = entries.get(key);
  if (!entry || entry.snapshot.data === null) return;
  if (entry.request) entry.again = true;
  update(entry, {
    data: next(entry.snapshot.data as T),
    error: null,
    updatedAt: Date.now(),
    outdated: false,
  });
}

/** 丢掉一份再也用不上的结果，下次用到当没读过；正有人看着的不动。 */
export function dropQuery(key: string): void {
  const entry = entries.get(key);
  if (entry && !entry.listeners.size) discard(key, entry);
}

/** 全部清空，在途结果一并作废。还有人订阅的键回到「没读过」，由订阅方决定要不要再取。 */
export function clearQueries(): void {
  for (const [key, entry] of [...entries]) {
    if (!entry.listeners.size) {
      discard(key, entry);
      continue;
    }
    entry.request = null;
    entry.again = false;
    update(entry, EMPTY);
  }
}
