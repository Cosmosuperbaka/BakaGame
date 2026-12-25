// ==================== 赛事：跨题作品 BP ====================
// 每个参赛方各记一本：一题正常结算后，本方这题猜过的作品系列才锁上；作废的题不锁。
// 已锁系列之后再猜仍算一次机会，但不给线索也不计同系列分；答案本身随时可以猜中。

export interface CEETournamentBans {
  readonly locked: Readonly<Record<string, readonly string[]>>;
  readonly settledSinceReset: number;
}

export const createCEETournamentBans = (entrantIds: readonly string[]): CEETournamentBans => ({
  locked: Object.fromEntries(entrantIds.map((entrantId) => [entrantId, []])),
  settledSinceReset: 0,
});

/** 查不到系列的角色永远不会被锁：资料缺口不该由选手承担。 */
export const isCEETournamentBanned = (
  bans: CEETournamentBans,
  entrantId: string,
  franchise: string | null
): boolean => franchise !== null && Boolean(bans.locked[entrantId]?.includes(franchise));

/**
 * 一题结算后的账。`reset` 是进加时触发的清空，与到数自动清空同时发生只算一次；
 * 清空时本题猜过的也不锁，下一题从头开始。
 */
export function settleCEETournamentBans(
  bans: CEETournamentBans,
  guessed: ReadonlyMap<string, readonly string[]>,
  options: { resetEvery: number | null; reset: boolean }
): CEETournamentBans {
  const settled = bans.settledSinceReset + 1;
  if (options.reset || settled === options.resetEvery)
    return createCEETournamentBans(Object.keys(bans.locked));
  return {
    settledSinceReset: settled,
    locked: Object.fromEntries(
      Object.entries(bans.locked).map(([entrantId, locked]) => [
        entrantId,
        [...new Set([...locked, ...(guessed.get(entrantId) ?? [])])],
      ])
    ),
  };
}
