// 两个场景都从猜歌分片加载；内核样式不应成为首屏阻塞资源。
import "./SongLyricKernel.css";
import { LayoutReason, type LyricPlayer } from "@applemusic-like-lyrics/core";
import type { SongLyricLine } from "@bakagame/shared";
import { MEDIA_CLOCK_EVENTS } from "./SongLyricLines";

/**
 * 两个歌词场景（播放展示与片段选取）共用的 AMLL 骨架：观察器与字体事件、媒体时钟监听、
 * 字体就绪握手、逐帧循环与销毁。各自的排版测量、状态同步与滚动语义留在子类。
 *
 * 子类的 measure 与 syncMedia 都写成方法：基类的观察器与监听器在回调里才读它们，
 * 所以子类字段初始化先后不影响。
 */
export abstract class SongLyricSceneBase {
  protected readonly player: LyricPlayer;
  protected readonly element: HTMLElement;
  protected readonly host: HTMLElement;
  protected readonly observer: ResizeObserver;
  protected lines: SongLyricLine[] = [];
  protected audio: HTMLAudioElement | null = null;
  protected fontsReady = false;
  protected ready = false;
  protected disposed = false;
  protected frame = 0;
  protected lastFrame: number | null = null;
  private readonly clockListener = () => this.syncMedia();
  private readonly fontsListener = () => this.measure();

  protected constructor(player: LyricPlayer, host: HTMLElement) {
    this.player = player;
    this.element = player.getElement();
    this.host = host;
    this.observer = new ResizeObserver(() => this.measure());
  }

  /** 排版测量：宿主、歌词根节点或字体变化时调用。 */
  protected abstract measure(): void;
  /** 媒体时钟事件或每帧：把播放状态与时间同步给内核。 */
  protected abstract syncMedia(): void;
  /** 下一帧的调度策略因场景而异。 */
  protected abstract scheduleFrame(): void;
  /** 每帧在驱动内核之前先同步的场景状态。 */
  protected abstract beforeFrame(): void;

  /** 开始观察宿主与歌词根节点，并跟随字体加载完成重新测量。 */
  protected watchLayout(): void {
    this.observer.observe(this.host);
    this.observer.observe(this.element);
    document.fonts?.addEventListener("loadingdone", this.fontsListener);
  }

  /** 换歌词时内核的行盒全部重建：重置观察器，并把新的行盒一并纳入。 */
  protected rebindObserver(extra: Array<Element | null | undefined> = []): void {
    this.observer.disconnect();
    this.observer.observe(this.host);
    this.observer.observe(this.element);
    for (const element of extra) if (element) this.observer.observe(element);
  }

  /** 换成新的媒体元素：旧的摘掉监听，新的挂上。 */
  protected setAudio(audio: HTMLAudioElement | null): void {
    if (audio === this.audio) return;
    this.listenAudio(false);
    this.audio = audio;
    this.listenAudio(true);
  }

  private listenAudio(add: boolean): void {
    for (const event of MEDIA_CLOCK_EVENTS) {
      if (add) this.audio?.addEventListener(event, this.clockListener);
      else this.audio?.removeEventListener(event, this.clockListener);
    }
  }

  /**
   * 字体就绪握手：先挂载并触发布局，才会请求本段文字对应的字体分片；
   * 就绪时若已换了歌词或已销毁就作废。
   */
  protected whenFontsReady(): void {
    const source = this.lines;
    void (document.fonts?.ready ?? Promise.resolve()).then(() => {
      if (this.disposed || this.lines !== source) return;
      this.fontsReady = true;
      this.measure();
    });
  }

  /** AMLL 0.7 读未缩放的 borderBoxSize；不能用会把每行分别取整的 clientHeight。 */
  protected groupsHeight() {
    const groups = this.player.currentLyricGroups;
    // 内核歌词组为 border-box；CSS 已用值包含副行与折行，不受总览 transform 缩放影响。
    const heights = groups.map(
      (group) => Number.parseFloat(getComputedStyle(group.element).height) || 0
    );
    return { groups, heights, height: heights.reduce((total, value) => total + value, 0) };
  }

  /** 内核已经读到相同的实际盒尺寸才显示，不按固定帧数猜测就绪。 */
  protected isLayoutSettled({
    groups,
    heights,
    height,
  }: ReturnType<SongLyricSceneBase["groupsHeight"]>): boolean {
    // computedStyle 序列化与 ResizeObserver 亚像素精度略有不同。
    const near = (actual: number | undefined, measured: number) =>
      actual !== undefined && Math.abs(actual - measured) < 0.05;
    return (
      near(this.player.size[1], height) &&
      groups.every((group, index) =>
        near(this.player.lyricGroupSize.get(group)?.[1], heights[index]!)
      )
    );
  }

  /** 只在隐藏落位或切换已捕获起点时用：AMLL 0.7 的 Seek 仍走弹簧。 */
  protected snapLayout(): void {
    // ContinuousScroll 是内核唯一不交错、且立刻落定 Y 轴的布局策略。
    this.player.calcLayout(LayoutReason.ContinuousScroll);
  }

  /** 0.7 在根节点还没有实际高度时会把所有行判为视口外，不能在测量前卸载它们。 */
  protected updatePlayer(delta = 0): void {
    if (this.player.currentLyricGroups.length && this.player.size[1] === 0) return;
    this.player.update(delta);
  }

  protected cancelTick(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.lastFrame = null;
  }

  protected readonly tick = (time: number): void => {
    this.frame = 0;
    if (this.disposed) return;
    this.beforeFrame();
    this.updatePlayer(this.lastFrame === null ? 0 : time - this.lastFrame);
    this.lastFrame = time;
    this.scheduleFrame();
  };

  /** 子类先清自己的定时器与监听，再调用这里收尾。 */
  dispose(): void {
    this.disposed = true;
    this.cancelTick();
    this.listenAudio(false);
    this.observer.disconnect();
    document.fonts?.removeEventListener("loadingdone", this.fontsListener);
    this.player.dispose();
  }
}
