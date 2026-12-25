import { useEffect, type RefObject } from "react";
import { useFinePointer } from "@/hooks/UseFinePointer";

/** 正在别处打字、或开着弹窗与菜单时不抢焦点；停在普通按钮上的可以拿过来。 */
function busyElsewhere(input: HTMLInputElement | null): boolean {
  const active = document.activeElement;
  const typing =
    active !== input &&
    active !== null &&
    active.matches("input, textarea, select, [contenteditable='true']");
  return typing || document.querySelector("[role='dialog'], [role='alertdialog']") !== null;
}

/** 轮到自己作答、或新一题开出时，把焦点放进搜索框，直接打字就行。只对用鼠标的设备做。 */
export function useCEETournamentGuessFocus(
  inputRef: RefObject<HTMLInputElement | null>,
  { ready, number }: { ready: boolean; number: number }
): void {
  const mouse = useFinePointer();
  useEffect(() => {
    if (mouse && ready && !busyElsewhere(inputRef.current)) inputRef.current?.focus();
  }, [inputRef, mouse, ready, number]);
}
