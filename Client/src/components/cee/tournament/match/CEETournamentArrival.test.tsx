import { render } from "@testing-library/react";
import { expect, it } from "vitest";
import { CEETournamentArrivalMark } from "./CEETournamentArrival";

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
