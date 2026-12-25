import { useEffect, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Skeleton } from "@/components/ui/Skeleton";
import {
  useCEETournamentStore,
  type CEETournamentPanel as Panel,
  type CEETournamentStore,
} from "@/stores/UseCEETournamentStore";
import { useCEETournamentScope } from "./CEETournamentScope";
import { CEETournamentEmpty } from "./CEETournamentShell";

/** 「数据」与「立即捡钱」只在开着时才推来：还没到先占位，要不到给重试；手上有上一份的先看着，上面说明没能更新。 */
export function CEETournamentPanel<K extends Panel>({
  panel,
  children,
}: {
  panel: K;
  children: (data: NonNullable<CEETournamentStore[K]>) => ReactNode;
}) {
  const { view } = useCEETournamentScope();
  const data = useCEETournamentStore((store) => store[panel]);
  const error = useCEETournamentStore((store) => store.panelError);
  const retry = useCEETournamentStore((store) => store.retryPanel);
  useEffect(() => useCEETournamentStore.getState().watchPanel(panel), [view.id, panel]);
  const again = (
    <Button variant="outline" size={data ? "sm" : undefined} onClick={retry}>
      重试
    </Button>
  );
  if (data)
    return (
      <>
        {error ? (
          <p
            role="status"
            className="mb-4 flex flex-wrap items-center gap-3 font-ui text-sm text-destructive"
          >
            没能更新到最新：{error.message}
            {again}
          </p>
        ) : null}
        {children(data)}
      </>
    );
  if (!error) return <Skeleton className="h-60" />;
  return (
    <CEETournamentEmpty icon={CircleAlert} action={again}>
      {error.message}
    </CEETournamentEmpty>
  );
}
