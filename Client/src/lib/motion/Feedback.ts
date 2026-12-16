import { spring } from "@/lib/motion/Transitions";

// ==================== 交互反馈 ====================
// 用同一条变换链绘制静止、悬停和按压。控件在 z=0，透视本身不改变尺寸或位置，
// 但能避免归位时从变换坐标突然切回布局坐标取整。模板也让 Motion 逐帧提交尺度，
// 避免浏览器在合成层上反复放大已经栅格化的按钮和文字。
function controlTransform(_: unknown, transform: string) {
  const plane = "perspective(1000px)";
  return transform && transform !== "none" ? `${plane} ${transform}` : plane;
}

function controlFeedback(hover: number, whileTap: { scale: number; y?: number }) {
  return {
    whileHover: { scale: hover },
    whileTap,
    transformTemplate: controlTransform,
    transition: { ...spring.snap, restDelta: 0.0001, restSpeed: 0.005 },
  } as const;
}

/** 常规可点击元素 */
export const pressable = controlFeedback(1.012, { scale: 0.974 });

/** 主要操作：按压幅度更大，确认感更强 */
export const pressableStrong = controlFeedback(1.02, { scale: 0.955 });

/** 行内小控件 */
export const tappable = {
  whileTap: { scale: 0.92 },
  transition: spring.snap,
} as const;

/** 图标按钮：按压时连同图标一起下沉，配合 hover 底色变化 */
export const iconTappable = controlFeedback(1.06, { scale: 0.9 });

/** 整行折叠标题：按压幅度极小，避免大面积文本区随按压晃动 */
export const headerTappable = {
  whileTap: { scale: 0.995 },
  transition: spring.snap,
} as const;

/** 浮层列表里的整行候选（搜索结果）：行宽接近浮层宽度，幅度比 tappable 小得多，只读出「按下了」 */
export const optionTappable = {
  whileTap: { scale: 0.985 },
  transition: spring.snap,
} as const;

/**
 * 选项卡片类按压：按下时同时收缩与轻微下压，
 * 让“选中”读作把卡片按进面板，而不是整块缩放。
 */
export const selectable = controlFeedback(1.01, { scale: 0.965, y: 1 });
