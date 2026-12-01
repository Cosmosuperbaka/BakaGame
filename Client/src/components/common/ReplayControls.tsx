import { Pause, Play, RotateCcw, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Slider } from "@/components/ui/Slider";
import type { useReplayPlayback } from "@/hooks/UseReplayPlayback";

/** 共用同一条事件游标，滑块与键盘逐条操作总是定位到眼前展示的那条。 */
export function ReplayControls({ playback }: { playback: ReturnType<typeof useReplayPlayback> }) {
  const { index, total, active, jump, restart, toggle } = playback;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label="上一条"
        disabled={index === 0}
        onClick={() => jump(index - 1)}
      >
        <SkipBack className="size-4" />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label={active ? "暂停回放" : "播放回放"}
        disabled={total < 2}
        onClick={toggle}
      >
        {active ? <Pause className="size-4" /> : <Play className="size-4" />}
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label="下一条"
        disabled={index >= total - 1}
        onClick={() => jump(index + 1)}
      >
        <SkipForward className="size-4" />
      </Button>
      <Button
        type="button"
        size="icon-sm"
        variant="outline"
        aria-label="从头重播"
        disabled={total < 2}
        onClick={restart}
      >
        <RotateCcw className="size-4" />
      </Button>
      <Slider
        min={0}
        max={Math.max(1, total - 1)}
        step={1}
        value={[index]}
        disabled={total < 2}
        aria-label="回放进度"
        aria-valuetext={`第 ${index + 1} 条，共 ${total} 条`}
        className="min-w-32 flex-1"
        onValueChange={([next]) => jump(next ?? 0)}
      />
    </div>
  );
}
