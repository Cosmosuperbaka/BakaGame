import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router";
import { expect, it, vi } from "vitest";
import { tournamentScene } from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import { useCEETournamentStore } from "@/stores/UseCEETournamentStore";
import { tournamentStudioPath } from "@/lib/tournament/Labels";
import CEETournamentStudioPage from "./CEETournamentStudioPage";

it("导播页直达抽签台与切回场间都不进场，不挂主办方揭签按钮", () => {
  const { view, self } = tournamentScene("drawing");
  const stage = view.stages.find((s) => s.draws.some((d) => d.status === "drawing"))!;
  const draw = stage.draws.find((d) => d.status === "drawing")!;
  const source = "draw/" + stage.id + "/" + draw.round;
  presetCEE({ connected: true });
  presetCEETournament({ tournament: watched(view), self });
  const watch = vi.spyOn(useCEETournamentStore.getState(), "watchMatch");
  const { container } = render(
    <MemoryRouter initialEntries={[tournamentStudioPath(view.id) + "?source=" + source]}>
      <Routes>
        <Route path={tournamentStudioPath(":tournamentId")} element={<CEETournamentStudioPage />} />
      </Routes>
    </MemoryRouter>
  );
  const select = screen.getByLabelText("播出画面");
  expect(select).toHaveValue(source);
  expect(container.querySelector(".cee-drawcast")).not.toBeNull();
  expect(screen.queryByRole("button", { name: /抽第一签|揭晓下一签/ })).toBeNull();
  fireEvent.change(select, { target: { value: "interval" } });
  expect(container.querySelector(".cee-drawcast")).toBeNull();
  expect(watch).not.toHaveBeenCalled();
  watch.mockRestore();
});
