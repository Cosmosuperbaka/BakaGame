import { useEffect, useRef } from "react";
import { useLocation } from "react-router";

/**
 * 一组写在地址里的页签，各记着自己离开时的整个地址：切回去还停在原来那一块、原来的筛选上；从别处跳进来的以跳的为准。
 * `place` 是此刻开着的那一个；地址不归这组页签管时给 null。没去过的返回 null。
 */
export function useAddressMemory(place: string | null) {
  const { pathname, search } = useLocation();
  const addresses = useRef(new Map<string, string>());
  useEffect(() => {
    if (place !== null) addresses.current.set(place, pathname + search);
  }, [place, pathname, search]);
  return (next: string) => addresses.current.get(next) ?? null;
}
