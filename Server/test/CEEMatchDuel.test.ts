import { expect, test } from "bun:test";
import {
  createCEEMatchDuel,
  getCEEDuelScore,
  settleCEEDuelQuestion,
} from "../src/domain/CEEMatchDuel";

test("regulation scores don't stack, same-series doesn't clinch, and a later exact clinches", () => {
  const start = createCEEMatchDuel({ matchPoint: 3 });
  const atPoint = settleCEEDuelQuestion(start, 1, ["exact", "series"]);
  expect(atPoint.state.regulation).toEqual([3, 1]);
  expect(atPoint.state.winner).toBeNull();
  const stillAtPoint = settleCEEDuelQuestion(atPoint.state, 2, ["series", "miss"]);
  expect(stillAtPoint.state.winner).toBeNull();
  expect(settleCEEDuelQuestion(stillAtPoint.state, 3, ["exact", "miss"]).state.winner).toBe(0);
  expect(() => settleCEEDuelQuestion(atPoint.state, 1, ["exact", "series"])).toThrow();
});

test("both qualifying takes precedence and a tied race keeps going until a sole leader", () => {
  const start = createCEEMatchDuel({ matchPoint: 3, overtime: { mode: "race", target: 1 } });
  const one = settleCEEDuelQuestion(start, 1, ["exact", "miss"]);
  const overtime = settleCEEDuelQuestion(one.state, 2, ["exact", "exact"]);
  expect(overtime.resetBP).toBe(true);
  expect(overtime.state.phase).toBe("overtime");
  const tied = settleCEEDuelQuestion(overtime.state, 3, ["exact", "exact"]);
  expect(tied.resetBP).toBe(false);
  expect(tied.state.overtimeTotal).toEqual([1, 1]);
  expect(tied.state.winner).toBeNull();
  expect(settleCEEDuelQuestion(tied.state, 4, ["series", "exact"]).state.winner).toBe(1);
});

test("CS unresolved questions are not credited; 3–3 starts another block and display accumulates", () => {
  let state = settleCEEDuelQuestion(
    createCEEMatchDuel({ matchPoint: 3, overtime: { mode: "cs" } }),
    1,
    ["exact", "exact"]
  ).state;
  state = settleCEEDuelQuestion(state, 2, ["exact", "exact"]).state;
  expect(state.csBlock).toEqual([0, 0]);
  for (let i = 0; i < 6; i += 1) {
    const result = settleCEEDuelQuestion(
      state,
      i + 3,
      i % 2 === 0 ? ["exact", "miss"] : ["series", "exact"]
    );
    expect(result.resetBP).toBe(false);
    state = result.state;
  }
  expect(state.csBlock).toEqual([0, 0]);
  expect(state.overtimeBlock).toBe(2);
  expect(getCEEDuelScore(state)).toEqual([6, 6]);
  for (let i = 0; i < 4; i += 1)
    state = settleCEEDuelQuestion(state, i + 9, ["exact", "miss"]).state;
  expect(state.winner).toBe(0);
  expect(getCEEDuelScore(state)).toEqual([10, 6]);
});

test("entering either overtime style can explicitly keep BP without changing scoring", () => {
  for (const overtime of [{ mode: "race", target: 4 }, { mode: "cs" }] as const) {
    for (const flag of [undefined, false, true]) {
      let duel = createCEEMatchDuel({
        matchPoint: 1,
        overtime,
        ...(flag === undefined ? {} : { resetBPOnOvertime: flag }),
      });
      expect(duel.rules.resetBPOnOvertime).toBe(flag ?? true);
      const boundary = settleCEEDuelQuestion(duel, 1, ["exact", "exact"]);
      expect(boundary.resetBP).toBe(flag ?? true);
      expect(boundary.state.regulation).toEqual([3, 3]);
      duel = boundary.state;
      for (let i = 0; i < 6; i++) {
        const next = settleCEEDuelQuestion(
          duel,
          2 + i,
          i % 2 === 0 ? ["exact", "miss"] : ["miss", "exact"]
        );
        expect(next.resetBP).toBe(false);
        duel = next.state;
      }
      if (overtime.mode === "cs") {
        expect(duel.overtimeBlock).toBe(2);
        expect(getCEEDuelScore(duel)).toEqual([6, 6]);
      }
    }
  }
});
