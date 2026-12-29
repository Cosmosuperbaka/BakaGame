import { useRef, type PointerEvent } from "react";

const nodesOf = (root: Element, id: string) => {
  const safe = CSS.escape(id);
  return root.querySelectorAll(`[data-entrant="${safe}"], [data-entrants~="${safe}"]`);
};

/**
 * 指着某一方时，同一张图里他出现过的场次与走过的连线一起亮起来（`data-[lit]:` 样式）。
 * 直接改属性：几百张卡片不跟着指针重渲染。把返回值铺在图的容器上，各处标上 `data-entrant`。
 */
export function useCEEEntrantSpotlight<T extends HTMLElement>() {
  const lit = useRef<string | null>(null);
  const light = (root: T, id: string | null) => {
    if (id === lit.current) return;
    for (const node of root.querySelectorAll("[data-lit]")) node.removeAttribute("data-lit");
    if (id) for (const node of nodesOf(root, id)) node.setAttribute("data-lit", "");
    lit.current = id;
  };
  return {
    onPointerOver: ({ currentTarget, target }: PointerEvent<T>) => {
      const node = (target as Element).closest<HTMLElement>("[data-entrant]");
      light(currentTarget, node?.dataset.entrant ?? null);
    },
    onPointerLeave: ({ currentTarget }: PointerEvent<T>) => light(currentTarget, null),
  };
}
