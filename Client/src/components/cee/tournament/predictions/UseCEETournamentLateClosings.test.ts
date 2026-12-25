import { renderHook } from "@testing-library/react";
import { expect, it } from "vitest";
import type { CEETournamentPredictionView } from "@bakagame/shared";
import { useCEETournamentLateClosings } from "./UseCEETournamentLateClosings";

const MINUTE = 60_000;
const entry = (id: string, status: CEETournamentPredictionView["status"]) =>
  ({ id, status }) as CEETournamentPredictionView;
const open = (predictions: CEETournamentPredictionView[]) =>
  renderHook(
    (props: { predictions: CEETournamentPredictionView[]; now: number }) => [
      ...useCEETournamentLateClosings(props.predictions, props.now),
    ],
    { initialProps: { predictions, now: 0 } }
  );

it("看着它截止的先留一会儿，打开时就截止的、已经有结果的不留", () => {
  const { result, rerender } = open([entry("看着", "open"), entry("早截止", "closed")]);
  expect(result.current).toEqual([]);
  const closed = [entry("看着", "closed"), entry("早截止", "closed")];
  rerender({ predictions: closed, now: MINUTE });
  expect(result.current).toEqual(["看着"]);
  rerender({ predictions: closed, now: 20 * MINUTE });
  expect(result.current).toEqual([]);
  rerender({ predictions: [entry("看着", "settled")], now: 2 * MINUTE });
  expect(result.current).toEqual([]);
});
