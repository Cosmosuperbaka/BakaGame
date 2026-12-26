import { useRef } from "react";
import type { SongAudioQualityPreference } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Slider } from "@/components/ui/Slider";
import { AUDIO_QUALITY_OPTIONS, canDecodeQuality, qualityOption } from "@/lib/SongAudioQuality";
import { cn } from "@/lib/Utils";

/** 自动放在起点，其余刻度只列设备可解码的普通档。拖动只预览，松手才向服务端换档。 */
export function SongAudioQualitySlider({
  active,
  onPreview,
  onChange,
}: {
  active: SongAudioQualityPreference;
  onPreview: (value?: SongAudioQualityPreference) => void;
  onChange: (value: SongAudioQualityPreference) => void;
}) {
  const levels = AUDIO_QUALITY_OPTIONS.filter(
    ({ value }) => value === "auto" || (value !== "spatial" && canDecodeQuality(value))
  );
  const dragging = useRef(false);
  const index = levels.findIndex(({ value }) => value === active);
  const position = active === "spatial" ? levels.length - 1 : Math.max(0, index);
  const description = qualityOption(active);
  const cancel = () => {
    dragging.current = false;
    onPreview();
  };
  return (
    <div className="flex items-center gap-3 px-3 pb-2.5">
      <div className="relative min-w-0 flex-1">
        <Slider
          className="h-8 cursor-pointer"
          aria-label="音质档位"
          aria-valuetext={`${description.label}，${description.spec}，每 4 分钟约 ${description.size}`}
          min={0}
          max={Math.max(1, levels.length - 1)}
          disabled={levels.length < 2}
          step={1}
          value={[position]}
          trackClassName="h-2.5"
          rangeClassName="bg-primary"
          thumbClassName={cn(
            "size-4.5 shadow-sm",
            index < 0 && "opacity-0 focus-visible:opacity-100"
          )}
          onPointerDown={() => {
            dragging.current = true;
          }}
          onValueChange={([value]) => {
            const option = levels[value];
            if (!option) return;
            if (dragging.current) onPreview(option.value);
            else onChange(option.value);
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onPointerUp={() => {
            // 空间音频与最高普通档共用末端位置，点末端也必须能切回普通档。
            if (dragging.current && levels[position]) onChange(levels[position].value);
            cancel();
          }}
          onKeyDown={(event) => {
            if (index >= 0) return;
            const first = levels[0];
            const last = levels.at(-1);
            if (!first || !last) return;
            if (["Home", "ArrowRight", "ArrowUp"].includes(event.key)) {
              event.preventDefault();
              onChange(first.value);
            } else if (["End", "ArrowLeft", "ArrowDown"].includes(event.key)) {
              event.preventDefault();
              onChange(last.value);
            }
          }}
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 inset-x-1.75 flex items-center justify-between"
        >
          {levels.map(({ value }, i) => (
            <span
              key={value}
              className={cn(
                "size-1 rounded-full",
                i < position ? "bg-primary-foreground/60" : "bg-foreground/30",
                i === index && "opacity-0"
              )}
            />
          ))}
        </span>
      </div>
      <Button
        variant="ghost"
        size="sm"
        aria-pressed={active === "spatial"}
        className="h-7 shrink-0 rounded-full border px-2.5 text-xs font-medium transition-colors hover:bg-accent aria-pressed:border-primary/40 aria-pressed:bg-primary/10 aria-pressed:text-primary"
        onClick={() => onChange("spatial")}
      >
        空间音频
      </Button>
    </div>
  );
}
