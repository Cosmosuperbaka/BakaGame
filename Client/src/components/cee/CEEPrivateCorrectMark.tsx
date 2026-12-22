import { Check } from "lucide-react";
import { CEE_TONE_CLASS } from "./CEEComparison";

/** The same text and shape communicate an accepted exact result without identifying its answer. */
export function CEEPrivateCorrectMark() {
  return (
    <span
      className={`inline-flex w-fit items-center gap-1 rounded-md border px-2 py-1 text-xs font-medium ${CEE_TONE_CLASS.match}`}
    >
      <Check aria-hidden="true" className="size-3.5" />
      已猜中
    </span>
  );
}
