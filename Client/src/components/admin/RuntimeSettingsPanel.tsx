import { useId, useState } from "react";
import { TriangleAlert } from "lucide-react";
import type { AdminRuntimeSetting } from "@bakagame/shared";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import { ConfirmDialog } from "@/components/common/ConfirmDialog";
import { SettingTextField } from "@/components/common/room/settings/TextFields";
import { AdminFormDialog, AdminPanelHeader, QueryState } from "@/components/admin/AdminParts";
import { useAdminAction, useAdminQuery } from "@/hooks/UseAdminQuery";
import { usePanelDialog } from "@/hooks/UsePanelDialog";
import { apiErrorMessage } from "@/lib/Api";
import { formatMoment } from "@/lib/AdminFormat";
import { adminQueries } from "@/lib/AdminQueries";
import { adminWrites } from "@/lib/AdminWrites";

type Group = "entry" | "music" | "client" | "test";

/** 一组里各项后果相同时只在组名下说一次；含义各不相同的跟在各自名字下面。 */
const GROUPS: Array<{ id: Group; title: string; note?: string }> = [
  {
    id: "entry",
    title: "玩法入口",
    note: "关掉后首页入口变灰，也不能再开新的；正在玩的不受影响。",
  },
  { id: "music", title: "音乐来源" },
  {
    id: "client",
    title: "客户端最低版本",
    note: "低于这个版本进不了反作弊房，也打不了排位赛。",
  },
  { id: "test", title: "测试" },
];

const GROUP_OF: Record<AdminRuntimeSetting["key"], Group> = {
  enableFakerEntry: "entry",
  enableSongSoloEntry: "entry",
  enableSongMultiplayerEntry: "entry",
  enableCeeMultiplayerEntry: "entry",
  enableCeeRankedEntry: "entry",
  enableCeeTournamentEntry: "entry",
  enableGeneralUnblock: "music",
  enableAnonymousQqSearch: "music",
  clientMinDesktopVersion: "client",
  clientMinMobileVersion: "client",
  enableTestRooms: "test",
};

/** 后果与同组的不一样，组名下那句管不到它们：只关首页入口，不拦已经在排位页面或赛事里的人。 */
const HAS_OWN_NOTE: ReadonlySet<AdminRuntimeSetting["key"]> = new Set([
  "enableCeeRankedEntry",
  "enableCeeTournamentEntry",
]);

const isOn = (item: AdminRuntimeSetting) => item.effectiveValue === "true";

/** 存着的值与实际生效的对不上：它已经通不过现在的校验，服务端按默认值执行。 */
const isUnreadable = (item: AdminRuntimeSetting) =>
  item.storedValue !== null && item.storedValue !== item.effectiveValue;

/** 谁在什么时候动过。名字多长都在自己这一行里折行，不和右边的开关争宽度。 */
function LastChange({ item }: { item: AdminRuntimeSetting }) {
  if (isUnreadable(item))
    return (
      <p className="mt-1 flex items-start gap-1 text-xs text-warning">
        <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        之前保存的值读不懂，现在按默认执行
      </p>
    );
  if (!item.updatedAt) return null;
  const action = item.kind === "version" ? "修改" : isOn(item) ? "打开" : "关掉";
  return (
    <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">
      {formatMoment(item.updatedAt)}
      {item.updatedBy ? (
        <>
          ，由 <span className="text-foreground">{item.updatedBy}</span>
        </>
      ) : null}{" "}
      {action}
    </p>
  );
}

function SettingItem({
  item,
  withNote,
  disabled,
  onChange,
}: {
  item: AdminRuntimeSetting;
  withNote: boolean;
  disabled: boolean;
  onChange: () => void;
}) {
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 px-4 py-3">
      <div>
        <p className="text-sm font-medium">{item.title}</p>
        {withNote ? (
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{item.note}</p>
        ) : null}
        <LastChange item={item} />
      </div>
      {item.kind === "boolean" ? (
        <Switch
          aria-label={item.title}
          checked={isOn(item)}
          disabled={disabled}
          onCheckedChange={onChange}
        />
      ) : (
        <div className="flex flex-col items-end gap-1.5 sm:flex-row sm:items-center sm:gap-3">
          <span className="text-sm tabular-nums">
            {item.effectiveValue ? `${item.effectiveValue} 以上` : "不限制"}
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-label={`修改${item.title}最低版本`}
            disabled={disabled}
            onClick={onChange}
          >
            修改
          </Button>
        </div>
      )}
    </li>
  );
}

function VersionDialog({ item, onClose }: { item: AdminRuntimeSetting; onClose: () => void }) {
  const [value, setValue] = useState(item.effectiveValue);
  const action = useAdminAction();
  const save = async () => {
    const saved = await action.run(
      "save",
      () => adminWrites.updateSetting({ key: item.key, value }),
      "没有保存成功，请稍后重试"
    );
    if (saved) onClose();
  };
  return (
    <AdminFormDialog
      title={`${item.title}最低版本`}
      description={item.note}
      busy={Boolean(action.busy)}
      error={action.error}
      submitLabel="保存"
      onClose={onClose}
      onSubmit={() => void save()}
    >
      <SettingTextField
        label="最低版本"
        value={value}
        onChange={setValue}
        placeholder="例如 0.1.2"
        maxLength={64}
        description={`空着就是不限制。默认${item.defaultValue ? `是 ${item.defaultValue}` : "不限制"}。`}
        action={
          value === item.defaultValue ? undefined : (
            <Button type="button" variant="outline" onClick={() => setValue(item.defaultValue)}>
              恢复默认
            </Button>
          )
        }
      />
    </AdminFormDialog>
  );
}

/**
 * 功能开关：改完马上生效，不用重新部署。值存在数据库里，环境变量里的同名项只是默认值
 * （见 Server/docs/Database.md）；本进程立刻生效，其余分片按缓存周期跟上。
 */
export function RuntimeSettingsPanel() {
  const query = useAdminQuery(adminQueries.settings(), "功能开关没有读出来");
  const dialog = usePanelDialog<AdminRuntimeSetting>();
  const changing = dialog.value;
  const headingId = useId();
  const items = query.data ?? [];

  const toggling = changing?.kind === "boolean" ? changing : null;
  const next = toggling ? !isOn(toggling) : false;
  const verb = next ? "打开" : "关掉";
  const toggle = async () => {
    if (!toggling) return null;
    try {
      await adminWrites.updateSetting({ key: toggling.key, value: String(next) });
      return null;
    } catch (cause) {
      return apiErrorMessage(cause, `没有${verb}成功，请稍后重试`);
    }
  };

  return (
    // 限宽：名字在左、开关在右，离得太远就要用手指着看哪个开关管哪一行。
    <div className="max-w-2xl">
      <AdminPanelHeader title="功能开关" query={query} />
      <QueryState query={query} empty={!items.length} emptyText="没有可以调整的开关" />
      <div className="grid gap-6">
        {GROUPS.map((group) => {
          const members = items.filter((item) => GROUP_OF[item.key] === group.id);
          if (!members.length) return null;
          return (
            <section key={group.id} aria-labelledby={`${headingId}-${group.id}`}>
              <h3 id={`${headingId}-${group.id}`} className="text-sm font-semibold">
                {group.title}
              </h3>
              {group.note ? (
                <p className="mt-0.5 text-xs text-muted-foreground">{group.note}</p>
              ) : null}
              <ul className="mt-2 divide-y divide-border rounded-md border bg-card shadow-2xs">
                {members.map((item) => (
                  <SettingItem
                    key={item.key}
                    item={item}
                    withNote={!group.note || HAS_OWN_NOTE.has(item.key)}
                    disabled={query.outdated}
                    onChange={() => dialog.show(item)}
                  />
                ))}
              </ul>
            </section>
          );
        })}
      </div>
      <ConfirmDialog
        key={`toggle-${dialog.key}`}
        open={toggling !== null}
        onOpenChange={(open) => {
          if (!open) dialog.close();
        }}
        title={`${verb}${toggling?.title ?? ""}？`}
        description={toggling?.note ?? ""}
        confirmLabel={verb}
        // 离开默认状态的那一下才用危险色；恢复原样不必吓人。
        destructive={toggling !== null && String(next) !== toggling.defaultValue}
        onConfirm={toggle}
      />
      {changing?.kind === "version" ? (
        <VersionDialog key={`version-${dialog.key}`} item={changing} onClose={dialog.close} />
      ) : null}
    </div>
  );
}
