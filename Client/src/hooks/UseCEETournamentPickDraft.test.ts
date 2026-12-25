import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import type { CEETournamentPredictionView } from "@bakagame/shared";
import { useAccountStore } from "@/stores/UseAccountStore";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { STORY_PROFILE } from "@/stories/fixtures/Account";
import { NO_PICKS } from "@/lib/tournament/Betting";
import { useCEETournamentDraftNotice } from "./UseCEETournamentDraft";
import {
  useCEETournamentPickDraft,
  useCEETournamentPickSweep,
  useCEETournamentPickUnsaved,
} from "./UseCEETournamentPickDraft";

const CUP = "7KQ2MXWA";
const prediction = (status: CEETournamentPredictionView["status"] = "open") =>
  ({ id: "p1", status, options: [{ id: "a" }, { id: "b" }] }) as CEETournamentPredictionView;
const PICKED = { ...NO_PICKS, advance: ["a"] };
const open = () =>
  renderHook(
    ({ shown, saved }) => {
      useCEETournamentPickSweep(CUP, [shown]);
      return useCEETournamentPickDraft(CUP, shown, saved);
    },
    { initialProps: { shown: prediction(), saved: NO_PICKS } }
  );
const unsaved = () => renderHook(() => useCEETournamentPickUnsaved(CUP)).result.current;

beforeEach(() => useCEETournamentDraftStore.setState({ drafts: {} }));

it("没保存就离开，回来还在；存好了就放下", () => {
  const first = open();
  act(() => first.result.current.edit(PICKED));
  expect(first.result.current).toMatchObject({ picks: PICKED, dirty: true });
  first.unmount();
  expect(unsaved()).toBe(true);
  const again = open();
  expect(again.result.current).toMatchObject({ picks: PICKED, dirty: true });
  again.rerender({ shown: prediction(), saved: PICKED });
  expect(again.result.current.dirty).toBe(false);
  expect(unsaved()).toBe(false);
});

it("截止后照已经保存的显示，没保存的那份清掉", () => {
  const { result, rerender } = open();
  act(() => result.current.edit(PICKED));
  rerender({ shown: prediction("closed"), saved: NO_PICKS });
  expect(result.current.picks).toEqual(NO_PICKS);
  expect(unsaved()).toBe(false);
});

it("别的赛事不受影响，换了账号就丢掉", () => {
  const signIn = (id: string) =>
    act(() => useAccountStore.setState({ status: "signedIn", profile: { ...STORY_PROFILE, id } }));
  signIn("one");
  const { result, unmount } = open();
  act(() => result.current.edit(PICKED));
  unmount();
  expect(renderHook(() => useCEETournamentPickUnsaved("OTHERCUP")).result.current).toBe(false);
  expect(unsaved()).toBe(true);
  signIn("two");
  expect(unsaved()).toBe(false);
  expect(open().result.current.dirty).toBe(false);
});

it("离开赛事页时说一声竞猜还没保存", () => {
  const showToast = vi.fn();
  const original = useCEEStore.getState().showToast;
  useCEEStore.setState({ showToast });
  const { result } = open();
  const notice = renderHook(() => useCEETournamentDraftNotice(CUP));
  act(() => result.current.edit(PICKED));
  notice.unmount();
  expect(showToast).toHaveBeenCalledWith(expect.stringContaining("竞猜的选择还没保存"), "info");
  useCEEStore.setState({ showToast: original });
});
