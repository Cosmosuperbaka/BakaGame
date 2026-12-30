import { useState, type ReactNode } from "react";
import { useBangumiImageUrls } from "@/lib/BangumiImages";

interface BangumiImageProps {
  src: string;
  className: string;
  fallback: ReactNode;
  loading?: "lazy" | "eager";
}

function ImageAttempt({ src, className, fallback, loading }: BangumiImageProps) {
  const [first, alternate] = useBangumiImageUrls(src);
  // 未完成时跟随测速。成功后锁定已显示的那一张，失败则只换一次，避免两边来回请求。
  const [pinned, setPinned] = useState<string | null>();
  if (pinned === null) return fallback;
  const url = pinned ?? first;
  return (
    <img
      key={url}
      src={url}
      alt=""
      className={className}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onLoad={() => setPinned(url)}
      onError={() => setPinned(pinned === undefined && alternate ? alternate : null)}
    />
  );
}

/** 新图和升级后的大图各有一次独立的回退机会。 */
export function BangumiImage(props: BangumiImageProps) {
  return <ImageAttempt key={props.src} {...props} />;
}
