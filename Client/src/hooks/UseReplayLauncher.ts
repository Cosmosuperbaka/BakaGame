import { useEffect, useRef, useState } from "react";
import { useShellBack } from "@/hooks/UseShellBack";
import { apiErrorMessage } from "@/lib/Api";

/**
 * 「看回放」按钮背后的那套状态：点下去先把内容取齐（按钮转圈），再揭开放映；取过一次就留着，再点直接打开。
 * `load` 给 `null` 表示现在还没有可看的，按 `emptyText` 说明。
 */
export function useReplayLauncher<Opened>(
  load: (signal: AbortSignal) => Promise<Opened | null>,
  {
    emptyText,
    errorText = (cause) => apiErrorMessage(cause, "回放没有打开，再试一次"),
    onError,
  }: {
    emptyText: string;
    /** 没取到时怎么说；缺省按接口的报错。 */
    errorText?: (cause: unknown) => string;
    onError: (message: string) => void;
  }
) {
  const [loading, setLoading] = useState(false);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const close = () => {
    // 从直链进入时，加载遮罩也能退出。迟到的结果不能再打开放映或报错。
    request.current?.abort();
    request.current = null;
    setLoading(false);
    setOpen(false);
  };
  useShellBack(close, open);

  const launch = async () => {
    if (opened) return setOpen(true);
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoading(true);
    try {
      const next = await load(controller.signal);
      if (controller.signal.aborted) return;
      if (next === null) onError(emptyText);
      else {
        setOpened(() => next);
        setOpen(true);
      }
    } catch (cause) {
      if (controller.signal.aborted) return;
      onError(errorText(cause));
    }
    request.current = null;
    setLoading(false);
  };
  return { trigger, loading, opened, open, launch, close };
}
