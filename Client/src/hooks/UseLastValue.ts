import { useState } from "react";

/** 弹窗关上时内容先没了，退场动画还要接着画原来那一份：空着的时候给最后一个不为空的值。 */
export function useLastValue<T>(value: T | null): T | null {
  const [last, setLast] = useState(value);
  if (value !== null && value !== last) setLast(value);
  return value ?? last;
}
