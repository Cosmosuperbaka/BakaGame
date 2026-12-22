import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CEEPrivateCaptureConfigPanel } from "./CEEPrivateCaptureConfigPanel";

const assigned = {
  assigned: true,
  armed: false,
  online: false,
  established: false,
  editable: true,
  selectedKey: "approved-choice",
  candidates: [{ key: "approved-choice", label: "指定采集员" }],
};

afterEach(() => vi.unstubAllGlobals());

test("explicitly arms an approved assignment without assuming a first capture currently exists", async () => {
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () => Response.json(assigned))
    .mockImplementationOnce(async () => Response.json({ ...assigned, armed: true }));
  vi.stubGlobal("fetch", fetch);
  render(<CEEPrivateCaptureConfigPanel matchId="m" locked={false} />);
  expect(await screen.findByText("等待首次直播连接")).toBeInTheDocument();
  expect(screen.queryByText("直播已失联")).toBeNull();
  expect(screen.queryByText("已启用直播掉线保护")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "启用直播掉线保护" }));
  expect(await screen.findByText("已启用直播掉线保护")).toBeInTheDocument();
  expect(screen.getByText("等待首次直播连接")).toBeInTheDocument();
  expect(fetch).toHaveBeenNthCalledWith(
    2,
    "/api/cee/private-matches/m/capture-config",
    expect.objectContaining({ body: JSON.stringify({ key: "approved-choice", armed: true }) })
  );
  expect(screen.getByLabelText("私有直播地址")).toHaveValue(
    new URL("/private-tools/cee/matches/m/capture-preview", window.location.href).href
  );
});

test("shows a previously established connection as lost, and no settings mutate during a question", async () => {
  const fetch = vi
    .fn()
    .mockImplementation(async () => Response.json({ ...assigned, armed: true, established: true }));
  vi.stubGlobal("fetch", fetch);
  render(<CEEPrivateCaptureConfigPanel matchId="m" locked />);
  expect(await screen.findByText("直播已失联")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "停用直播掉线保护" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "取消指定" })).toBeDisabled();
  expect(fetch).toHaveBeenCalledTimes(1);
});

test("durable capture choice pins revision and verifies a lost reply without reposting", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...assigned, revision: 7 }))
    .mockResolvedValueOnce(Response.json({ error: "outcome_unknown" }, { status: 503 }))
    .mockResolvedValueOnce(Response.json({ ...assigned, armed: true, revision: 8 }));
  vi.stubGlobal("fetch", fetch);
  render(<CEEPrivateCaptureConfigPanel matchId="m" locked={false} />);
  fireEvent.click(await screen.findByRole("button", { name: "启用直播掉线保护" }));
  expect(await screen.findByText("已核对服务器上的直播账号设置。")).toBeInTheDocument();
  expect(fetch.mock.calls[1]?.[1]).toMatchObject({
    method: "POST",
    body: JSON.stringify({ key: "approved-choice", armed: true, expectedRevision: 7 }),
  });
  expect(fetch.mock.calls.filter(([, request]) => request?.method === "POST")).toHaveLength(1);
});
