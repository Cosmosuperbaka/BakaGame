import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CEEPrivateMatchSeriesPreflightCard } from "./CEEPrivateMatchSeriesPreflightCard";

afterEach(() => vi.unstubAllGlobals());

const coverage = {
  catalogVersion: "audit1:a:0123456789",
  status: "unknown",
  counts: { total: 5, known: 2, cameoOnly: 1, conflict: 1, unresolved: 0, unreviewed: 1 },
  activeAnswer: "must not render",
};

test("uses only private owner preflight and never presents a manifest-only assessment as global coverage", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(Response.json(coverage));
  vi.stubGlobal("fetch", fetch);
  render(<CEEPrivateMatchSeriesPreflightCard matchId="fixture" />);
  const card = await screen.findByRole("region", { name: "作品系列预检" });
  expect(within(card).getByText("覆盖范围未知")).toBeInTheDocument();
  expect(within(card).getByText(/不能据此认定整个题库已审核/u)).toBeInTheDocument();
  expect(within(card).getByText("归属冲突")).toBeInTheDocument();
  expect(within(card).getByText("仅客串")).toBeInTheDocument();
  expect(within(card).queryByText("must not render")).toBeNull();
  expect(fetch).toHaveBeenCalledExactlyOnceWith(
    "/api/cee/private-matches/fixture/series-preflight",
    expect.objectContaining({ credentials: "same-origin", cache: "no-store" })
  );
});

test("optional unauthorized/not mounted endpoint stays hidden with no public fallback", async () => {
  const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  render(<CEEPrivateMatchSeriesPreflightCard matchId="fixture" />);
  await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
  expect(screen.queryByRole("region", { name: "作品系列预检" })).toBeNull();
});

test("conflicting counts downgrade a nominal complete and stale match state is never shown", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ ...coverage, status: "complete" }))
    .mockResolvedValueOnce(new Response(null, { status: 404 }));
  vi.stubGlobal("fetch", fetch);
  const { rerender } = render(<CEEPrivateMatchSeriesPreflightCard matchId="fixture" />);
  expect(await screen.findByText("固定候选池覆盖不完整")).toBeInTheDocument();
  rerender(<CEEPrivateMatchSeriesPreflightCard matchId="other-match" />);
  expect(screen.queryByRole("region", { name: "作品系列预检" })).toBeNull();
});
