import { manage, sent } from "@/test/TournamentManageKit";
import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CEETournamentInfo } from "@bakagame/shared";
import { toLocalDateTimeInput } from "@/lib/DateTimeInput";

const HOUR = 3_600_000;
const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));
const setTime = (label: RegExp, at: number) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value: toLocalDateTimeInput(at) } });
/** 保存，得到发出去的赛事信息。 */
async function save(): Promise<CEETournamentInfo> {
  await press("保存信息");
  return sent("cee.tournament.info").at(-1)!.info;
}
/** 报名开着、没有截止时间的赛事。 */
const open = () =>
  manage("signup", "info", (view) => ({
    ...view,
    info: { ...view.info, registration: { mode: "open", until: null, approval: true } },
  }));

describe("标题与公告", () => {
  it("改好存下来，标题两头的空格去掉；接连打的字撤销时一次退回", async () => {
    const { info } = await open();
    const title = screen.getByRole("textbox", { name: "标题" });
    await userEvent.clear(title);
    await userEvent.type(title, " 新春赛 ");
    const notice = screen.getByRole("textbox", { name: "公告" });
    await userEvent.clear(notice);
    await userEvent.type(notice, "带好客户端");
    expect(await save()).toMatchObject({ title: "新春赛", notice: "带好客户端" });
    await press("撤销");
    expect(notice).toHaveValue(info.notice);
    expect(title).toHaveValue(" 新春赛 ");
    await press("重做");
    expect(notice).toHaveValue("带好客户端");
  });

  it("标题空着不让存，点「几处要改」滚到那一段", async () => {
    await open();
    await userEvent.clear(screen.getByRole("textbox", { name: "标题" }));
    expect(screen.getByText("给赛事起个标题")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "保存信息" })).toBeDisabled();
    const scrolled = vi.spyOn(Element.prototype, "scrollIntoView");
    await press("1 处要改");
    expect(scrolled.mock.contexts.at(-1)).toHaveTextContent("给赛事起个标题");
    scrolled.mockRestore();
  });
});

describe("时间", () => {
  it("挪开始时间，结束跟着挪，办多久不变；单独改结束只改结束", async () => {
    const { info } = await open();
    const minute = (at: number) => Math.floor(at / 60_000);
    const startAt = info.startAt + 24 * HOUR;
    setTime(/^开始/, startAt);
    const moved = await save();
    expect(minute(moved.startAt)).toBe(minute(startAt));
    expect(moved.endAt - moved.startAt).toBe(info.endAt - info.startAt);
    setTime(/^结束/, moved.endAt + 2 * HOUR);
    const longer = await save();
    expect(longer.startAt).toBe(moved.startAt);
    expect(minute(longer.endAt)).toBe(minute(moved.endAt + 2 * HOUR));
  });

  it("结束早于开始不让存；清空一格先不改动，离开就回到原来的时刻", async () => {
    const { info } = await open();
    setTime(/^结束/, info.startAt - HOUR);
    expect(screen.getByText("结束时间要晚于开始时间")).toBeInTheDocument();
    await press("撤销");
    const start = screen.getByLabelText<HTMLInputElement>(/^开始/);
    const { value } = start;
    fireEvent.change(start, { target: { value: "" } });
    expect(start).toHaveValue("");
    fireEvent.blur(start);
    expect(start).toHaveValue(value);
    expect(screen.getByRole("button", { name: "保存信息" })).toBeDisabled();
  });
});

describe("报名与谁看得到", () => {
  it("公开报名可以不审核；打开自动截止先填上开始时间，再改成别的时刻", async () => {
    const { info } = await open();
    await userEvent.click(screen.getByRole("switch", { name: "报名要审核" }));
    await userEvent.click(screen.getByRole("switch", { name: "到时间自动截止" }));
    expect((await save()).registration).toEqual({
      mode: "open",
      until: info.startAt,
      approval: false,
    });
    setTime(/^报名截止/, info.startAt - 2 * HOUR);
    expect((await save()).registration.until).toBeLessThan(info.startAt);
    await userEvent.click(screen.getByRole("switch", { name: "到时间自动截止" }));
    expect((await save()).registration.until).toBeNull();
  });

  it("改成仅限邀请、仅成员可看", async () => {
    await open();
    const pick = (group: string, name: RegExp) =>
      userEvent.click(
        within(screen.getByRole("group", { name: group })).getByRole("radio", { name })
      );
    await pick("报名方式", /^仅限邀请/);
    await pick("谁看得到", /^仅成员可看/);
    expect(await save()).toMatchObject({
      registration: { mode: "invite" },
      visibility: "members",
    });
  });
});
