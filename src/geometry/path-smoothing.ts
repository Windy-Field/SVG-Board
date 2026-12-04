import { util } from "fabric";
import { MAX_PATH_NODES } from "../core/model";
import type { PathNode, Point, Shape } from "../core/types";
import { applySceneNodesToShape, cornerNode, getSceneNodes } from "./paths";

// 自由画笔默认抽稀容差，单位为画布坐标
export const DEFAULT_SMOOTH_TOLERANCE = 2.0;
// Catmull-Rom 转三次贝塞尔曲线的张力系数，6 对应标准平滑曲线
const CATMULL_ROM_TENSION = 6;
// 控制柄最大长度占相邻点间距的上限比例，防止拐角过冲
const MAX_HANDLE_RATIO = 0.45;

/** 计算点到线段的最短垂直距离，供折线抽稀算法使用 */
function perpendicularDistance(point: Point, lineStart: Point, lineEnd: Point): number {
  const deltaX = lineEnd.x - lineStart.x;
  const deltaY = lineEnd.y - lineStart.y;
  const squareLength = deltaX * deltaX + deltaY * deltaY;
  if (squareLength === 0) {
    return Math.hypot(point.x - lineStart.x, point.y - lineStart.y);
  }
  const projection =
    ((point.x - lineStart.x) * deltaX + (point.y - lineStart.y) * deltaY) / squareLength;
  const clamped = Math.max(0, Math.min(1, projection));
  const nearestX = lineStart.x + clamped * deltaX;
  const nearestY = lineStart.y + clamped * deltaY;
  return Math.hypot(point.x - nearestX, point.y - nearestY);
}

/** 使用 Ramer-Douglas-Peucker 算法抽稀点序列，保留转折特征并去掉手抖噪点 */
export function simplifyPoints(points: Point[], tolerance: number): Point[] {
  if (points.length <= 2) {
    return points.slice();
  }
  let maxDistance = 0;
  let splitIndex = 0;
  const first = points[0];
  const last = points[points.length - 1];
  for (let index = 1; index < points.length - 1; index = index + 1) {
    const distance = perpendicularDistance(points[index], first, last);
    if (distance > maxDistance) {
      maxDistance = distance;
      splitIndex = index;
    }
  }
  if (maxDistance > tolerance) {
    const left = simplifyPoints(points.slice(0, splitIndex + 1), tolerance);
    const right = simplifyPoints(points.slice(splitIndex), tolerance);
    return left.slice(0, left.length - 1).concat(right);
  }
  return [first, last];
}

/** 将抽稀后的锚点序列拟合为带平滑控制柄的三次贝塞尔节点 */
export function fitSmoothBezierNodes(points: Point[], closed: boolean): PathNode[] {
  if (points.length === 0) {
    return [];
  }
  if (points.length === 1) {
    return [cornerNode(points[0])];
  }
  if (points.length === 2) {
    return [cornerNode(points[0]), cornerNode(points[1])];
  }
  const nodes: PathNode[] = [];
  for (let index = 0; index < points.length; index = index + 1) {
    const current = points[index];
    let previous = points[index - 1];
    let next = points[index + 1];
    if (previous === undefined) {
      if (closed) {
        previous = points[points.length - 1];
      } else {
        previous = current;
      }
    }
    if (next === undefined) {
      if (closed) {
        next = points[0];
      } else {
        next = current;
      }
    }
    const tangentX = (next.x - previous.x) / CATMULL_ROM_TENSION;
    const tangentY = (next.y - previous.y) / CATMULL_ROM_TENSION;
    let inX = current.x - tangentX;
    let inY = current.y - tangentY;
    let outX = current.x + tangentX;
    let outY = current.y + tangentY;
    // 限制控制柄长度不超过相邻边长的一半，避免闭合拐弯处交叉打结
    const prevDist = Math.hypot(current.x - previous.x, current.y - previous.y);
    const inDist = Math.hypot(inX - current.x, inY - current.y);
    if (prevDist > 0 && inDist > prevDist * MAX_HANDLE_RATIO) {
      const ratio = (prevDist * MAX_HANDLE_RATIO) / inDist;
      inX = current.x + (inX - current.x) * ratio;
      inY = current.y + (inY - current.y) * ratio;
    }
    const nextDist = Math.hypot(next.x - current.x, next.y - current.y);
    const outDist = Math.hypot(outX - current.x, outY - current.y);
    if (nextDist > 0 && outDist > nextDist * MAX_HANDLE_RATIO) {
      const ratio = (nextDist * MAX_HANDLE_RATIO) / outDist;
      outX = current.x + (outX - current.x) * ratio;
      outY = current.y + (outY - current.y) * ratio;
    }
    nodes.push({
      x: current.x,
      y: current.y,
      inX: inX,
      inY: inY,
      outX: outX,
      outY: outY,
      smooth: index > 0 && index < points.length - 1
    });
  }
  return nodes;
}

/** 采样路径指令上的坐标序列，用于手绘路径抽稀前还原点阵 */
function samplePathAnchors(shape: Shape): { points: Point[]; closed: boolean } {
  if (shape.pathNodes !== undefined && shape.pathNodes.length >= 2) {
    const parsed = getSceneNodes(shape);
    const points: Point[] = [];
    for (const node of parsed.nodes) {
      points.push({ x: node.x, y: node.y });
    }
    return { points: points, closed: parsed.closed };
  }
  const commands = util.makePathSimpler(util.parsePath(shape.path));
  const rawPoints: Point[] = [];
  let closed = false;
  for (const command of commands) {
    const code = command[0];
    if (code === "M" || code === "L") {
      rawPoints.push({ x: command[1], y: command[2] });
    } else if (code === "Q") {
      rawPoints.push({ x: command[3], y: command[4] });
    } else if (code === "C") {
      rawPoints.push({ x: command[5], y: command[6] });
    } else if (code === "Z" || code === "z") {
      closed = true;
    }
  }
  if (rawPoints.length < 2) {
    return { points: rawPoints, closed: closed };
  }
  let minX = rawPoints[0].x;
  let minY = rawPoints[0].y;
  let maxX = rawPoints[0].x;
  let maxY = rawPoints[0].y;
  for (const point of rawPoints) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  const rawW = Math.max(1, maxX - minX);
  const rawH = Math.max(1, maxY - minY);
  const scaleX = shape.width / rawW;
  const scaleY = shape.height / rawH;
  const scenePoints: Point[] = [];
  for (const point of rawPoints) {
    scenePoints.push({
      x: shape.x + (point.x - minX) * scaleX,
      y: shape.y + (point.y - minY) * scaleY
    });
  }
  return { points: scenePoints, closed: closed };
}

/** 对自由画笔或普通路径执行抽稀与贝塞尔平滑矢量化，保持原图形类型 */
export function smoothShapePath(
  shape: Shape,
  tolerance: number = DEFAULT_SMOOTH_TOLERANCE
): boolean {
  if (shape.kind !== "pencil" && shape.kind !== "path" && shape.kind !== "curve") {
    return false;
  }
  const sampled = samplePathAnchors(shape);
  if (sampled.points.length < 2) {
    return false;
  }
  let simplified = simplifyPoints(sampled.points, tolerance);
  if (simplified.length > MAX_PATH_NODES) {
    simplified = simplified.slice(0, MAX_PATH_NODES);
  }
  if (simplified.length < 2) {
    return false;
  }
  const nodes = fitSmoothBezierNodes(simplified, sampled.closed);
  applySceneNodesToShape(shape, nodes, sampled.closed);
  return true;
}
