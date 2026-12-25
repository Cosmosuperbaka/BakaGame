import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CEETournamentRegistrationMode, CEETournamentView } from "@bakagame/shared";
import { rejectedProtocol } from "@/lib/ProtocolFailure";
import { presetAccount, STORY_PROFILE } from "@/stories/fixtures/Account";
import { tournamentScene, type TournamentRole } from "@/stories/fixtures/CEETournament";
import { presetCEE } from "@/stories/StorePresets";
import { CEETournamentApplyCard } from "./CEETournamentApplyCard";
import { CEETournamentScopeContext, useCEETournamentScopeValue } from "../CEETournamentScope";

const send = vi.hoisted(() => vi.fn());
vi.mock("@/lib/CEEWs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/CEEWs")>()),
  send,
}));

const CODE = "ABCD2345EFGH";
beforeEach(() => {
  send.mockReset();
  presetCEE({ connected: true });
  return presetAccount({ status: "signedIn", profile: STORY_PROFILE });
});

function Shown({ view, role }: { view: CEETournamentView; role: TournamentRole }) {
  const { self } = tournamentScene("signup", role);
  return (
    <CEETournamentScopeContext.Provider value={useCEETournamentScopeValue(view, self, vi.fn())}>
      <CEETournamentApplyCard />
    </CEETournamentScopeContext.Provider>
  );
}
function show(
  mode: CEETournamentRegistrationMode,
  { role = "guest", query = "" }: { role?: TournamentRole; query?: string } = {}
) {
  const { view } = tournamentScene("signup", role);
  const registration = { ...view.info.registration, mode };
  render(
    <MemoryRouter initialEntries={[`/${query}`]}>
      <Shown
        role={role}
        view={{ ...view, applying: mode !== "closed", info: { ...view.info, registration } }}
      />
    </MemoryRouter>
  );
}
const refuse = (code: string) =>
  send.mockImplementation(() => rejectedProtocol({ code, message: "原因" }));

describe("点邀请链接进来", () => {
  it("先查这个码，能用的写明给什么身份、哪支队伍，填个名字就能加入", async () => {
    send.mockResolvedValue({ player: true, staff: ["referee"], team: "放课后茶会" });
    show("invite", { query: `?invite=${CODE}` });
    expect(await screen.findByText("选手、裁判")).toBeInTheDocument();
    expect(screen.getByText("放课后茶会")).toBeInTheDocument();
    expect(send.mock.calls[0]).toEqual([
      "cee.tournament.inviteCheck",
      { tournamentId: tournamentScene("signup").view.id, code: CODE },
    ]);
    expect(screen.queryByRole("textbox", { name: "邀请码" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "加入赛事" }));
    expect(send.mock.lastCall!.slice(0, 2)).toEqual([
      "cee.tournament.join",
      expect.objectContaining({ code: CODE }),
    ]);
  });

  it.each(["INVITE_USED", "INVITE_NOT_FOUND"])("%s：直接说明，不给报名表", async (code) => {
    refuse(code);
    show("invite", { query: `?invite=${CODE}` });
    expect(await screen.findByRole("alert")).toHaveTextContent("找主办方再要一个");
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("公开报名的赛事，码用不了还能直接报名", async () => {
    refuse("INVITE_USED");
    show("open", { query: `?invite=${CODE}` });
    await userEvent.click(await screen.findByRole("button", { name: "直接报名" }));
    expect(await screen.findByRole("button", { name: "报名" })).toBeInTheDocument();
  });

  it("填好交上去才发现刚被别人用掉：换成说明，照样能直接报名", async () => {
    send.mockResolvedValueOnce({ player: true, staff: [], team: null });
    show("open", { query: `?invite=${CODE}` });
    const join = await screen.findByRole("button", { name: "加入赛事" });
    refuse("INVITE_USED");
    await userEvent.click(join);
    expect(await screen.findByRole("alert")).toHaveTextContent("找主办方再要一个");
    expect(screen.queryByRole("button", { name: "加入赛事" })).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "直接报名" }));
    expect(await screen.findByRole("button", { name: "报名" })).toBeInTheDocument();
  });

  it("没问到的不说码有问题，可以再试", async () => {
    refuse("RATE_LIMITED");
    show("invite", { query: `?invite=${CODE}` });
    const retry = await screen.findByRole("button", { name: "再试一次" });
    expect(screen.queryByText(/再要一个/)).toBeNull();
    send.mockResolvedValue({ player: true, staff: [], team: null });
    await userEvent.click(retry);
    expect(await screen.findByRole("button", { name: "加入赛事" })).toBeInTheDocument();
  });

  it("链接里的码带着横线与小写照样认得", async () => {
    send.mockResolvedValue({ player: true, staff: [], team: null });
    show("invite", { query: "?invite=abcd-2345-efgh" });
    expect(await screen.findByRole("button", { name: "加入赛事" })).toBeInTheDocument();
    expect(send.mock.calls[0]![1]).toMatchObject({ code: CODE });
  });

  it("链接里的码抄漏了：不去问，填在框里说明哪里不对，改好就能交", async () => {
    show("invite", { query: "?invite=ABCD2345EFG" });
    expect(screen.getByRole("alert")).toHaveTextContent("邀请码是 12 位字母和数字");
    expect(send).not.toHaveBeenCalled();
    const input = screen.getByRole("textbox", { name: /邀请码/ });
    expect(input).toHaveValue("ABCD2345EFG");
    await userEvent.type(input, "h");
    expect(screen.queryByRole("alert")).toBeNull();
    send.mockResolvedValue({});
    await userEvent.click(screen.getByRole("button", { name: "加入赛事" }));
    expect(send.mock.lastCall![1]).toMatchObject({ code: CODE });
  });

  it("自己填的写法不对，本地就说，不发出去", async () => {
    show("invite");
    await userEvent.type(screen.getByRole("textbox", { name: /邀请码/ }), "ABCD0000");
    await userEvent.click(screen.getByRole("button", { name: "加入赛事" }));
    expect(screen.getByRole("alert")).toHaveTextContent("看看有没有抄漏");
    expect(send).not.toHaveBeenCalled();
  });

  it("没登录：写法对的说登录后再看，不对的当场说，都不去问", () => {
    presetAccount({ status: "guest", profile: null });
    show("invite", { query: `?invite=${CODE}` });
    expect(screen.getByText("登录后看看这个邀请码还能不能用。")).toBeInTheDocument();
    cleanup();
    show("invite", { query: "?invite=ABCD" });
    expect(screen.getByRole("alert")).toHaveTextContent("看看有没有抄漏");
    expect(screen.getByRole("button", { name: "登录" })).toBeInTheDocument();
    expect(send).not.toHaveBeenCalled();
  });

  it("没带码的不去查", () => {
    show("invite");
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole("textbox", { name: /邀请码/ })).toBeInTheDocument();
  });
});

describe("退出参赛的后果照报名方式写", () => {
  it.each([
    ["open", "重新报名"],
    ["invite", "用新的邀请码"],
    ["closed", "请主办方把你加回来"],
  ] as const)("%s", async (mode, text) => {
    const { view, self } = tournamentScene("signup", "player");
    const registration = { ...view.info.registration, mode };
    function Joined() {
      const scope = useCEETournamentScopeValue(
        { ...view, info: { ...view.info, registration } },
        { ...self, member: { ...self.member!, player: "approved", seated: false } },
        vi.fn()
      );
      return (
        <CEETournamentScopeContext.Provider value={scope}>
          <CEETournamentApplyCard />
        </CEETournamentScopeContext.Provider>
      );
    }
    render(
      <MemoryRouter>
        <Joined />
      </MemoryRouter>
    );
    await userEvent.click(screen.getByRole("button", { name: "退出参赛" }));
    expect(await screen.findByText(new RegExp(text))).toBeInTheDocument();
  });
});
