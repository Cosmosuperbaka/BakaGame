import { useEffect, useState } from "react";
/** 鼠标停下这么久就把操作收起来：投出去的画面里不留按钮。 */
const IDLE_MS = 2500;

export function useScreenIdle(): boolean {
  const [idle, setIdle] = useState(true);
  useEffect(() => {
    let timer: number | undefined;
    const wake = () => {
      setIdle(false);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setIdle(true), IDLE_MS);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("pointerdown", wake);
    return () => {
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("pointerdown", wake);
      window.clearTimeout(timer);
    };
  }, []);
  return idle;
}
