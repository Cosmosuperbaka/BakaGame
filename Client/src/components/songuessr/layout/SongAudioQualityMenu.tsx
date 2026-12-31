import { useId, useRef, useState } from "react";
import * as Popover from "@radix-ui/react-popover";
import { AnimatePresence, motion } from "framer-motion";
import { AudioLines, Check } from "lucide-react";
import type { SongAudioQualityPreference } from "@bakagame/shared";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import type { SongAudioQualityState } from "@/hooks/UseSongAudioQuality";
import { popover } from "@/lib/motion/Choreography";
import { headerTappable, iconTappable, tappable } from "@/lib/motion/Feedback";
import {
  AUDIO_QUALITY_OPTIONS,
  canDecodeQuality,
  qualityGroup,
  qualityOption,
} from "@/lib/SongAudioQuality";
import { cn } from "@/lib/Utils";
import { SongAudioQualitySlider } from "./SongAudioQualitySlider";

export interface AudioQualityControlProps {
  quality: SongAudioQualityPreference;
  onQualityChange: (value: SongAudioQualityPreference) => void;
  qualityState?: SongAudioQualityState;
}

/** 勾跟在偏好名称后，临时降档只在实际播放的那一行标声波。 */
function QualityList({
  quality,
  actual,
  onQualityChange,
  close,
}: AudioQualityControlProps & { actual: SongAudioQualityPreference; close: () => void }) {
  const group = useId();
  return (
    <div role="radiogroup" aria-label="播放音质" className="border-t p-1">
      {AUDIO_QUALITY_OPTIONS.map(({ value, label, spec, size }) => {
        const supported = value === "auto" || value === "spatial" || canDecodeQuality(value);
        const selected = value === quality;
        const playing = actual !== quality && value === actual;
        const descriptionId = `${group}-${value}`;
        return (
          <div key={value} className={value === "spatial" ? "mt-1 border-t pt-1" : undefined}>
            <motion.label
              tabIndex={-1}
              {...(supported ? tappable : undefined)}
              className={cn(
                "relative flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1.5 text-sm transition-colors",
                selected && "bg-accent",
                supported ? "cursor-pointer hover:bg-accent" : "cursor-not-allowed opacity-50"
              )}
            >
              <input
                type="radio"
                className="sr-only"
                name={group}
                value={value}
                checked={selected}
                aria-label={label}
                aria-describedby={descriptionId}
                disabled={!supported}
                onChange={() => onQualityChange(value)}
                onClick={(event) => {
                  if (event.detail > 0) close();
                }}
              />
              {label}
              {selected ? <Check className="size-3.5 shrink-0" aria-hidden="true" /> : null}
              {playing ? (
                <AudioLines className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
              ) : null}
              <span
                id={descriptionId}
                className="ml-auto flex items-center gap-2 font-sans text-xs text-muted-foreground tabular-nums"
              >
                {playing ? <span className="sr-only">本曲播放</span> : null}
                <span>{supported ? spec : "此设备不支持"}</span>
                <span className="w-17 text-right">{size}</span>
              </span>
            </motion.label>
          </div>
        );
      })}
    </div>
  );
}

function playingQuality(state: SongAudioQualityState, preference: SongAudioQualityPreference) {
  if (state.kind === "ready") return qualityGroup(state.actual);
  if (state.kind === "fallback") return state.actual ? qualityGroup(state.actual) : "auto";
  return preference;
}

const fallbackLabels = {
  unavailable: "本曲暂无此音质",
  unsupported: "设备不支持",
  platform: "平台请求失败",
  failed: "切换失败",
};

/** 在同一个浮层内切换滑杆和完整列表，收起后下次始终从滑杆开始。 */
export function SongAudioQualityMenu({
  quality,
  onQualityChange,
  qualityState = { kind: "default" },
}: AudioQualityControlProps) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState<SongAudioQualityPreference>();
  const contentId = useId();
  const lastStereo = useRef<SongAudioQualityPreference>("auto");
  const label = qualityOption(quality).label;
  const pending = qualityState.kind === "resolving";
  const actual = playingQuality(qualityState, quality);
  const reason = qualityState.kind === "fallback" ? `${fallbackLabels[qualityState.reason]}，` : "";
  const status = actual !== quality ? `${reason}本曲播放${qualityOption(actual).label}` : undefined;
  const option = qualityOption(preview ?? quality);
  const select = (value: SongAudioQualityPreference) => {
    setPreview(undefined);
    if (value === quality) return;
    if (quality !== "spatial") lastStereo.current = quality;
    onQualityChange(value);
  };
  return (
    <Popover.Root
      open={open}
      onOpenChange={(value) => {
        if (value) {
          setExpanded(false);
          setPreview(undefined);
        }
        setOpen(value);
      }}
    >
      <Popover.Trigger asChild>
        <motion.button
          type="button"
          {...iconTappable}
          aria-label={pending ? `播放音质：正在换到${label}` : `播放音质：${label}`}
          aria-description={status}
          aria-busy={pending || undefined}
          className={cn(
            "flex h-7 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-2 font-ui text-xs font-semibold transition-colors hover:bg-accent data-[state=open]:bg-accent",
            pending ? "text-muted-foreground motion-safe:animate-breathe" : "text-foreground"
          )}
        >
          {label}
        </motion.button>
      </Popover.Trigger>
      <AnimatePresence>
        {open ? (
          <Popover.Portal forceMount>
            <Popover.Content
              forceMount
              asChild
              side="bottom"
              align="end"
              sideOffset={6}
              collisionPadding={8}
              aria-label="播放音质"
            >
              <motion.div
                variants={popover}
                initial="initial"
                animate="animate"
                exit="exit"
                className="z-popover w-72 max-w-(--radix-popover-content-available-width) max-h-(--radix-popover-content-available-height) origin-(--radix-popover-content-transform-origin) overflow-y-auto overscroll-contain floating-surface shadow-md scrollbar-hidden"
              >
                <motion.button
                  type="button"
                  {...headerTappable}
                  aria-label={expanded ? "收起音质列表" : `查看全部音质，当前${option.label}`}
                  aria-expanded={expanded}
                  aria-controls={expanded ? contentId : undefined}
                  onClick={() => setExpanded(!expanded)}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-1.5 px-3 pt-2.5 transition-colors hover:bg-accent/40 focus-visible:-outline-offset-2",
                    expanded ? "pb-2.5" : "flex-col gap-0.5 pb-1.5"
                  )}
                >
                  <span
                    className={cn(
                      "text-sm font-semibold",
                      !expanded && option.value === "spatial" && "text-primary"
                    )}
                  >
                    {expanded ? "播放音质" : option.label}
                  </span>
                  <span
                    className={cn(
                      "flex items-center gap-1 font-sans text-xs text-muted-foreground tabular-nums",
                      expanded && "ml-auto"
                    )}
                  >
                    {expanded ? "按 4 分钟估算" : `${option.spec} · ${option.size} / 4 分钟`}
                    <DisclosureChevron open={expanded} iconClassName="size-3.5" />
                  </span>
                  {!expanded && !preview && status ? (
                    <span className="inline-flex items-center gap-1 font-ui text-2xs text-muted-foreground">
                      <AudioLines className="size-3 text-primary" aria-hidden="true" />
                      {status}
                    </span>
                  ) : null}
                </motion.button>
                <CollapsibleRegion open={!expanded}>
                  <SongAudioQualitySlider
                    active={option.value}
                    onPreview={setPreview}
                    onChange={select}
                    onToggleSpatial={() =>
                      select(quality === "spatial" ? lastStereo.current : "spatial")
                    }
                  />
                </CollapsibleRegion>
                <CollapsibleRegion open={expanded} id={contentId}>
                  <QualityList
                    quality={quality}
                    actual={actual}
                    onQualityChange={select}
                    close={() => setOpen(false)}
                  />
                </CollapsibleRegion>
              </motion.div>
            </Popover.Content>
          </Popover.Portal>
        ) : null}
      </AnimatePresence>
    </Popover.Root>
  );
}
