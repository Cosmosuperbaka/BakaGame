import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router";
import { beforeEach, expect, it } from "vitest";
import { TooltipProvider } from "@/components/ui/Tooltip";
import { TOURNAMENT_LOBBY_PATH } from "@/lib/tournament/Labels";
import { lobbyScene } from "@/stories/fixtures/CEETournament";
import { presetCEE, presetCEETournament, watched } from "@/stories/StorePresets";
import CEETournamentLobbyPage from "./CEETournamentLobbyPage";

beforeEach(() => {
  presetCEE({ connected: true });
  return presetCEETournament({ lobby: watched(lobbyScene().lobby) });
});

it("入口在主页上，返回也直接回主页，不停在多人房大厅", async () => {
  render(
    <TooltipProvider>
      <MemoryRouter initialEntries={[TOURNAMENT_LOBBY_PATH]}>
        <Routes>
          <Route path="/" element={<p>三款游戏</p>} />
          <Route path={TOURNAMENT_LOBBY_PATH} element={<CEETournamentLobbyPage />} />
        </Routes>
      </MemoryRouter>
    </TooltipProvider>
  );
  await userEvent.click(screen.getByRole("button", { name: "返回主页" }));
  expect(screen.getByText("三款游戏")).toBeInTheDocument();
});
