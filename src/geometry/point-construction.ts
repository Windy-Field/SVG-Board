import { createShape, MAX_COORDINATE } from "../core/model";
import type { Point, PointConstructionTool, Shape } from "../core/types";

// 小于这个距离时，来源点无法确定唯一方向或圆心
const MIN_POINT_DISTANCE = 0.000001;

/** 检查字符串是否为按多个几何点创建对象的工具 */
export function isPointConstructionTool(tool: string): tool is PointConstructionTool {
  return (
    tool === "linked-segment" ||
    tool === "linked-ray" ||
    tool === "vector" ||
    tool === "linked-circle" ||
    tool === "circle-through-three" ||
    tool === "point-midpoint" ||
    tool === "perpendicular-bisector"
  );
}

/** 返回构造需要的点数，三点圆使用三个不重复的点 */
export function pointConstructionCount(tool: PointConstructionTool): number {
  if (tool === "circle-through-three") {
    return 3;
  }
  return 2;
}

/** 创建几何构造对象，不把中间计算点加入画板 */
export function createPointConstruction(
  tool: PointConstructionTool,
  points: Shape[]
): Shape | undefined {
  if (points.length !== pointConstructionCount(tool)) {
    return undefined;
  }
  const first = points[0];
  const second = points[1];
  const sources: string[] = [];
  for (const point of points) {
    if (point.kind !== "point" || sources.includes(point.id)) {
      return undefined;
    }
    sources.push(point.id);
  }
  let shape = createShape("line", first);
  shape.relation = { kind: "segment", sources: sources };
  if (tool === "linked-segment") {
    shape.name = "两点线段";
  } else if (tool === "linked-ray") {
    shape.name = "动态射线";
    shape.lineType = "ray";
  } else if (tool === "vector") {
    shape = createShape("arrow", first);
    shape.relation = { kind: "segment", sources: sources };
    shape.name = "向量";
  } else if (tool === "linked-circle" || tool === "circle-through-three") {
    shape = createShape("ellipse", first);
    shape.name = "圆";
    shape.relation = { kind: "circle-from-points", sources: sources };
    if (tool === "circle-through-three") {
      shape.name = "三点圆";
    }
  } else if (tool === "point-midpoint") {
    shape = createShape("point", first);
    shape.name = "中点";
    shape.relation = { kind: "midpoint-from-points", sources: sources };
  } else if (tool === "perpendicular-bisector") {
    shape.name = "垂直平分线";
    shape.lineType = "straight";
    shape.relation = { kind: "perpendicular-bisector", sources: sources };
  }
  if (shape.kind !== "point") {
    shape.fill = "none";
  }
  shape.locked = true;
  if (!updatePointConstruction(shape, first, second, points[2])) {
    return undefined;
  }
  return shape;
}

/** 根据来源点更新构造对象，来源重合或三点共线时返回 false */
export function updatePointConstruction(
  shape: Shape,
  first: Point,
  second: Point,
  third?: Point
): boolean {
  const horizontal = second.x - first.x;
  const vertical = second.y - first.y;
  const distance = Math.hypot(horizontal, vertical);
  if (distance < MIN_POINT_DISTANCE) {
    return false;
  }
  if (shape.relation.kind === "midpoint-from-points") {
    shape.x = first.x + horizontal / 2;
    shape.y = first.y + vertical / 2;
    return true;
  }
  if (shape.relation.kind === "perpendicular-bisector") {
    const middleX = first.x + horizontal / 2;
    const middleY = first.y + vertical / 2;
    shape.x = middleX + vertical / 2;
    shape.y = middleY - horizontal / 2;
    shape.width = -vertical;
    shape.height = horizontal;
    return isPointInsideLimit(shape.x, shape.y, shape.width, shape.height);
  }
  if (shape.relation.kind === "segment") {
    shape.x = first.x;
    shape.y = first.y;
    shape.width = horizontal;
    shape.height = vertical;
    return isPointInsideLimit(shape.x, shape.y, shape.width, shape.height);
  }
  let centerX = first.x;
  let centerY = first.y;
  let radius = distance;
  if (third !== undefined) {
    const center = findCircumcenter(first, second, third);
    if (center === undefined) {
      return false;
    }
    centerX = center.x;
    centerY = center.y;
    radius = Math.hypot(first.x - centerX, first.y - centerY);
  }
  const diameter = radius * 2;
  shape.x = centerX - radius;
  shape.y = centerY - radius;
  shape.width = diameter;
  shape.height = diameter;
  return radius > MIN_POINT_DISTANCE && isPointInsideLimit(shape.x, shape.y, diameter, diameter);
}

/** 用垂直平分线交点求圆心，三点共线时没有圆心 */
function findCircumcenter(first: Point, second: Point, third: Point): Point | undefined {
  const firstX = second.x - first.x;
  const firstY = second.y - first.y;
  const secondX = third.x - first.x;
  const secondY = third.y - first.y;
  const cross = firstX * secondY - firstY * secondX;
  if (Math.abs(cross) < MIN_POINT_DISTANCE) {
    return undefined;
  }
  const firstSquare = firstX * firstX + firstY * firstY;
  const secondSquare = secondX * secondX + secondY * secondY;
  const centerX = first.x + (firstSquare * secondY - secondSquare * firstY) / (2 * cross);
  const centerY = first.y + (firstX * secondSquare - secondX * firstSquare) / (2 * cross);
  return { x: centerX, y: centerY };
}

/** 拒绝超出项目文件可保存范围的构造结果 */
function isPointInsideLimit(x: number, y: number, width: number, height: number): boolean {
  return (
    Math.abs(x) <= MAX_COORDINATE &&
    Math.abs(y) <= MAX_COORDINATE &&
    Math.abs(width) <= MAX_COORDINATE &&
    Math.abs(height) <= MAX_COORDINATE
  );
}
