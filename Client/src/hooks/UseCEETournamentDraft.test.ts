import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useAccountStore } from "@/stores/UseAccountStore";
import { useCEEStore } from "@/stores/UseCEEStore";
import { useCEETournamentDraftStore } from "@/stores/UseCEETournamentDraftStore";
import { STORY_PROFILE } from "@/stories/fixtures/Account";
import { deferred } from "@/test/Deferred";
import { useCEETournamentDraft, useCEETournamentDraftNotice } from "./UseCEETournamentDraft";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

const CUP = "7KQ2MXWA";
const open = (saved: string, latest: number) =>
  renderHook(
    (props: { saved: string; latest: number }) => {
      useCEETournamentDraftNotice(CUP);
      return useCEETournamentDraft(CUP, "format", props.saved, props.latest);
    },
    { initialProps: { saved, latest } }
  );
type DraftResult = ReturnType<typeof open>["result"];
const saveStages = (result: DraftResult, force?: true) =>
  result.current.form.submit("cee.tournament.stages", {
    tournamentId: CUP,
    revision: result.current.revision,
    stages: [],
    force,
  });
const store = async (result: DraftResult, force?: true) =>
  act(async () => {
    await saveStages(result, force);
  });
const loss = { draws: [], matchIds: ["first"] };
const forceRequired = { code: "FORCE_REQUIRED", details: loss };
const holdSave = (result: DraftResult) => {
  const reply = deferred<object>();
  send.mockReturnValueOnce(reply.promise);
  act(() => {
    void saveStages(result);
  });
  return {
    accept: () => act(async () => reply.resolve({})),
    preview: () => act(async () => reply.reject(forceRequired)),
    refuse: () =>
      act(async () => reply.reject({ code: "TOURNAMENT_CHANGED", message: "别处先改过" })),
  };
};

describe("管理页上一直开着的草稿", () => {
  beforeEach(() => {
    send.mockReset();
    useCEETournamentDraftStore.setState({ drafts: {} });
  });

  it("没动过时跟着推送走；动了第一笔就停在那一刻，别处再改也不带走手上的", () => {
    const { result, rerender } = open("甲", 3);
    rerender({ saved: "乙", latest: 4 });
    expect(result.current).toMatchObject({ value: "乙", dirty: false, revision: 4 });
    act(() => result.current.change("乙改"));
    rerender({ saved: "丙", latest: 5 });
    expect(result.current).toMatchObject({ value: "乙改", dirty: true, revision: 4 });
  });

  it("四张表共用一个号：只是别的表存过，这张表没变，就跟到最新的一号", () => {
    const { result, rerender } = open("甲", 3);
    act(() => result.current.change("乙"));
    rerender({ saved: "甲", latest: 4 });
    expect(result.current).toMatchObject({ value: "乙", dirty: true, revision: 4 });
    rerender({ saved: "丙", latest: 5 });
    expect(result.current.revision).toBe(4);
  });

  it("撤销一路退回原样，退回后再改就丢掉后面的几步", () => {
    const { result } = open("甲", 1);
    act(() => result.current.change("乙"));
    act(() => result.current.change("丙"));
    act(() => result.current.undo?.());
    expect(result.current.value).toBe("乙");
    act(() => result.current.undo?.());
    expect(result.current).toMatchObject({ value: "甲", dirty: false, undo: null });
    act(() => result.current.redo?.());
    expect(result.current.value).toBe("乙");
    act(() => result.current.change("丁"));
    expect(result.current.redo).toBeNull();
    act(() => result.current.discard());
    expect(result.current).toMatchObject({ value: "甲", dirty: false, undo: null, redo: null });
  });

  it("一个字一个字地改名字并成一步，隔开的另算", () => {
    const { result } = open("", 1);
    for (const name of ["小", "小组", "小组赛"]) act(() => result.current.change(name, "name"));
    act(() => result.current.change("淘汰赛"));
    act(() => result.current.change("淘汰", "name"));
    act(() => result.current.undo?.());
    expect(result.current.value).toBe("淘汰赛");
    act(() => result.current.undo?.());
    expect(result.current.value).toBe("小组赛");
    act(() => result.current.undo?.());
    expect(result.current).toMatchObject({ value: "", undo: null });
  });

  it("存好后等推送带回新的一份再放下草稿，中间不闪回旧的", async () => {
    send.mockResolvedValue({});
    const { result, rerender } = open("甲", 1);
    act(() => result.current.change("乙"));
    await store(result);
    expect(result.current).toMatchObject({ value: "乙", dirty: false });
    rerender({ saved: "乙", latest: 2 });
    expect(result.current).toMatchObject({ value: "乙", dirty: false, undo: null, revision: 2 });
    rerender({ saved: "丙", latest: 3 });
    expect(result.current).toMatchObject({ value: "丙", revision: 3 });
  });

  it("等回应的时候接着改的不丢：存好的只是交上去的那一步", async () => {
    let answer: (result: object) => void = () => {};
    send.mockReturnValue(new Promise<object>((resolve) => (answer = resolve)));
    const { result, rerender } = open("甲", 1);
    act(() => result.current.change("乙", "name"));
    const saving = store(result);
    act(() => result.current.change("乙丙", "name"));
    await act(async () => answer({}));
    await saving;
    expect(result.current).toMatchObject({ value: "乙丙", dirty: true });
    rerender({ saved: "乙", latest: 2 });
    expect(result.current).toMatchObject({ value: "乙丙", dirty: true, revision: 2 });
    // 再存一次也照这份规矩来。
    send.mockResolvedValue({});
    await store(result);
    rerender({ saved: "乙丙", latest: 3 });
    expect(result.current).toMatchObject({ value: "乙丙", dirty: false, undo: null, revision: 3 });
  });

  it("存好了、推送还没到时又改一笔，也不丢", async () => {
    send.mockResolvedValue({});
    const { result, rerender } = open("甲", 1);
    act(() => result.current.change("乙"));
    await store(result);
    act(() => result.current.change("丙"));
    rerender({ saved: "乙", latest: 2 });
    expect(result.current).toMatchObject({ value: "丙", dirty: true, revision: 2 });
    act(() => result.current.undo?.());
    expect(result.current).toMatchObject({ value: "乙", dirty: false });
  });

  it.each(["丙", "甲"])(
    "存好后跳过一版，本表已被改成%s，不能替续写的草稿接受新版本",
    async (saved) => {
      const first = open("甲", 1);
      act(() => first.result.current.change("乙", "name"));
      const saving = holdSave(first.result);
      act(() => first.result.current.change("乙续", "name"));
      first.unmount();
      await saving.accept();
      const { result } = open(saved, 3);
      expect(result.current).toMatchObject({ value: "乙续", dirty: true, revision: 2 });
    }
  );

  it("存好后只跳过别的表的修改，或紧接着收到了规范化后的本表，仍能续写", async () => {
    const { result, rerender } = open("甲", 1);
    act(() => result.current.change(" 乙 "));
    const first = holdSave(result);
    act(() => result.current.change("乙续"));
    rerender({ saved: "乙", latest: 2 });
    await first.accept();
    expect(result.current).toMatchObject({ value: "乙续", dirty: true, revision: 2 });
    const next = holdSave(result);
    act(() => result.current.change("乙续二"));
    await next.accept();
    rerender({ saved: "乙续", latest: 5 });
    expect(result.current).toMatchObject({ value: "乙续二", dirty: true, revision: 5 });
  });

  it("保存中撤销回旧值并离开，回来仍能保存这次撤销", async () => {
    const first = open("甲", 1);
    act(() => first.result.current.change("乙"));
    const saving = holdSave(first.result);
    act(() => first.result.current.undo?.());
    first.unmount();
    await saving.accept();
    expect(open("乙", 2).result.current).toMatchObject({ value: "甲", dirty: true, revision: 2 });
  });

  it("放弃后重新起草，迟到的成功不能把新草稿带到别处刚改过的版本", async () => {
    const { result, rerender } = open("甲", 1);
    act(() => result.current.change("乙"));
    const saving = holdSave(result);
    act(() => result.current.discard());
    act(() => result.current.change("新草稿"));
    await saving.accept();
    rerender({ saved: "乙", latest: 2 });
    expect(result.current).toMatchObject({ value: "新草稿", dirty: true, revision: 1 });
  });

  it("换账号后，旧请求的拒绝不能替新账号确认冲突或留下报错", async () => {
    const signIn = (id: string) =>
      act(() =>
        useAccountStore.setState({ status: "signedIn", profile: { ...STORY_PROFILE, id } })
      );
    signIn("first");
    const { result, rerender } = open("甲", 1);
    act(() => result.current.change("乙"));
    const saving = holdSave(result);
    signIn("second");
    act(() => result.current.change("新草稿"));
    rerender({ saved: "丙", latest: 3 });
    await saving.refuse();
    expect(result.current).toMatchObject({
      value: "新草稿",
      dirty: true,
      revision: 1,
      form: { error: null },
    });
  });

  it("离开前没看到拒绝和新版，重新打开不能直接覆盖", async () => {
    const first = open("甲", 1);
    act(() => first.result.current.change("乙"));
    const saving = holdSave(first.result);
    first.unmount();
    await saving.refuse();
    const { result } = open("丙", 3);
    expect(result.current).toMatchObject({ value: "乙", dirty: true, revision: 1 });
  });

  it("作废清单给的是这一笔，照原样确认才带上强制提交", async () => {
    const { result } = open("甲", 1);
    act(() => result.current.change("乙"));
    send.mockRejectedValueOnce(forceRequired).mockResolvedValueOnce({});
    await store(result);
    expect(result.current.form.loss).toEqual(loss);
    await store(result, true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.lastCall?.[1]).toMatchObject({ revision: 1, force: true });
  });

  it("离开后草稿还在，旧页面的确认回调已经不能强制提交", async () => {
    const first = open("甲", 1);
    act(() => first.result.current.change("乙"));
    send.mockRejectedValueOnce(forceRequired);
    await store(first.result);
    expect(first.result.current.form.loss).toEqual(loss);
    first.unmount();
    expect(open("甲", 1).result.current.value).toBe("乙");
    await store(first.result, true);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it.each(["撤销重做", "别的表改过", "当前表改过", "晚到的清单", "重新编辑", "取消确认"])(
    "%s后原来的作废清单失效，不能再拿它确认",
    async (action) => {
      const { result, rerender } = open("甲", 1);
      act(() => result.current.change("乙"));
      const saving = holdSave(result);
      if (action === "晚到的清单") act(() => result.current.change("丙"));
      await saving.preview();
      const previous = result.current.form.submit;
      if (action === "撤销重做") {
        act(() => result.current.undo?.());
        act(() => result.current.redo?.());
      }
      if (action === "别的表改过") rerender({ saved: "甲", latest: 2 });
      if (action === "当前表改过") rerender({ saved: "丙", latest: 2 });
      if (action === "重新编辑") act(() => result.current.change("丁"));
      if (action === "取消确认") act(() => result.current.form.reset());
      expect(result.current.form.loss).toBeNull();
      await store(result, true);
      await act(async () => {
        await previous("cee.tournament.stages", {
          tournamentId: CUP,
          revision: 1,
          stages: [],
          force: true,
        });
      });
      expect(send).toHaveBeenCalledTimes(1);
    }
  );

  it("离开赛事页时说一声哪张表没保存，回来接着改，撤销也还在；没有真改动的不留", () => {
    const toast = vi.spyOn(useCEEStore.getState(), "showToast");
    const first = open("甲", 3);
    act(() => first.result.current.change("乙"));
    first.unmount();
    expect(toast.mock.calls).toEqual([["赛制还没保存，草稿先留着", "info"]]);
    // 不在的时候别处改过：仍算照着原来那一份改的，保存时由服务端拒绝并说明。
    const second = open("丙", 5);
    expect(second.result.current).toMatchObject({ value: "乙", dirty: true, revision: 3 });
    act(() => second.result.current.discard());
    act(() => second.result.current.change("丁"));
    act(() => second.result.current.undo?.());
    second.unmount();
    expect(toast).toHaveBeenCalledTimes(1);
    expect(open("戊", 6).result.current).toMatchObject({ value: "戊", undo: null, revision: 6 });
    toast.mockRestore();
  });

  it("别处先改过被拒后，看过说明再交就带上最新的一号", async () => {
    const first = open("甲", 3);
    act(() => first.result.current.change("乙"));
    first.unmount();
    const { result, rerender } = open("丙", 5);
    send.mockRejectedValue({ code: "TOURNAMENT_CHANGED", message: "别处先改过" });
    await store(result);
    rerender({ saved: "丙", latest: 5 });
    expect(result.current).toMatchObject({ value: "乙", revision: 5 });
  });

  it("每被拒一次只换到看见的最新一号：之后又有人改，要再被拒一次", async () => {
    const { result, rerender } = open("甲", 3);
    act(() => result.current.change("乙"));
    send.mockRejectedValue({ code: "TOURNAMENT_CHANGED", message: "别处先改过" });
    // 拒绝先到、新内容后到：等看见了再换。
    await store(result);
    expect(result.current.revision).toBe(3);
    rerender({ saved: "丙", latest: 4 });
    expect(result.current.revision).toBe(4);
    rerender({ saved: "丁", latest: 5 });
    expect(result.current.revision).toBe(4);
    await store(result);
    expect(result.current).toMatchObject({ value: "乙", revision: 5 });
  });

  it("赛事没了，它的草稿一起丢掉，别的赛事的还在", () => {
    const { result } = open("甲", 1);
    act(() => result.current.change("乙"));
    const { drafts, put, forget } = useCEETournamentDraftStore.getState();
    act(() => put("AAAAAAAA/rules", drafts[`${CUP}/format`]!));
    act(() => forget(CUP));
    expect(result.current).toMatchObject({ value: "甲", dirty: false });
    expect(Object.keys(useCEETournamentDraftStore.getState().drafts)).toEqual(["AAAAAAAA/rules"]);
  });

  it("存好了但推送还没到就离开，回来不当成没保存", async () => {
    send.mockResolvedValue({});
    const first = open("甲", 1);
    act(() => first.result.current.change("乙"));
    await store(first.result);
    first.unmount();
    expect(open("乙", 2).result.current).toMatchObject({ value: "乙", dirty: false, revision: 2 });
  });

  it("关掉页面前要拦一下；同一个账号重新登录还在，换了账号就丢掉", () => {
    const blocked = () => {
      const event = new Event("beforeunload", { cancelable: true });
      dispatchEvent(event);
      return event.defaultPrevented;
    };
    const signIn = (id: string) =>
      act(() =>
        useAccountStore.setState({ status: "signedIn", profile: { ...STORY_PROFILE, id } })
      );
    signIn("one");
    const { result, unmount } = open("甲", 1);
    expect(blocked()).toBe(false);
    act(() => result.current.change("乙"));
    unmount();
    expect(blocked()).toBe(true);
    act(() => useAccountStore.setState({ status: "guest", profile: null }));
    signIn("one");
    expect(open("甲", 1).result.current.dirty).toBe(true);
    signIn("two");
    expect(open("甲", 1).result.current.dirty).toBe(false);
    expect(blocked()).toBe(false);
  });

  it("没存成时草稿与原因都留着，再改一笔就撤下原因", async () => {
    send.mockRejectedValue(new Error("网络断开"));
    const { result } = open("甲", 1);
    act(() => result.current.change("乙"));
    await store(result);
    expect(result.current).toMatchObject({ value: "乙", dirty: true });
    expect(result.current.form.error).not.toBeNull();
    act(() => result.current.change("丙"));
    expect(result.current.form.error).toBeNull();
  });
});
