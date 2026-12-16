/**
 * 主题样式表的唯一载入点：同目录下每个 `<id>.css` 都是一款主题的令牌，这里按目录收集，
 * 随入口样式一起打包成渲染阻塞的主样式表，首帧脚本写好 `data-theme` 后第一次绘制就是对的主题。
 * 新增主题不用再登记 import；样式表与注册表是否一一对应由 `Registry.test.ts` 核对。
 *
 * 应用入口与 Storybook 预览各引入一次。主题块的特异性与载入顺序无关（见各样式表头注释），
 * 排在 `index.css` 前后都一样。
 */
import.meta.glob("./*.css", { eager: true });

// 换屏或调整浏览器缩放后，旧分辨率的查询只会从匹配变为不匹配，下一次要监听新的分辨率。
let resolution: MediaQueryList;
function syncDevicePixel() {
  const ratio = window.devicePixelRatio;
  document.documentElement.style.setProperty("--device-pixel", `${1 / ratio}px`);
  resolution = window.matchMedia(`(resolution: ${ratio}dppx)`);
  resolution.addEventListener("change", syncDevicePixel, { once: true });
}

syncDevicePixel();
import.meta.hot?.dispose(() => resolution.removeEventListener("change", syncDevicePixel));
