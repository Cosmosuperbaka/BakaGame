import { useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { Radio } from "lucide-react";
import type { SongAudioQualityPreference } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Slider } from "@/components/ui/Slider";
import { Hint } from "@/components/ui/Tooltip";
import { spatialAudioDrift } from "@/lib/motion/Choreography";
import { AUDIO_QUALITY_OPTIONS, canDecodeQuality, qualityOption } from "@/lib/SongAudioQuality";
import { cn } from "@/lib/Utils";

// 每层一次绘制，只有三个合成层在移动。坐标固定，切换或重绘时光点不会重新洗牌。
const particleFields = [
  [
    [3, 52],
    [8, 22],
    [16, 77],
    [19, 63],
    [25, 31],
    [32, 45],
    [38, 80],
    [46, 18],
    [53, 53],
    [62, 22],
    [68, 65],
    [76, 40],
    [88, 72],
    [94, 29],
  ],
  [
    [6, 68],
    [12, 40],
    [21, 28],
    [23, 77],
    [36, 34],
    [42, 55],
    [57, 68],
    [65, 37],
    [72, 78],
    [80, 24],
    [84, 58],
    [91, 46],
  ],
  [
    [5, 33],
    [15, 59],
    [29, 74],
    [33, 24],
    [48, 40],
    [59, 82],
    [70, 32],
    [78, 62],
    [89, 25],
  ],
].map((points, layer) =>
  points
    .map(
      ([x, y]) =>
        `radial-gradient(circle ${0.85 + layer * 0.35}px at ${x}% ${y}%, currentColor 55%, transparent 100%)`
    )
    .join(",")
);

function SpatialAudioTrack() {
  const reduced = useReducedMotion();
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-3 h-6 overflow-hidden rounded-full bg-linear-to-r from-primary/75 via-primary to-primary/65 text-background dark:from-primary/35 dark:via-primary/70 dark:to-primary/45 dark:text-foreground"
    >
      {particleFields.map((field, index) => (
        <motion.span
          key={index}
          className="absolute inset-0"
          style={{ backgroundImage: field }}
          animate={reduced ? undefined : spatialAudioDrift[index]}
        />
      ))}
    </span>
  );
}

/** 自动放在起点，其余刻度只列设备可解码的普通档。拖动只预览，松手才向服务端换档。 */
export function SongAudioQualitySlider({
  active,
  onPreview,
  onChange,
  onToggleSpatial,
}: {
  active: SongAudioQualityPreference;
  onPreview: (value?: SongAudioQualityPreference) => void;
  onChange: (value: SongAudioQualityPreference) => void;
  onToggleSpatial: () => void;
}) {
  const levels = AUDIO_QUALITY_OPTIONS.filter(
    ({ value }) => value === "auto" || (value !== "spatial" && canDecodeQuality(value))
  );
  const dragging = useRef(false);
  const index = levels.findIndex(({ value }) => value === active);
  const spatial = active === "spatial";
  const position = spatial ? levels.length - 1 : Math.max(0, index);
  const description = qualityOption(active);
  const cancel = () => {
    dragging.current = false;
    onPreview();
  };
  return (
    <div className="relative flex items-center gap-3 px-3 pb-2.5">
      {/* 折叠区首帧不播展开，粒子的持续运动需独立启动，包括打开时已选空间音频。 */}
      <AnimatePresence>{spatial ? <SpatialAudioTrack key="spatial" /> : null}</AnimatePresence>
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
          trackClassName={cn("h-2.5", spatial && "opacity-0")}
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
          className={cn(
            "pointer-events-none absolute inset-y-0 inset-x-1.75 flex items-center justify-between",
            spatial && "invisible"
          )}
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
      <Hint label="空间音频" side="top">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="空间音频"
          aria-pressed={spatial}
          className="relative shrink-0 rounded-full bg-foreground/10 text-foreground hover:bg-accent aria-pressed:bg-foreground aria-pressed:text-background aria-pressed:shadow-sm"
          onClick={onToggleSpatial}
        >
          <Radio aria-hidden="true" className="size-4.5! [&>circle]:fill-current" />
        </Button>
      </Hint>
    </div>
  );
}
