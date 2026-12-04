import Flatten from "@flatten-js/core";
import { util } from "fabric";
import { createShape, getBounds, MAX_PATH_LENGTH, MAX_SHAPES } from "../core/model";
import type { BoardDocument, Point, Shape } from "../core/types";
import { outlinePoints } from "./outlines";
import { applySceneNodesToShape, cornerNode } from "./paths";

// 布尔运算支持的操作类型
export type BooleanOperationKind = "union" | "subtract" | "intersect" | "exclude";

// 采样三次贝塞尔曲线每段的细分步数
const CURVE_SAMPLE_STEPS = 16;
// 判定相邻采样点重合的最小距离
const MIN_VERTEX_DISTANCE = 0.01;

/** 计算三次贝塞尔曲线在参数 t 处的坐标 */
function sampleCubic(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const rest = 1 - t;
  const x =
    rest * rest * rest * p0.x +
    3 * rest * rest * t * p1.x +
    3 * rest * t * t * p2.x +
    t * t * t * p3.x;
  const y =
    rest * rest * rest * p0.y +
    3 * rest * rest * t * p1.y +
    3 * rest * t * t * p2.y +
    t * t * t * p3.y;
  return { x: x, y: y };
}

/** 去除连续重复点，保证传入多边形构造器的顶点序列有效 */
function cleanRing(points: Point[]): Flatten.Point[] {
  const result: Flatten.Point[] = [];
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      continue;
    }
    const last = result[result.length - 1];
    if (
      last !== undefined &&
      Math.hypot(point.x - last.x, point.y - last.y) < MIN_VERTEX_DISTANCE
    ) {
      continue;
    }
    result.push(new Flatten.Point(point.x, point.y));
  }
  if (result.length >= 2) {
    const first = result[0];
    const last = result[result.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < MIN_VERTEX_DISTANCE) {
      result.pop();
    }
  }
  return result;
}

/** 从带孔洞或多子路径的 SVG 路径中解析多个独立顶点环 */
function pathRings(shape: Shape): Flatten.Point[][] {
  const commands = util.makePathSimpler(util.parsePath(shape.path));
  const rawRings: Point[][] = [];
  let current: Point[] = [];
  let pen: Point = { x: 0, y: 0 };
  for (const command of commands) {
    const code = command[0];
    if (code === "M") {
      if (current.length >= 3) {
        rawRings.push(current);
      }
      pen = { x: command[1], y: command[2] };
      current = [pen];
    } else if (code === "L") {
      pen = { x: command[1], y: command[2] };
      current.push(pen);
    } else if (code === "Q") {
      const c1 = {
        x: pen.x + (2 / 3) * (command[1] - pen.x),
        y: pen.y + (2 / 3) * (command[2] - pen.y)
      };
      const end = { x: command[3], y: command[4] };
      const c2 = {
        x: end.x + (2 / 3) * (command[1] - end.x),
        y: end.y + (2 / 3) * (command[2] - end.y)
      };
      for (let step = 1; step <= CURVE_SAMPLE_STEPS; step = step + 1) {
        current.push(sampleCubic(pen, c1, c2, end, step / CURVE_SAMPLE_STEPS));
      }
      pen = end;
    } else if (code === "C") {
      const c1 = { x: command[1], y: command[2] };
      const c2 = { x: command[3], y: command[4] };
      const end = { x: command[5], y: command[6] };
      for (let step = 1; step <= CURVE_SAMPLE_STEPS; step = step + 1) {
        current.push(sampleCubic(pen, c1, c2, end, step / CURVE_SAMPLE_STEPS));
      }
      pen = end;
    } else if ((code === "Z" || code === "z") && current.length >= 3) {
      rawRings.push(current);
      current = [];
    }
  }
  if (current.length >= 3) {
    rawRings.push(current);
  }
  if (rawRings.length === 0) {
    return [];
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const ring of rawRings) {
    for (const point of ring) {
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
  }
  const rawW = Math.max(1, maxX - minX);
  const rawH = Math.max(1, maxY - minY);
  const bounds = getBounds(shape);
  const scaleX = bounds.width / rawW;
  const scaleY = bounds.height / rawH;
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  const radians = (shape.rotation * Math.PI) / 180;
  const sceneRings: Flatten.Point[][] = [];
  for (const ring of rawRings) {
    const transformed: Point[] = [];
    for (const point of ring) {
      const localX = (point.x - minX) * scaleX - bounds.width / 2;
      const localY = (point.y - minY) * scaleY - bounds.height / 2;
      transformed.push({
        x: centerX + localX * Math.cos(radians) - localY * Math.sin(radians),
        y: centerY + localX * Math.sin(radians) + localY * Math.cos(radians)
      });
    }
    const cleaned = cleanRing(transformed);
    if (cleaned.length >= 3) {
      sceneRings.push(cleaned);
    }
  }
  return sceneRings;
}

/** 判断图形是否属于可参与布尔造型的封闭或路径图形 */
export function supportsBooleanOp(shape: Shape): boolean {
  return (
    shape.kind === "rect" ||
    shape.kind === "ellipse" ||
    shape.kind === "diamond" ||
    shape.kind === "polygon" ||
    shape.kind === "path" ||
    shape.kind === "curve"
  );
}

/** 将单个图形转换为几何库的多边形对象 */
function shapeToFlattenPolygon(shape: Shape): Flatten.Polygon {
  const polygon = new Flatten.Polygon();
  if (shape.kind === "path" || shape.kind === "curve") {
    const rings = pathRings(shape);
    for (const ring of rings) {
      polygon.addFace(ring);
    }
    return polygon;
  }
  const ring = cleanRing(outlinePoints(shape));
  if (ring.length >= 3) {
    polygon.addFace(ring);
  }
  return polygon;
}

/** 计算两个多边形的异或结果，由两次差集再并集得到 */
function xorPolygons(first: Flatten.Polygon, second: Flatten.Polygon): Flatten.Polygon {
  const leftOnly = Flatten.BooleanOperations.subtract(first, second);
  const rightOnly = Flatten.BooleanOperations.subtract(second, first);
  return Flatten.BooleanOperations.unify(leftOnly, rightOnly);
}

/** 把布尔运算结果多边形的各个面提取成标准 SVG 路径并写入新图形 */
function buildResultShape(template: Shape, result: Flatten.Polygon, layer: number): Shape {
  const faceRings: Point[][] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const face of result.faces) {
    const ring: Point[] = [];
    for (const edge of face) {
      const point = edge.start;
      ring.push({ x: point.x, y: point.y });
      minX = Math.min(minX, point.x);
      minY = Math.min(minY, point.y);
      maxX = Math.max(maxX, point.x);
      maxY = Math.max(maxY, point.y);
    }
    if (ring.length >= 3) {
      faceRings.push(ring);
    }
  }
  if (faceRings.length === 0 || !Number.isFinite(minX)) {
    throw new Error("所选图形在该布尔运算下没有有效结果");
  }
  const created = createShape("path", { x: minX, y: minY });
  created.name = "布尔路径";
  created.stroke = template.stroke;
  created.fill = template.fill;
  created.strokeWidth = template.strokeWidth;
  created.opacity = template.opacity;
  created.dash = template.dash;
  created.layer = layer;
  if (template.gradient !== undefined) {
    created.gradient = Object.assign({}, template.gradient);
  }
  if (faceRings.length === 1) {
    const nodes = [];
    for (const point of faceRings[0]) {
      nodes.push(cornerNode(point));
    }
    applySceneNodesToShape(created, nodes, true);
    return created;
  }
  // 多个面包含外框与孔洞时保留完整子路径，不强制写单环节点数组
  const width = Math.max(1, maxX - minX);
  const height = Math.max(1, maxY - minY);
  const commands: string[] = [];
  for (const ring of faceRings) {
    for (let index = 0; index < ring.length; index = index + 1) {
      const rx = Math.round((ring[index].x - minX) * 100) / 100;
      const ry = Math.round((ring[index].y - minY) * 100) / 100;
      if (index === 0) {
        commands.push("M " + rx + " " + ry);
      } else {
        commands.push("L " + rx + " " + ry);
      }
    }
    commands.push("Z");
  }
  const path = commands.join(" ");
  if (path.length > MAX_PATH_LENGTH) {
    throw new Error("布尔结果路径过长，请减少选中图形复杂度");
  }
  created.x = minX;
  created.y = minY;
  created.width = width;
  created.height = height;
  created.path = path;
  created.pathClosed = true;
  return created;
}

/** 对选中的多个封闭图形执行布尔造型运算，替换原图形并返回新生成路径 */
export function applyBooleanOperation(
  document: BoardDocument,
  selected: Shape[],
  operation: BooleanOperationKind
): Shape {
  if (selected.length < 2) {
    throw new Error("请至少选择两个封闭图形执行布尔运算");
  }
  for (const shape of selected) {
    if (!supportsBooleanOp(shape)) {
      throw new Error("布尔运算只支持矩形、圆、菱形、多边形和路径");
    }
    if (shape.locked) {
      throw new Error("请先解锁选中的图形再执行布尔运算");
    }
  }
  let current = shapeToFlattenPolygon(selected[0]);
  if (current.faces.size === 0) {
    throw new Error("首个图形无法生成有效多边形");
  }
  for (let index = 1; index < selected.length; index = index + 1) {
    const next = shapeToFlattenPolygon(selected[index]);
    if (next.faces.size === 0) {
      continue;
    }
    if (operation === "union") {
      current = Flatten.BooleanOperations.unify(current, next);
    } else if (operation === "subtract") {
      current = Flatten.BooleanOperations.subtract(current, next);
    } else if (operation === "intersect") {
      current = Flatten.BooleanOperations.intersect(current, next);
    } else {
      current = xorPolygons(current, next);
    }
  }
  if (current.faces.size === 0) {
    throw new Error("所选图形在该布尔运算下没有相交或剩余区域");
  }
  const selectedIds = new Set<string>();
  let maxLayer = 0;
  for (const shape of selected) {
    selectedIds.add(shape.id);
    maxLayer = Math.max(maxLayer, shape.layer);
  }
  const created = buildResultShape(selected[0], current, maxLayer);
  const remaining: Shape[] = [];
  for (const shape of document.shapes) {
    if (!selectedIds.has(shape.id)) {
      remaining.push(shape);
    }
  }
  if (remaining.length >= MAX_SHAPES) {
    throw new Error("对象数量已达上限");
  }
  remaining.push(created);
  document.shapes = remaining;
  return created;
}
