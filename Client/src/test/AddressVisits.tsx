import { useEffect } from "react";
import { useLocation } from "react-router";

/** 地址每改写一次就把那一次的键报出去，数得出写了几次。 */
export function AddressVisits({ onVisit }: { onVisit: (key: string) => void }) {
  const { key } = useLocation();
  useEffect(() => onVisit(key), [key, onVisit]);
  return null;
}
