import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, expect, it } from "vitest";
import type { CEETournamentCoin } from "@bakagame/shared";
import { useSeenCoin } from "./UseSeenCoin";

const CUP = "7KQ2MXWA";
const visit = (coin: CEETournamentCoin | null, id = CUP) =>
  renderHook(({ held }) => useSeenCoin(id, held), { initialProps: { held: coin } });

beforeEach(() => localStorage.clear());

it("不在这一页时升的级：先给上次那一枚，下一刻换成新的；再来就直接是新的", async () => {
  visit("bronze").unmount();
  const back = visit("gold");
  expect(back.result.current).toBe("bronze");
  await waitFor(() => expect(back.result.current).toBe("gold"));
  back.unmount();
  expect(visit("gold").result.current).toBe("gold");
});

it("正看着时升的级当场就换", () => {
  const page = visit("bronze");
  page.rerender({ held: "silver" });
  expect(page.result.current).toBe("silver");
});

it("头一次来、别的赛事、改判后降了级，都直接是眼下这一枚", () => {
  expect(visit("gold").result.current).toBe("gold");
  expect(visit("silver", "OTHERCUP").result.current).toBe("silver");
  expect(visit("silver").result.current).toBe("silver");
  expect(visit(null).result.current).toBeNull();
});
