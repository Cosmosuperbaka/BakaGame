import { useId, useState } from "react";
import { Trash2 } from "lucide-react";
import { PUBLIC_STATUS_COMPONENT_IDS } from "@bakagame/shared/values";
import type {
  PublicStatusComponentId,
  PublicStatusEvent,
  PublicStatusIncidentKind,
} from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Textarea } from "@/components/ui/Textarea";
import { ToggleChip } from "@/components/ui/ToggleChip";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { SettingValue, StackedField } from "@/components/common/room/settings/Layout";
import { SettingSelect } from "@/components/common/room/settings/ChoiceFields";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { AdminFormDialog } from "@/components/admin/AdminParts";
import { useAdminAction } from "@/hooks/UseAdminQuery";
import { adminWrites } from "@/lib/AdminWrites";
import { apiErrorMessage } from "@/lib/Api";
import {
  STATUS_COMPONENT_LABELS,
  STATUS_EVENT_KIND_LABELS,
  STATUS_EVENT_STATUS_LABELS,
  STATUS_EVENT_STEPS,
} from "@/lib/SystemStatus";
import { serverNow } from "@/stores/UseServerClock";

const KIND_OPTIONS = (["incident", "maintenance"] as const).map((value) => ({
  value,
  label: STATUS_EVENT_KIND_LABELS[value],
}));

const stepOptions = (kind: PublicStatusIncidentKind) =>
  STATUS_EVENT_STEPS[kind].map((value) => ({ value, label: STATUS_EVENT_STATUS_LABELS[value] }));

// 后台的时刻都按北京时间写，填的时候也按北京时间算，不随浏览器所在时区漂移。北京时间没有夏令时。
const BEIJING_OFFSET_MS = 8 * 3_600_000;

/** 时刻 → `datetime-local` 输入框的值，精确到分。 */
const toInputValue = (ms: number): string =>
  new Date(ms + BEIJING_OFFSET_MS).toISOString().slice(0, 16);

const fromInputValue = (value: string): number | null => {
  const ms = Date.parse(`${value}Z`);
  return Number.isNaN(ms) ? null : ms - BEIJING_OFFSET_MS;
};

interface Draft {
  kind: PublicStatusIncidentKind;
  /** 只有修改时能选；新发的由服务端定在第一档。 */
  status: PublicStatusEvent["status"];
  title: string;
  body: string;
  components: PublicStatusComponentId[];
  startedAt: string;
  plannedEndAt: string;
}

const draftOf = (event: PublicStatusEvent | null): Draft => ({
  kind: event?.kind ?? "incident",
  status: event?.status ?? "investigating",
  title: event?.title ?? "",
  body: event?.body ?? "",
  components: event?.components ?? [],
  startedAt: toInputValue(event?.startedAt ?? serverNow()),
  plannedEndAt: event?.plannedEndAt ? toInputValue(event.plannedEndAt) : "",
});

/** 受影响的部分，多选；一个都不选就是全站，所以「全站」自己也是一枚。 */
function AffectedChips({
  selected,
  onChange,
}: {
  selected: PublicStatusComponentId[];
  onChange: (next: PublicStatusComponentId[]) => void;
}) {
  const labelId = useId();
  // 未选态的虚线取弱前景色：描边色在暗色弹窗底上几乎看不见，胶囊只剩一行字。
  const idle = "border-muted-foreground/40";
  return (
    <div role="group" aria-labelledby={labelId} className="grid gap-2">
      <span id={labelId} className="font-serif text-sm leading-snug">
        影响哪些功能
      </span>
      <div className="flex flex-wrap gap-1.5">
        <ToggleChip
          pressed={!selected.length}
          idleClassName={idle}
          onPressedChange={() => onChange([])}
        >
          全站
        </ToggleChip>
        {PUBLIC_STATUS_COMPONENT_IDS.map((id) => (
          <ToggleChip
            key={id}
            pressed={selected.includes(id)}
            idleClassName={idle}
            onPressedChange={(pressed) =>
              onChange(pressed ? [...selected, id] : selected.filter((item) => item !== id))
            }
          >
            {STATUS_COMPONENT_LABELS[id]}
          </ToggleChip>
        ))}
      </div>
    </div>
  );
}

function MomentField({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
}) {
  const id = useId();
  return (
    <StackedField label={label} htmlFor={id}>
      <Input
        id={id}
        type="datetime-local"
        value={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
    </StackedField>
  );
}

/** 只交动过的字段：打开期间别人改了别的地方，不会被这边的旧内容盖回去。 */
const changesOf = (before: Draft, draft: Draft) => ({
  ...(draft.status === before.status ? {} : { status: draft.status }),
  ...(draft.title === before.title ? {} : { title: draft.title.trim() }),
  ...(draft.body === before.body ? {} : { body: draft.body.trim() }),
  ...(draft.components === before.components ? {} : { components: draft.components }),
  ...(draft.startedAt === before.startedAt ? {} : { startedAt: fromInputValue(draft.startedAt)! }),
  ...(draft.plannedEndAt === before.plannedEndAt
    ? {}
    : { plannedEndAt: fromInputValue(draft.plannedEndAt) }),
});

/** 删之前再问一遍。叠在修改的表单上面：只是点错了的话，退回去内容还在。 */
function RemoveEvent({
  event,
  disabled,
  onRemoved,
}: {
  event: PublicStatusEvent;
  disabled: boolean;
  onRemoved: () => void;
}) {
  const [asking, setAsking] = useState(false);
  const remove = async () => {
    try {
      await adminWrites.removeStatusEvent({ id: event.id });
    } catch (cause) {
      return apiErrorMessage(cause, "没有删除成功，请稍后重试");
    }
    onRemoved();
    return null;
  };
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        className="-ml-3 text-destructive hover:bg-destructive/10 hover:text-destructive"
        disabled={disabled}
        onClick={() => setAsking(true)}
      >
        <Trash2 />
        删除这条公告
      </Button>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title="删除这条公告？"
        description={`「${event.title}」会从服务状态页上消失，删掉就找不回来了。`}
        confirmLabel="删除"
        onConfirm={remove}
      />
    </>
  );
}

/** 发布与修改共用一张表单：修改时类型定了不能换，多一个进度和删除。`event` 为空就是新发一条。 */
export function EventDialog({
  event,
  onClose,
}: {
  event: PublicStatusEvent | null;
  onClose: () => void;
}) {
  const [before] = useState(() => draftOf(event));
  const [draft, setDraft] = useState(before);
  // 只在动过之后才标红：表单一打开就是一圈红框，读作「已经填错了」。
  const [bodyTouched, setBodyTouched] = useState(false);
  const bodyId = useId();
  const kindId = useId();
  const action = useAdminAction();
  const patch = (next: Partial<Draft>) => setDraft((current) => ({ ...current, ...next }));

  const maintenance = draft.kind === "maintenance";
  const startedAt = fromInputValue(draft.startedAt);
  const plannedEndAt = fromInputValue(draft.plannedEndAt);
  const endsTooEarly = startedAt !== null && plannedEndAt !== null && plannedEndAt <= startedAt;
  const changes = changesOf(before, draft);
  const incomplete =
    !draft.title.trim() ||
    !draft.body.trim() ||
    startedAt === null ||
    (maintenance && (plannedEndAt === null || endsTooEarly));

  const save = async () => {
    const saved = await action.run(
      "save",
      () =>
        event
          ? adminWrites.updateStatusEvent({ id: event.id, ...changes })
          : adminWrites.createStatusEvent({
              kind: draft.kind,
              title: draft.title.trim(),
              body: draft.body.trim(),
              components: draft.components,
              startedAt: startedAt!,
              plannedEndAt: maintenance ? plannedEndAt : null,
            }),
      event ? "没有保存成功，请稍后重试" : "没有发布成功，请稍后重试"
    );
    if (saved) onClose();
  };

  return (
    <AdminFormDialog
      title={event ? "修改公告" : "发布公告"}
      description={`${event ? "保存" : "发布"}后玩家会在服务状态页看到。`}
      busy={Boolean(action.busy)}
      error={action.error}
      submitLabel={event ? "保存" : "发布"}
      submitDisabled={incomplete || (event !== null && !Object.keys(changes).length)}
      onClose={onClose}
      onSubmit={() => void save()}
    >
      {event ? (
        <SettingValue label="类型" value={STATUS_EVENT_KIND_LABELS[event.kind]} />
      ) : (
        // 标签在上、选项靠左，和下面的字段一致；左右分列的设置行在窄屏会把凹槽折到右边。
        <div className="grid justify-items-start gap-2">
          <span id={kindId} className="font-serif text-sm leading-snug">
            类型
          </span>
          <SegmentedControl
            aria-labelledby={kindId}
            value={draft.kind}
            options={KIND_OPTIONS}
            onValueChange={(kind) => patch({ kind })}
          />
        </div>
      )}
      {event ? (
        <SettingSelect
          label="进度"
          value={draft.status}
          options={stepOptions(draft.kind)}
          onChange={(status) => patch({ status: status as Draft["status"] })}
        />
      ) : null}
      <SettingTextField
        label="公告标题"
        value={draft.title}
        onChange={(title) => patch({ title })}
        placeholder={maintenance ? "例如：今晚升级数据库" : "例如：网易云的歌放不出来"}
        maxLength={120}
      />
      <StackedField label="想告诉玩家什么" htmlFor={bodyId}>
        <Textarea
          id={bodyId}
          value={draft.body}
          maxLength={4000}
          placeholder={
            maintenance ? "哪些功能会停、大概停多久" : "哪里出了问题、现在能怎么办、大概什么时候好"
          }
          aria-invalid={(bodyTouched && !draft.body.trim()) || undefined}
          onChange={({ target }) => {
            setBodyTouched(true);
            patch({ body: target.value });
          }}
        />
      </StackedField>
      <AffectedChips selected={draft.components} onChange={(components) => patch({ components })} />
      <MomentField
        label="从什么时候开始"
        value={draft.startedAt}
        onChange={(value) => patch({ startedAt: value })}
      />
      {maintenance ? (
        <MomentField
          label="预计什么时候结束"
          value={draft.plannedEndAt}
          onChange={(value) => patch({ plannedEndAt: value })}
          error={endsTooEarly ? "要晚于开始时间" : null}
        />
      ) : null}
      {event ? (
        <RemoveEvent event={event} disabled={Boolean(action.busy)} onRemoved={onClose} />
      ) : null}
    </AdminFormDialog>
  );
}
