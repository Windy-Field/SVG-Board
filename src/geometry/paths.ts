import { util } from "fabric";
import { MAX_PATH_NODES } from "../core/model";
import type { Bounds, PathNode, Point, Shape } from "../core/types";

// 判定终点是否闭合或节点与控制柄重合的距离阈值，单位为画布坐标
const COINCIDENT_DISTANCE = 0.5;
// 路径最小外框尺寸，防止单点或水平直线缩放比例为零
const MIN_PATH_BOX_SIZE = 1;
// 平滑节点默认控制柄占相邻点距离的比例
const SMOOTH_HANDLE_RATIO = 0.28;

/** 计算单段三次贝塞尔曲线在参数 t 处的一维坐标 */
function cubicAt(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const rest = 1 - t;
  return (
    rest * rest * rest * p0 + 3 * rest * rest * t * p1 + 3 * rest * t * t * p2 + t * t * t * p3
  );
}

/** 通过一阶导数求根更新单段三次贝塞尔曲线在一维上的极值范围 */
function expandCubicRange(
  p0: number,
  p1: number,
  p2: number,
  p3: number,
  range: { minimum: number; maximum: number }
): void {
  range.minimum = Math.min(range.minimum, p0, p3);
  range.maximum = Math.max(range.maximum, p0, p3);
  // 一阶导数为 3*(a*t^2 + 2*b*t + c) = 0
  const coeffA = -p0 + 3 * p1 - 3 * p2 + p3;
  const coeffB = 2 * (p0 - 2 * p1 + p2);
  const coeffC = p1 - p0;
  const candidates: number[] = [];
  if (Math.abs(coeffA) < 0.000001) {
    if (Math.abs(coeffB) > 0.000001) {
      candidates.push(-coeffC / coeffB);
    }
  } else {
    const discriminant = coeffB * coeffB - 4 * coeffA * coeffC;
    if (discriminant >= 0) {
      const root = Math.sqrt(discriminant);
      candidates.push((-coeffB + root) / (2 * coeffA));
      candidates.push((-coeffB - root) / (2 * coeffA));
    }
  }
  for (const t of candidates) {
    if (t > 0 && t < 1) {
      const value = cubicAt(p0, p1, p2, p3, t);
      range.minimum = Math.min(range.minimum, value);
      range.maximum = Math.max(range.maximum, value);
    }
  }
}

/** 计算一组绝对坐标节点构成的路径包围盒 */
export function nodesBounds(nodes: PathNode[], closed: boolean): Bounds {
  if (nodes.length === 0) {
    return { x: 0, y: 0, width: MIN_PATH_BOX_SIZE, height: MIN_PATH_BOX_SIZE };
  }
  const rangeX = { minimum: nodes[0].x, maximum: nodes[0].x };
  const rangeY = { minimum: nodes[0].y, maximum: nodes[0].y };
  let segmentCount = nodes.length - 1;
  if (closed && nodes.length > 1) {
    segmentCount = nodes.length;
  }
  for (let index = 0; index < segmentCount; index = index + 1) {
    const start = nodes[index];
    const end = nodes[(index + 1) % nodes.length];
    expandCubicRange(start.x, start.outX, end.inX, end.x, rangeX);
    expandCubicRange(start.y, start.outY, end.inY, end.y, rangeY);
  }
  return {
    x: rangeX.minimum,
    y: rangeY.minimum,
    width: Math.max(MIN_PATH_BOX_SIZE, rangeX.maximum - rangeX.minimum),
    height: Math.max(MIN_PATH_BOX_SIZE, rangeY.maximum - rangeY.minimum)
  };
}

/** 判断节点控制柄是否与锚点基本重合，重合时输出 L 指令使路径更简洁 */
function isLineSegment(start: PathNode, end: PathNode): boolean {
  const outDistance = Math.hypot(start.outX - start.x, start.outY - start.y);
  const inDistance = Math.hypot(end.inX - end.x, end.inY - end.y);
  return outDistance < COINCIDENT_DISTANCE && inDistance < COINCIDENT_DISTANCE;
}

/** 把数字保留到两位小数字符串，避免生成过长的 SVG 路径文本 */
function formatNumber(value: number): string {
  return String(Math.round(value * 100) / 100);
}

/** 根据局部节点数组生成标准 SVG 路径字符串 */
export function nodesToSvgPath(nodes: PathNode[], closed: boolean): string {
  if (nodes.length === 0) {
    return "";
  }
  const parts: string[] = ["M " + formatNumber(nodes[0].x) + " " + formatNumber(nodes[0].y)];
  let segmentCount = nodes.length - 1;
  if (closed && nodes.length > 1) {
    segmentCount = nodes.length;
  }
  for (let index = 0; index < segmentCount; index = index + 1) {
    const start = nodes[index];
    const end = nodes[(index + 1) % nodes.length];
    if (isLineSegment(start, end)) {
      parts.push("L " + formatNumber(end.x) + " " + formatNumber(end.y));
    } else {
      parts.push(
        "C " +
          formatNumber(start.outX) +
          " " +
          formatNumber(start.outY) +
          " " +
          formatNumber(end.inX) +
          " " +
          formatNumber(end.inY) +
          " " +
          formatNumber(end.x) +
          " " +
          formatNumber(end.y)
      );
    }
  }
  if (closed && nodes.length > 1) {
    parts.push("Z");
  }
  return parts.join(" ");
}

/** 将绝对画布坐标节点归一化为图形外框，并写回形状属性 */
export function applySceneNodesToShape(
  shape: Shape,
  sceneNodes: PathNode[],
  closed: boolean
): void {
  if (sceneNodes.length === 0) {
    return;
  }
  const bounds = nodesBounds(sceneNodes, closed);
  const localNodes: PathNode[] = [];
  for (const node of sceneNodes) {
    localNodes.push({
      x: node.x - bounds.x,
      y: node.y - bounds.y,
      inX: node.inX - bounds.x,
      inY: node.inY - bounds.y,
      outX: node.outX - bounds.x,
      outY: node.outY - bounds.y,
      smooth: node.smooth
    });
  }
  shape.x = bounds.x;
  shape.y = bounds.y;
  shape.width = bounds.width;
  shape.height = bounds.height;
  shape.rotation = 0;
  shape.pathNodes = localNodes;
  shape.pathClosed = closed;
  shape.path = nodesToSvgPath(localNodes, closed);
}

/** 从图形中提取绝对画布坐标的节点列表，便于锚点编辑和布尔运算 */
export function getSceneNodes(shape: Shape): { nodes: PathNode[]; closed: boolean } {
  const closed = shape.pathClosed === true;
  if (shape.pathNodes !== undefined && shape.pathNodes.length > 0) {
    const bounds = nodesBounds(shape.pathNodes, closed);
    const scaleX = shape.width / Math.max(MIN_PATH_BOX_SIZE, bounds.width);
    const scaleY = shape.height / Math.max(MIN_PATH_BOX_SIZE, bounds.height);
    const centerX = shape.x + shape.width / 2;
    const centerY = shape.y + shape.height / 2;
    const angle = (shape.rotation * Math.PI) / 180;
    const result: PathNode[] = [];
    for (const node of shape.pathNodes) {
      const anchor = transformLocalPoint(
        node.x - bounds.x,
        node.y - bounds.y,
        bounds,
        shape,
        scaleX,
        scaleY,
        centerX,
        centerY,
        angle
      );
      const handleIn = transformLocalPoint(
        node.inX - bounds.x,
        node.inY - bounds.y,
        bounds,
        shape,
        scaleX,
        scaleY,
        centerX,
        centerY,
        angle
      );
      const handleOut = transformLocalPoint(
        node.outX - bounds.x,
        node.outY - bounds.y,
        bounds,
        shape,
        scaleX,
        scaleY,
        centerX,
        centerY,
        angle
      );
      result.push({
        x: anchor.x,
        y: anchor.y,
        inX: handleIn.x,
        inY: handleIn.y,
        outX: handleOut.x,
        outY: handleOut.y,
        smooth: node.smooth
      });
    }
    return { nodes: result, closed: closed };
  }
  if (shape.kind === "polygon" && shape.points.length >= 3) {
    const polygonNodes: PathNode[] = [];
    const bounds = polygonPointsBounds(shape.points);
    const scaleX = shape.width / Math.max(MIN_PATH_BOX_SIZE, bounds.width);
    const scaleY = shape.height / Math.max(MIN_PATH_BOX_SIZE, bounds.height);
    const centerX = shape.x + shape.width / 2;
    const centerY = shape.y + shape.height / 2;
    const angle = (shape.rotation * Math.PI) / 180;
    for (const point of shape.points) {
      const scene = transformLocalPoint(
        point.x - bounds.x,
        point.y - bounds.y,
        { x: 0, y: 0, width: shape.width, height: shape.height },
        shape,
        scaleX,
        scaleY,
        centerX,
        centerY,
        angle
      );
      polygonNodes.push(cornerNode(scene));
    }
    return { nodes: polygonNodes, closed: true };
  }
  return parseSvgPathToSceneNodes(shape);
}

/** 计算一组局部点集的原始包围盒 */
function polygonPointsBounds(points: Point[]): Bounds {
  let minX = points[0].x;
  let minY = points[0].y;
  let maxX = points[0].x;
  let maxY = points[0].y;
  for (const point of points) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
    maxX = Math.max(maxX, point.x);
    maxY = Math.max(maxY, point.y);
  }
  return { x: minX, y: minY, width: Math.max(1, maxX - minX), height: Math.max(1, maxY - minY) };
}

/** 将局部点经缩放和围绕中心旋转变换为画布坐标 */
function transformLocalPoint(
  localX: number,
  localY: number,
  _bounds: Bounds,
  shape: Shape,
  scaleX: number,
  scaleY: number,
  centerX: number,
  centerY: number,
  angle: number
): Point {
  const scaledX = localX * scaleX - shape.width / 2;
  const scaledY = localY * scaleY - shape.height / 2;
  return {
    x: centerX + scaledX * Math.cos(angle) - scaledY * Math.sin(angle),
    y: centerY + scaledX * Math.sin(angle) + scaledY * Math.cos(angle)
  };
}

/** 创建控制柄重合的尖角锚点 */
export function cornerNode(point: Point): PathNode {
  return {
    x: point.x,
    y: point.y,
    inX: point.x,
    inY: point.y,
    outX: point.x,
    outY: point.y,
    smooth: false
  };
}

/** 解析纯 SVG 路径字符串为绝对坐标节点 */
function parseSvgPathToSceneNodes(shape: Shape): { nodes: PathNode[]; closed: boolean } {
  if (shape.path === "") {
    return { nodes: [], closed: false };
  }
  const simple = util.makePathSimpler(util.parsePath(shape.path));
  const rawNodes: PathNode[] = [];
  let closed = false;
  for (const command of simple) {
    const code = command[0];
    if (code === "M") {
      rawNodes.push(cornerNode({ x: command[1], y: command[2] }));
    } else if (code === "L") {
      rawNodes.push(cornerNode({ x: command[1], y: command[2] }));
    } else if (code === "Q") {
      const previous = rawNodes[rawNodes.length - 1];
      if (previous !== undefined) {
        const endX = command[3];
        const endY = command[4];
        const quadX = command[1];
        const quadY = command[2];
        previous.outX = previous.x + (2 / 3) * (quadX - previous.x);
        previous.outY = previous.y + (2 / 3) * (quadY - previous.y);
        rawNodes.push({
          x: endX,
          y: endY,
          inX: endX + (2 / 3) * (quadX - endX),
          inY: endY + (2 / 3) * (quadY - endY),
          outX: endX,
          outY: endY,
          smooth: false
        });
      }
    } else if (code === "C") {
      const previous = rawNodes[rawNodes.length - 1];
      if (previous !== undefined) {
        previous.outX = command[1];
        previous.outY = command[2];
        rawNodes.push({
          x: command[5],
          y: command[6],
          inX: command[3],
          inY: command[4],
          outX: command[5],
          outY: command[6],
          smooth: false
        });
      }
    } else if (code === "Z" || code === "z") {
      closed = true;
    }
  }
  if (rawNodes.length === 0) {
    return { nodes: [], closed: false };
  }
  // 如果末节点与首节点基本重合且闭合，合并末节点的入控制柄回首节点
  if (closed && rawNodes.length > 2) {
    const first = rawNodes[0];
    const last = rawNodes[rawNodes.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < COINCIDENT_DISTANCE) {
      first.inX = last.inX;
      first.inY = last.inY;
      rawNodes.pop();
    }
  }
  const rawBounds = nodesBounds(rawNodes, closed);
  const scaleX = shape.width / Math.max(MIN_PATH_BOX_SIZE, rawBounds.width);
  const scaleY = shape.height / Math.max(MIN_PATH_BOX_SIZE, rawBounds.height);
  const centerX = shape.x + shape.width / 2;
  const centerY = shape.y + shape.height / 2;
  const angle = (shape.rotation * Math.PI) / 180;
  const sceneNodes: PathNode[] = [];
  for (const node of rawNodes) {
    const anchor = transformLocalPoint(
      node.x - rawBounds.x,
      node.y - rawBounds.y,
      rawBounds,
      shape,
      scaleX,
      scaleY,
      centerX,
      centerY,
      angle
    );
    const handleIn = transformLocalPoint(
      node.inX - rawBounds.x,
      node.inY - rawBounds.y,
      rawBounds,
      shape,
      scaleX,
      scaleY,
      centerX,
      centerY,
      angle
    );
    const handleOut = transformLocalPoint(
      node.outX - rawBounds.x,
      node.outY - rawBounds.y,
      rawBounds,
      shape,
      scaleX,
      scaleY,
      centerX,
      centerY,
      angle
    );
    sceneNodes.push({
      x: anchor.x,
      y: anchor.y,
      inX: handleIn.x,
      inY: handleIn.y,
      outX: handleOut.x,
      outY: handleOut.y,
      smooth: node.smooth
    });
  }
  return { nodes: sceneNodes, closed: closed };
}

/** 用 De Casteljau 算法在第一段路径中点插入一个新锚点 */
export function insertPathNode(shape: Shape, segmentIndex: number = 0): boolean {
  const parsed = getSceneNodes(shape);
  if (parsed.nodes.length < 2 || parsed.nodes.length >= MAX_PATH_NODES) {
    return false;
  }
  const index = Math.max(0, Math.min(parsed.nodes.length - 1, segmentIndex));
  const nextIndex = (index + 1) % parsed.nodes.length;
  if (!parsed.closed && nextIndex === 0) {
    return false;
  }
  const start = parsed.nodes[index];
  const end = parsed.nodes[nextIndex];
  const mid01X = (start.x + start.outX) / 2;
  const mid01Y = (start.y + start.outY) / 2;
  const mid12X = (start.outX + end.inX) / 2;
  const mid12Y = (start.outY + end.inY) / 2;
  const mid23X = (end.inX + end.x) / 2;
  const mid23Y = (end.inY + end.y) / 2;
  const leftInX = (mid01X + mid12X) / 2;
  const leftInY = (mid01Y + mid12Y) / 2;
  const rightOutX = (mid12X + mid23X) / 2;
  const rightOutY = (mid12Y + mid23Y) / 2;
  const midX = (leftInX + rightOutX) / 2;
  const midY = (leftInY + rightOutY) / 2;
  start.outX = mid01X;
  start.outY = mid01Y;
  end.inX = mid23X;
  end.inY = mid23Y;
  const inserted: PathNode = {
    x: midX,
    y: midY,
    inX: leftInX,
    inY: leftInY,
    outX: rightOutX,
    outY: rightOutY,
    smooth: start.smooth || end.smooth
  };
  parsed.nodes.splice(index + 1, 0, inserted);
  applySceneNodesToShape(shape, parsed.nodes, parsed.closed);
  return true;
}

/** 删除指定索引或末尾的锚点，至少保留两个锚点以维持有效路径 */
export function removePathNode(shape: Shape, index?: number): boolean {
  const parsed = getSceneNodes(shape);
  if (parsed.nodes.length <= 2) {
    return false;
  }
  let target = parsed.nodes.length - 1;
  if (index !== undefined && index >= 0 && index < parsed.nodes.length) {
    target = index;
  }
  parsed.nodes.splice(target, 1);
  applySceneNodesToShape(shape, parsed.nodes, parsed.closed);
  return true;
}

/** 切换路径节点的平滑与尖角状态，按相邻节点方向自动计算对称控制柄 */
export function togglePathSmooth(shape: Shape): boolean {
  const parsed = getSceneNodes(shape);
  if (parsed.nodes.length < 2) {
    return false;
  }
  let anySharp = false;
  for (const node of parsed.nodes) {
    if (!node.smooth) {
      anySharp = true;
      break;
    }
  }
  const makeSmooth = anySharp;
  for (let index = 0; index < parsed.nodes.length; index = index + 1) {
    const current = parsed.nodes[index];
    current.smooth = makeSmooth;
    if (!makeSmooth) {
      current.inX = current.x;
      current.inY = current.y;
      current.outX = current.x;
      current.outY = current.y;
      continue;
    }
    let previous = parsed.nodes[index - 1];
    let next = parsed.nodes[index + 1];
    if (previous === undefined && parsed.closed) {
      previous = parsed.nodes[parsed.nodes.length - 1];
    }
    if (next === undefined && parsed.closed) {
      next = parsed.nodes[0];
    }
    if (previous !== undefined && next !== undefined) {
      const tangentX = next.x - previous.x;
      const tangentY = next.y - previous.y;
      const span = Math.hypot(tangentX, tangentY);
      if (span > 0.001) {
        const previousDist = Math.hypot(current.x - previous.x, current.y - previous.y);
        const nextDist = Math.hypot(next.x - current.x, next.y - current.y);
        const unitX = tangentX / span;
        const unitY = tangentY / span;
        current.inX = current.x - unitX * previousDist * SMOOTH_HANDLE_RATIO;
        current.inY = current.y - unitY * previousDist * SMOOTH_HANDLE_RATIO;
        current.outX = current.x + unitX * nextDist * SMOOTH_HANDLE_RATIO;
        current.outY = current.y + unitY * nextDist * SMOOTH_HANDLE_RATIO;
      }
    } else if (next !== undefined) {
      current.inX = current.x;
      current.inY = current.y;
      current.outX = current.x + (next.x - current.x) * SMOOTH_HANDLE_RATIO;
      current.outY = current.y + (next.y - current.y) * SMOOTH_HANDLE_RATIO;
    } else if (previous !== undefined) {
      current.inX = current.x - (current.x - previous.x) * SMOOTH_HANDLE_RATIO;
      current.inY = current.y - (current.y - previous.y) * SMOOTH_HANDLE_RATIO;
      current.outX = current.x;
      current.outY = current.y;
    }
  }
  applySceneNodesToShape(shape, parsed.nodes, parsed.closed);
  return true;
}

/** 切换闭合路径与开放路径状态 */
export function togglePathClosed(shape: Shape): boolean {
  const parsed = getSceneNodes(shape);
  if (parsed.nodes.length < 2) {
    return false;
  }
  applySceneNodesToShape(shape, parsed.nodes, !parsed.closed);
  return true;
}

/** 将多边形、矩形或曲线转换为可逐节点编辑的 SVG 路径 */
export function convertShapeToPath(shape: Shape): boolean {
  if (shape.kind === "path") {
    const parsed = getSceneNodes(shape);
    if (parsed.nodes.length >= 2) {
      applySceneNodesToShape(shape, parsed.nodes, parsed.closed);
      return true;
    }
    return false;
  }
  if (shape.kind === "polygon") {
    const parsed = getSceneNodes(shape);
    if (parsed.nodes.length >= 3) {
      shape.kind = "path";
      shape.name = "SVG 路径";
      shape.points = [];
      applySceneNodesToShape(shape, parsed.nodes, true);
      return true;
    }
  }
  if (shape.kind === "rect") {
    const left = shape.x;
    const top = shape.y;
    const right = shape.x + shape.width;
    const bottom = shape.y + shape.height;
    const nodes = [
      cornerNode({ x: left, y: top }),
      cornerNode({ x: right, y: top }),
      cornerNode({ x: right, y: bottom }),
      cornerNode({ x: left, y: bottom })
    ];
    shape.kind = "path";
    shape.name = "SVG 路径";
    applySceneNodesToShape(shape, nodes, true);
    return true;
  }
  if (shape.kind === "curve" || shape.kind === "pencil") {
    const parsed = getSceneNodes(shape);
    if (parsed.nodes.length >= 2) {
      shape.kind = "path";
      shape.name = "SVG 路径";
      applySceneNodesToShape(shape, parsed.nodes, parsed.closed);
      return true;
    }
  }
  return false;
}
