/** 角色未猜中时，部分命中表示与答案演过同一部作品。 */
export function ceeGuessResultLabel(correct: boolean, partial: boolean): string {
  return correct ? "猜中" : partial ? "命中共同作品" : "未命中";
}
