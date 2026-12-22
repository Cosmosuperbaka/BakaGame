import { useEffect, useId, useRef, useState } from "react";

import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/Card";
import { Label } from "@/components/ui/Label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/Select";
import { toCEERecord } from "@/lib/CEEPrivateDuelView";

interface Candidate {
  readonly key: string;
  readonly label: string;
}

interface CaptureConfig {
  readonly assigned: boolean;
  readonly armed: boolean;
  readonly online: boolean;
  readonly established: boolean;
  readonly candidates: readonly Candidate[];
  readonly selectedKey: string | null;
  readonly editable: boolean;
  readonly revision?: number;
}

function decode(value: unknown): CaptureConfig | null {
  const input = toCEERecord(value);
  if (!input) return null;
  const { assigned, armed, online, candidates, selectedKey, editable, established, revision } =
    input;
  if (
    typeof assigned !== "boolean" ||
    typeof armed !== "boolean" ||
    typeof online !== "boolean" ||
    !Array.isArray(candidates) ||
    (revision !== undefined &&
      (typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0))
  )
    return null;

  const options: Candidate[] = [];
  for (const candidate of candidates) {
    const option = toCEERecord(candidate);
    if (
      !option ||
      typeof option.key !== "string" ||
      !/^[\w-]{1,128}$/u.test(option.key) ||
      typeof option.label !== "string" ||
      option.label.length > 120 ||
      !option.label.trim()
    ) {
      return null;
    }
    options.push({ key: option.key, label: option.label });
  }
  return {
    assigned,
    armed: assigned && armed,
    online: assigned && online,
    established: assigned && (established === true || online),
    candidates: options,
    selectedKey:
      typeof selectedKey === "string" && options.some(({ key }) => key === selectedKey)
        ? selectedKey
        : null,
    editable: editable !== false,
    ...(typeof revision === "number" ? { revision } : {}),
  };
}

async function fetchConfig(
  path: string,
  signal: AbortSignal,
  change?: { key: string | null; armed: boolean; expectedRevision?: number }
): Promise<CaptureConfig | null> {
  const response = await fetch(path, {
    credentials: "same-origin",
    cache: "no-store",
    signal,
    ...(change
      ? {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(change),
        }
      : {}),
  });
  return response.ok ? decode(await response.json()) : null;
}

interface CaptureConfigProps {
  matchId: string;
  locked: boolean;
}

export function CEEPrivateCaptureConfigPanel(props: CaptureConfigProps) {
  return <CaptureConfigSession key={props.matchId} {...props} />;
}

function CaptureConfigSession({ matchId, locked }: CaptureConfigProps) {
  const id = useId();
  const path = `/api/cee/private-matches/${encodeURIComponent(matchId)}/capture-config`;
  const [official, setOfficial] = useState<CaptureConfig | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const generation = useRef(0);

  useEffect(() => {
    mounted.current = true;
    let read: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (!mounted.current) return;
      if (!request.current) {
        const readGeneration = generation.current;
        read = new AbortController();
        const deadline = setTimeout(() => read?.abort(), 5000);
        try {
          const status = await fetchConfig(path, read.signal);
          if (
            mounted.current &&
            !request.current &&
            readGeneration === generation.current &&
            !read.signal.aborted
          )
            setOfficial(status);
        } catch {
          if (mounted.current && !request.current && readGeneration === generation.current)
            setOfficial(null);
        } finally {
          clearTimeout(deadline);
        }
      }
      if (mounted.current) timer = setTimeout(() => void refresh(), 1500);
    };
    void refresh();
    return () => {
      mounted.current = false;
      read?.abort();
      request.current?.abort();
      clearTimeout(timer);
    };
  }, [path]);

  const update = async (key: string | null, armed: boolean) => {
    if (locked || pending || request.current || !official?.editable) return;
    const controller = new AbortController();
    generation.current++;
    request.current = controller;
    setPending(true);
    setNotice("");
    const expectedRevision = official.revision;
    const current = () =>
      mounted.current && request.current === controller && !controller.signal.aborted;
    const matches = (next: CaptureConfig | null): next is CaptureConfig =>
      !!next &&
      next.assigned === (key !== null) &&
      next.armed === armed &&
      next.selectedKey === key &&
      (expectedRevision === undefined ||
        (next.revision !== undefined && next.revision > expectedRevision));
    const adopt = (next: CaptureConfig, recovered = false) => {
      setOfficial(next);
      setDraft(null);
      setNotice(recovered ? "已核对服务器上的直播账号设置。" : "直播账号设置已保存。");
    };
    const reconcile = async () => {
      let next: CaptureConfig | null = null;
      try {
        next = await fetchConfig(
          path,
          AbortSignal.any([controller.signal, AbortSignal.timeout(5000)])
        );
      } catch {
        // No receipt and no authoritative state; leave the draft available.
      }
      if (!current()) return;
      if (matches(next)) adopt(next, true);
      else {
        if (next) setOfficial(next);
        setNotice("未能确认保存直播账号设置，未自动重试。");
      }
    };
    try {
      const next = await fetchConfig(
        path,
        AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]),
        { key, armed, ...(expectedRevision === undefined ? {} : { expectedRevision }) }
      );
      if (!current()) return;
      if (matches(next)) adopt(next);
      else if (expectedRevision !== undefined) await reconcile();
      else setNotice("未能保存直播账号设置，请等待房间状态更新后重试。");
    } catch {
      if (current()) {
        if (expectedRevision !== undefined) await reconcile();
        else setNotice("未能保存直播账号设置，请等待房间状态更新后重试。");
      }
    } finally {
      if (current()) {
        request.current = null;
        setPending(false);
      }
    }
  };

  if (!official) return null;
  const selected = draft ?? official.selectedKey;
  const disabled = locked || !official.editable || pending;
  const currentSelection = selected === official.selectedKey && official.selectedKey !== null;
  const approvedSelection = official.candidates.some(({ key }) => key === selected);
  const capturePath = `/private-tools/cee/matches/${encodeURIComponent(matchId)}/capture-preview`;
  const copyCaptureUrl = async () => {
    try {
      await navigator.clipboard.writeText(new URL(capturePath, window.location.href).href);
      setNotice("已复制私有直播地址。");
    } catch {
      setNotice("未能复制，可手动选择链接。");
    }
  };

  return (
    <Card asChild>
      <section aria-label="指定直播账号">
        <CardHeader>
          <CardTitle as="h2">指定直播账号</CardTitle>
          <CardDescription>
            比赛无需直播。直播账号和掉线保护默认关闭，可在题目之间设置；未建立过专用采集连接，不会触发暂停。主办方掉线不单独触发暂停。
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="subtle">{official.assigned ? "已指定账号" : "未指定账号"}</Badge>
            {official.assigned ? (
              <Badge variant="subtle">
                {official.online
                  ? "直播已连接"
                  : official.established
                    ? "直播已失联"
                    : "等待首次直播连接"}
              </Badge>
            ) : null}
            {official.armed ? <Badge variant="secondary">已启用直播掉线保护</Badge> : null}
          </div>
          {official.candidates.length ? (
            <div className="space-y-2">
              <Label htmlFor={id}>直播账号</Label>
              <Select disabled={disabled} value={selected ?? ""} onValueChange={setDraft}>
                <SelectTrigger id={id}>
                  <SelectValue placeholder="选择已批准的直播账号" />
                </SelectTrigger>
                <SelectContent>
                  {official.candidates.map(({ key, label }) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">暂无可指定的直播账号。</p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={disabled || !approvedSelection || currentSelection}
              onClick={() => void update(selected, false)}
            >
              保存指定账号
            </Button>
            {official.assigned ? (
              <Button
                variant="outline"
                disabled={disabled || !currentSelection}
                onClick={() => void update(official.selectedKey, !official.armed)}
              >
                {official.armed ? "停用直播掉线保护" : "启用直播掉线保护"}
              </Button>
            ) : null}
            {official.assigned ? (
              <Button variant="ghost" disabled={disabled} onClick={() => void update(null, false)}>
                取消指定
              </Button>
            ) : null}
          </div>
          {official.assigned ? (
            <div className="space-y-2">
              <Label htmlFor={id + "-url"}>私有直播地址</Label>
              <input
                id={id + "-url"}
                className="block w-full rounded-md border bg-transparent p-2 text-sm"
                readOnly
                value={new URL(capturePath, window.location.href).href}
              />
              <Button variant="outline" onClick={() => void copyCaptureUrl()}>
                复制私有直播地址
              </Button>
            </div>
          ) : null}
          {notice ? (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          ) : null}
        </CardContent>
      </section>
    </Card>
  );
}
