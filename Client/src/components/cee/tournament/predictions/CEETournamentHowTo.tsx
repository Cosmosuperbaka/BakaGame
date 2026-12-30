import { useId, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CircleQuestionMark } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { CollapsibleRegion, DisclosureChevron } from "@/components/ui/Collapsible";
import { fadeSwap } from "@/lib/motion/NamedMoves";
import { CEETournamentTips, type CEETournamentTip } from "../CEETournamentTips";

/** 一句话说清这一栏怎么办，细则展开看。 */
export function CEETournamentHowTo({
  tips,
  children,
}: {
  tips: readonly CEETournamentTip[];
  children: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="font-ui">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 text-sm text-muted-foreground">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={children}
              variants={fadeSwap}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {children}
            </motion.p>
          </AnimatePresence>
        </div>
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={open}
          aria-controls={id}
          className="-mr-2 shrink-0 text-muted-foreground aria-expanded:text-foreground"
          onClick={() => setOpen(!open)}
        >
          <CircleQuestionMark aria-hidden="true" />
          怎么玩
          <DisclosureChevron open={open} />
        </Button>
      </div>
      <CollapsibleRegion open={open} id={id}>
        <CEETournamentTips tips={tips} className="border-l py-1 pl-4" />
      </CollapsibleRegion>
    </div>
  );
}
