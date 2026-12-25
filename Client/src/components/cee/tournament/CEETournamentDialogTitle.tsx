import { DialogTitle } from "@/components/ui/Dialog";
import { DotSeparated } from "@/components/ui/DotSeparated";

/** 弹窗的标题：「双败淘汰赛 · 胜者组第一轮」放不下一行时只在间隔号后面折。 */
export const CEETournamentDialogTitle = ({ title }: { title: string }) => (
  <DialogTitle className="leading-snug">
    <DotSeparated items={title.split(" · ")} itemClassName="inline-block max-w-full" />
  </DialogTitle>
);
