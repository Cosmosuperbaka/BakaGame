import { AnimatePresence, motion } from "framer-motion";
import { AudioLines, CircleAlert, Play, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Spinner } from "@/components/ui/Spinner";
import { AGENT_AUDIO_ATTRIBUTE } from "@/lib/AgentAudioClip";
import type { ClipCue } from "@/lib/ClipPlayback";
import { readoutSwap } from "@/lib/motion/NamedMoves";

const STATUS: Record<ClipCue, string> = {
  loading: "音频加载中",
  error: "音频加载失败",
  idle: "等待播放",
  paused: "已暂停",
  playing: "正在播放",
  completed: "播放结束",
};

interface SongAudioCueProps {
  cue: ClipCue;
  onPlay: () => void;
  onRetry: () => void;
}

const playControl = {
  "data-agent-control": "song.audio.play",
  [AGENT_AUDIO_ATTRIBUTE]: "",
};

function CueFace({ cue, onPlay, onRetry }: SongAudioCueProps) {
  switch (cue) {
    case "loading":
      return (
        <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center">
          <Spinner className="text-primary" />
        </span>
      );
    case "error":
      return (
        <Button variant="outline" size="sm" onClick={onRetry} data-agent-control="song.audio.retry">
          <CircleAlert className="text-destructive" aria-hidden="true" />
          加载失败，重试
        </Button>
      );
    case "idle":
      return (
        <Button size="sm" onClick={onPlay} {...playControl}>
          <Play aria-hidden="true" />
          播放片段
        </Button>
      );
    case "playing":
      return (
        <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center text-primary">
          <AudioLines className="h-4 w-4" />
        </span>
      );
    case "paused":
    case "completed": {
      const Icon = cue === "paused" ? Play : RotateCcw;
      return (
        <Button
          variant="ghost"
          size="icon-sm"
          onClick={onPlay}
          aria-label={cue === "paused" ? "接着放" : "重播音频"}
          {...playControl}
        >
          <Icon className="h-4 w-4" />
        </Button>
      );
    }
  }
}

/**
 * 歌词卡、答案卡右上角的音频状态。失败与待播放（自动播放被浏览器拦下）要人动手，给带文字的按钮；
 * 加载中、播放中只是状态，播放中用声波图标而不是转圈，免得读成还在加载。
 * 各态以 readoutSwap 交替，状态变化由视觉隐藏的 status 区读出。
 */
export function SongAudioCue(props: SongAudioCueProps) {
  const { cue } = props;
  return (
    <div className="relative flex min-h-8 shrink-0 items-center justify-end">
      <span role="status" className="sr-only">
        {STATUS[cue]}
      </span>
      <AnimatePresence initial={false} mode="popLayout">
        <motion.div
          key={cue}
          variants={readoutSwap}
          initial="initial"
          animate="animate"
          exit="exit"
          className="flex"
        >
          <CueFace {...props} />
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
