export const SENSITIVE_SELECTOR = "[data-agent-sensitive]";
const OFF_LIMITS_SELECTOR = `${SENSITIVE_SELECTOR},[data-agent-layer]`;

const SKIPPED_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "NOSCRIPT",
  "TEMPLATE",
  "AUDIO",
  "VIDEO",
  "CANVAS",
  "IFRAME",
  "OBJECT",
  "EMBED",
]);

/** 屏幕阅读器专用文本：布局上压成一个像素，人类看不到。 */
const isVisuallyClipped = (element: HTMLElement, style: CSSStyleDeclaration): boolean => {
  if (style.position !== "absolute") return false;
  const rect = element.getBoundingClientRect();
  return rect.width <= 1 && rect.height <= 1;
};

export const isHiddenFromHuman = (element: HTMLElement, style: CSSStyleDeclaration): boolean =>
  SKIPPED_TAGS.has(element.tagName) ||
  Boolean(element.hidden) ||
  element.hasAttribute("inert") ||
  element.getAttribute("aria-hidden") === "true" ||
  element.matches(OFF_LIMITS_SELECTOR) ||
  style.display === "none" ||
  style.visibility === "hidden" ||
  style.visibility === "collapse" ||
  style.opacity === "0" ||
  (style.filter ?? "").includes("blur") ||
  isVisuallyClipped(element, style);

/**
 * 人类此刻能不能操作这个元素：隐藏、敏感区域与接管层都不算。
 * 与读视图共用同一个「对人不可见」判据，沿祖先链逐个核对：视图里没有列出的控件，
 * 即使 Agent 猜中它的语义名也操作不了。
 */
export const isOperable = (element: HTMLElement): boolean => {
  if (!element.isConnected) return false;
  if (
    typeof element.checkVisibility === "function" &&
    !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  ) {
    return false;
  }
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (isHiddenFromHuman(node, getComputedStyle(node))) return false;
  }
  return true;
};

export const namedControls = (id: string): HTMLElement[] =>
  [...document.querySelectorAll<HTMLElement>("[data-agent-control]")].filter(
    (element) => element.dataset.agentControl === id
  );

/** 焦点框用：刷新后只剩语义 id 可用，节点还没渲染出来就返回空，由焦点层继续等。 */
export const findControlForFocus = (id: string): HTMLElement | null =>
  namedControls(id).find(isOperable) ?? null;
