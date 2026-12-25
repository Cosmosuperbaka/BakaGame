/** 一条积雪边线此刻在视口里的两端与高度。 */
export interface SnowEdge {
  left: number;
  right: number;
  y: number;
}

/** 页面上的一条积雪边线：雪球在上面滚，碎雪落在上面积起来。 */
export interface SnowTrack {
  /** 已经不在页面上时为 null。 */
  edge: () => SnowEdge | null;
  /** 铲起离左端 `from` 到 `to` 这一段的雪，两头各多铲 `core`；返回铲到的面积（平方像素）。 */
  scoop: (from: number, to: number, core: number) => number;
  /** 在离左端 `at` 的地方落下 `area` 平方像素的雪，向两边各摊开 `spread`。 */
  pile: (at: number, area: number, spread: number) => void;
  /** 这条边上的雪球最大能滚到多大。 */
  maxRadius: number;
}

export interface Landing {
  track: SnowTrack;
  edge: SnowEdge;
}

/** 掉下来的东西能落在哪里：页面上所有的积雪边线，以及画面的四边。 */
export class SnowGround {
  width = 0;
  height = 0;
  private readonly tracks: ReadonlySet<SnowTrack>;
  private measured: Landing[] | null = null;

  constructor(tracks: ReadonlySet<SnowTrack>) {
    this.tracks = tracks;
  }

  /** 新的一帧：页面可能滚动过，边线的位置用到时重新量。 */
  renew(): void {
    this.measured = null;
  }

  /** 从 `fromY` 落到 `toY` 途中最先接住它的边线；`past` 是它刚离开的那条，从前面掉过去，不算。 */
  catchAt(x: number, fromY: number, toY: number, past: SnowTrack | null = null): Landing | null {
    this.measured ??= [...this.tracks].flatMap((track) => {
      const edge = track.edge();
      return edge ? [{ track, edge }] : [];
    });
    let first: Landing | null = null;
    for (const landing of this.measured) {
      const { left, right, y } = landing.edge;
      if (landing.track === past || x < left || x > right || y < fromY || y > toY) continue;
      if (!first || y < first.edge.y) first = landing;
    }
    return first;
  }
}
