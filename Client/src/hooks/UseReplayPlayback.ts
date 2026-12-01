import { useEffect, useState } from "react";

/** 事件按阅读节奏推进。拖动、逐条或跨回合定位都会暂停，抵达末条后可以从头重播。 */
export function useReplayPlayback(total: number, stepMs: number) {
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(true);
  const last = Math.max(0, total - 1);
  const index = Math.min(position, last);
  const active = playing && index < last;

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setPosition(index + 1), stepMs);
    return () => clearTimeout(timer);
  }, [active, index, stepMs]);

  function jump(next: number) {
    setPlaying(false);
    setPosition(Math.max(0, Math.min(next, last)));
  }

  function restart() {
    setPosition(0);
    setPlaying(true);
  }

  function toggle() {
    if (index === last) restart();
    else setPlaying((previous) => !previous);
  }

  return { index, total, active, jump, restart, toggle };
}
