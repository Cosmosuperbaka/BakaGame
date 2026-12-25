import { describe, expect, it } from "vitest";
import type { CEETournamentPlayerStatus, CEETournamentRegistrationMode } from "@bakagame/shared";
import { cleanInvite, enrollmentOf, inviteProblem } from "./Enroll";

type View = Parameters<typeof enrollmentOf>[0];
type Self = NonNullable<Parameters<typeof enrollmentOf>[1]>;
const view = (mode: CEETournamentRegistrationMode, applying: boolean) =>
  ({ applying, info: { registration: { mode, until: null, approval: true } } }) as View;
const self = (player: CEETournamentPlayerStatus) => ({ member: { player } }) as Self;

describe("报名走到哪一步", () => {
  it("在名单上的看自己的状态，不管现在还收不收报名", () => {
    expect(enrollmentOf(view("open", true), self("approved"))).toBe("joined");
    expect(enrollmentOf(view("closed", false), self("pending"))).toBe("pending");
    expect(enrollmentOf(view("open", true), self("rejected"))).toBe("rejected");
  });

  it("只当工作人员的照样能报名", () => {
    expect(enrollmentOf(view("open", true), self("none"))).toBe("apply");
  });

  it("没报名的按报名方式分", () => {
    expect(enrollmentOf(view("open", true), null)).toBe("apply");
    expect(enrollmentOf(view("invite", true), null)).toBe("invite");
    expect(enrollmentOf(view("closed", false), null)).toBe("closed");
  });

  it("公开或邀请报名关上了就是截止", () => {
    expect(enrollmentOf(view("open", false), null)).toBe("ended");
    expect(enrollmentOf(view("invite", false), null)).toBe("ended");
  });
});

describe("邀请码的写法", () => {
  it("空格、各种横线、小写与全角都统一掉", () => {
    for (const text of [" abcd-2345 efgh ", "ABCD–2345—EFGH", "ＡＢＣＤ２３４５ＥＦＧＨ"])
      expect(cleanInvite(text)).toBe("ABCD2345EFGH");
  });

  it("位数不对、有不会出现的字符时说清楚该是什么样", () => {
    expect(inviteProblem("ABCD2345EFGH")).toBeNull();
    for (const code of ["", "ABCD2345EFG", "ABCD2345EFGHJ", "ABCD2345EFG0", "ABCD2345EFG邀"])
      expect(inviteProblem(code)).toBe("邀请码是 12 位字母和数字，看看有没有抄漏");
  });
});
