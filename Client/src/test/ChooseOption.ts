import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** 点开下拉框，选其中一项。 */
export async function chooseOption(box: HTMLElement, option: string | RegExp) {
  await userEvent.click(box);
  await userEvent.click(await screen.findByRole("option", { name: option }));
}
