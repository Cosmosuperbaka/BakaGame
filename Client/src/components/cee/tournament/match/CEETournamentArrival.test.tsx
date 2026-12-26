import { render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import type { CEETournamentMatchView } from "@bakagame/shared";
import { matchScene, practiceMatchScene } from "@/stories/fixtures/CEETournament";
import { CEETournamentArrival, CEETournamentArrivalMark } from "./CEETournamentArrival";

it.each([
  [0, 0, "还没有队员", false],
  [0, 2, "还没到场", false],
  [1, 2, "到了 1 / 2 人", false],
  [2, 2, "已到场", true],
])("%i / %i 人在场：%s", (present, size, text, ticked) => {
  const { container } = render(<CEETournamentArrivalMark present={present} size={size} />);
  expect(container).toHaveTextContent(text);
  expect(container.querySelector("svg") !== null).toBe(ticked);
});

/** 对手一方还没有人到场。 */
const waitingFor = (match: CEETournamentMatchView): CEETournamentMatchView => ({
  ...match,
  seats: match.seats.map((seat) => ({
    ...seat,
    online: seat.entrantId === match.entrants[0]!.id,
  })),
});

it("正式对局写明对手一直不来会怎样，练习房不写", () => {
  const formal = waitingFor(matchScene("before"));
  const { rerender } = render(<CEETournamentArrival match={formal} lost={false} />);
  expect(screen.getByText(/一直不来的话/)).toBeInTheDocument();

  // 上线时网页可能先于服务端更新，这几分钟里正式对局的视图还没有 practice 字段。
  const early = { ...formal, practice: undefined } as unknown as CEETournamentMatchView;
  rerender(<CEETournamentArrival match={early} lost={false} />);
  expect(screen.getByText(/一直不来的话/)).toBeInTheDocument();

  rerender(<CEETournamentArrival match={waitingFor(practiceMatchScene("before"))} lost={false} />);
  expect(screen.queryByText(/一直不来的话/)).toBeNull();
});
