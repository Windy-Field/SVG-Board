import { MAX_COORDINATE } from "../core/model";
import type { Bounds, Shape } from "../core/types";
import { toMathPoint } from "../math/coordinates";

// 动点沿开放轮廓单程移动所用的毫秒数
const TRAVEL_TIME = 3000;
// 动点绕封闭轮廓一周所用的毫秒数
const LOOP_TIME = 6000;
// 射线与直线的演示范围，单位为两个定义点之间的距离
const RAY_LIMIT = 6;
const LINE_LIMIT = 4;

/** 记录动点的起始参数和每次运动的范围 */
export interface PointMotion {
  minimum: number;
  maximum: number;
  start: number;
  loop: boolean;
}

/** 线段和开放曲线往返运动，圆和封闭路径循环运动 */
export function createPointMotion(
  point: Shape,
  source: Shape,
  view: Bounds
): PointMotion | undefined {
  const start = point.relation.outlinePosition;
  if (start === undefined || point.relation.kind !== "point-on-outline") {
    return undefined;
  }
  let minimum = 0;
  let maximum = 1;
  const loop =
    source.kind === "ellipse" ||
    source.kind === "rect" ||
    source.kind === "diamond" ||
    source.kind === "polygon" ||
    source.pathClosed === true;
  if (source.kind === "line" && source.lineType === "straight") {
    minimum = -LINE_LIMIT;
    maximum = LINE_LIMIT;
  } else if (source.kind === "line" && source.lineType === "ray") {
    maximum = RAY_LIMIT;
  } else if (source.kind === "function" && source.formula !== undefined) {
    const left = toMathPoint({ x: view.x, y: view.y });
    const right = toMathPoint({ x: view.x + view.width, y: view.y });
    minimum = left.x;
    maximum = right.x;
    if (typeof source.formula.minimum === "number") {
      minimum = source.formula.minimum;
    }
    if (typeof source.formula.maximum === "number") {
      maximum = source.formula.maximum;
    }
  }
  minimum = Math.max(-MAX_COORDINATE, Math.min(start, minimum));
  maximum = Math.min(MAX_COORDINATE, Math.max(start, maximum));
  if (maximum <= minimum) {
    return undefined;
  }
  return { minimum: minimum, maximum: maximum, start: start, loop: loop };
}

/** 用已播放时间计算当前位置，帧率变化时速度保持一致 */
export function pointMotionPosition(motion: PointMotion, elapsed: number): number {
  const span = motion.maximum - motion.minimum;
  const initial = (motion.start - motion.minimum) / span;
  if (motion.loop) {
    const progress = (initial + elapsed / LOOP_TIME) % 1;
    return motion.minimum + progress * span;
  }
  let progress = (initial + elapsed / TRAVEL_TIME) % 2;
  if (progress > 1) {
    progress = 2 - progress;
  }
  return motion.minimum + progress * span;
}
