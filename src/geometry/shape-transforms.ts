import { Path, util } from "fabric";
import type { TMat2D } from "fabric";
import {
  getBounds,
  getRotatedBounds,
  isDependent,
  isLine,
  MAX_ARRAY_COUNT,
  MAX_COORDINATE,
  MAX_NAME_LENGTH,
  MAX_PATH_LENGTH,
  MAX_SHAPES
} from "../core/model";
import type { BoardDocument, PathNode, Point, Shape } from "../core/types";
import { fitPolygon, regularPoints } from "../objects/shapes";
import { getLinePoints, SAME_POINT_DISTANCE } from "./geometry";
import { applySceneNodesToShape, getSceneNodes } from "./paths";

/** 描述点的位置变换，以及图形角度和渐变方向的变化 */
interface ShapeTransform {
  mapPoint: (point: Point) => Point;
  angleOffset: number;
  angleDirection: number;
}

/** 用翻转方向或旋转角度创建可重复使用的变换 */
function createTransform(center: Point, angleOffset: number, reflected: boolean): ShapeTransform {
  let direction = 1;
  if (reflected) {
    direction = -1;
  }
  const radians = (angleOffset * Math.PI) / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);

  /** 先把中心当作原点，变换后再移回画布坐标 */
  function mapPoint(point: Point): Point {
    const horizontal = point.x - center.x;
    const vertical = (point.y - center.y) * direction;
    return {
      x: center.x + horizontal * cosine - vertical * sine,
      y: center.y + horizontal * sine + vertical * cosine
    };
  }

  return { mapPoint: mapPoint, angleOffset: angleOffset, angleDirection: direction };
}

/** 根据来源图形和变换中心计算翻转或旋转后的位置 */
function applyShapeTransform(target: Shape, source: Shape, transform: ShapeTransform): void {
  target.kind = source.kind;
  target.lineType = source.lineType;
  if (source.gradient !== undefined) {
    target.gradient = structuredClone(source.gradient);
    target.gradient.angle = transformedAngle(source.gradient.angle, transform);
  }
  if (source.kind === "point") {
    const moved = transform.mapPoint({ x: source.x, y: source.y });
    target.x = moved.x;
    target.y = moved.y;
    target.rotation = 0;
    return;
  }
  if (isLine(source)) {
    const endpoints = getLinePoints(source);
    const p0 = transform.mapPoint(endpoints[0]);
    const p1 = transform.mapPoint(endpoints[1]);
    target.x = p0.x;
    target.y = p0.y;
    target.width = p1.x - p0.x;
    target.height = p1.y - p0.y;
    target.rotation = 0;
    return;
  }
  if (source.kind === "path" || source.kind === "curve" || source.kind === "pencil") {
    if (source.pathNodes === undefined && source.path !== "") {
      transformRawPath(target, source, transform);
      return;
    }
    const parsed = getSceneNodes(source);
    if (parsed.nodes.length >= 2) {
      const transformed: PathNode[] = [];
      for (const node of parsed.nodes) {
        const anchor = transform.mapPoint({ x: node.x, y: node.y });
        const hIn = transform.mapPoint({ x: node.inX, y: node.inY });
        const hOut = transform.mapPoint({ x: node.outX, y: node.outY });
        transformed.push({
          x: anchor.x,
          y: anchor.y,
          inX: hIn.x,
          inY: hIn.y,
          outX: hOut.x,
          outY: hOut.y,
          smooth: node.smooth
        });
      }
      applySceneNodesToShape(target, transformed, parsed.closed);
      return;
    }
  }
  if (source.kind === "polygon") {
    const bounds = getBounds(source);
    let basePoints = source.points;
    if (basePoints.length < 3) {
      basePoints = regularPoints(bounds.width, bounds.height, source.sides);
    }
    const boxCenter = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    const angle = (source.rotation * Math.PI) / 180;
    let minX = basePoints[0].x;
    let minY = basePoints[0].y;
    let maxX = basePoints[0].x;
    let maxY = basePoints[0].y;
    for (const pt of basePoints) {
      minX = Math.min(minX, pt.x);
      minY = Math.min(minY, pt.y);
      maxX = Math.max(maxX, pt.x);
      maxY = Math.max(maxY, pt.y);
    }
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const sceneVertices: Point[] = [];
    for (const pt of basePoints) {
      const localX = ((pt.x - minX) * bounds.width) / spanX - bounds.width / 2;
      const localY = ((pt.y - minY) * bounds.height) / spanY - bounds.height / 2;
      const scenePt = {
        x: boxCenter.x + localX * Math.cos(angle) - localY * Math.sin(angle),
        y: boxCenter.y + localX * Math.sin(angle) + localY * Math.cos(angle)
      };
      sceneVertices.push(transform.mapPoint(scenePt));
    }
    target.x = 0;
    target.y = 0;
    target.rotation = 0;
    target.points = sceneVertices;
    target.sides = sceneVertices.length;
    fitPolygon(target);
    return;
  }
  const sourceCenter = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const nextCenter = transform.mapPoint(sourceCenter);
  target.width = source.width;
  target.height = source.height;
  target.x = nextCenter.x - source.width / 2;
  target.y = nextCenter.y - source.height / 2;
  target.rotation = transformedAngle(source.rotation, transform);
}

/** 变换 SVG 路径的全部子路径，保留原有断点和镂空轮廓 */
function transformRawPath(target: Shape, source: Shape, transform: ShapeTransform): void {
  const raw = new Path(source.path);
  const angle = (source.rotation * Math.PI) / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  let scaleX = 1;
  let scaleY = 1;
  if (raw.width > 0) {
    scaleX = source.width / raw.width;
  }
  if (raw.height > 0) {
    scaleY = source.height / raw.height;
  }
  const center = { x: source.x + source.width / 2, y: source.y + source.height / 2 };
  const origin = transform.mapPoint(center);
  const horizontal = transform.mapPoint({
    x: center.x + cosine * scaleX,
    y: center.y + sine * scaleX
  });
  const vertical = transform.mapPoint({
    x: center.x - sine * scaleY,
    y: center.y + cosine * scaleY
  });
  const matrix: TMat2D = [
    horizontal.x - origin.x,
    horizontal.y - origin.y,
    vertical.x - origin.x,
    vertical.y - origin.y,
    origin.x,
    origin.y
  ];
  const commands = util.transformPath(raw.path, matrix, raw.pathOffset);
  const path = util.joinPath(commands, 6);
  const bounds = new Path(path);
  target.path = path;
  target.pathClosed = source.pathClosed;
  target.x = bounds.pathOffset.x - bounds.width / 2;
  target.y = bounds.pathOffset.y - bounds.height / 2;
  target.width = Math.max(1, bounds.width);
  target.height = Math.max(1, bounds.height);
  target.rotation = 0;
  delete target.pathNodes;
  raw.dispose();
  bounds.dispose();
}

/** 将角度收在一圈内，避免多次变换后超过保存范围 */
function transformedAngle(angle: number, transform: ShapeTransform): number {
  const result = (transform.angleOffset + angle * transform.angleDirection) % 360;
  if (result > 180) {
    return result - 360;
  }
  return result;
}

/** 由最后选中的点或线确定中心或轴线 */
function symmetryTransform(reference: Shape): ShapeTransform | null {
  if (reference.kind === "point") {
    return createTransform(reference, 180, false);
  }
  if (reference.kind !== "line") {
    return null;
  }
  const endpoints = getLinePoints(reference);
  const first = endpoints[0];
  const second = endpoints[1];
  const horizontal = second.x - first.x;
  const vertical = second.y - first.y;
  if (Math.hypot(horizontal, vertical) < SAME_POINT_DISTANCE) {
    return null;
  }
  // 坐标中的 y 轴向下，对称变换按画面坐标反射
  const angle = (Math.atan2(vertical, horizontal) * 180) / Math.PI;
  return createTransform(first, angle * 2, true);
}

/** 判断最后选中的对象能否作为对称轴或中心点 */
export function isSymmetryReference(shape: Shape | undefined): boolean {
  if (shape === undefined) {
    return false;
  }
  return symmetryTransform(shape) !== null;
}

/** 按原图和参考对象重算副本，越界或轴线退化时暂时隐藏结果 */
export function updateSymmetryShape(target: Shape, source: Shape, reference: Shape): boolean {
  const transform = symmetryTransform(reference);
  if (transform === null || !supportsSymmetry(source)) {
    return false;
  }
  const candidate = structuredClone(target);
  applyShapeTransform(candidate, source, transform);
  for (const value of [candidate.x, candidate.y, candidate.width, candidate.height]) {
    if (!Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE) {
      return false;
    }
  }
  if (candidate.path.length > MAX_PATH_LENGTH) {
    return false;
  }
  Object.assign(target, candidate);
  if (candidate.pathNodes === undefined) {
    delete target.pathNodes;
  }
  return true;
}

/** 公式曲线和整张 SVG 图像无法用当前图元精确保留镜像 */
function supportsSymmetry(shape: Shape): boolean {
  return shape.kind !== "function" && shape.kind !== "svg-image" && shape.kind !== "connector";
}

/** 批量构造对称副本，全部有效时才加入画板 */
export function createSymmetryCopies(document: BoardDocument, selected: Shape[]): string[] {
  if (selected.length < 2) {
    throw new Error("先选图形，最后选轴线或中心点");
  }
  const reference = selected[selected.length - 1];
  if (symmetryTransform(reference) === null) {
    throw new Error("最后选一条线或一个几何点");
  }
  if (document.shapes.length + selected.length - 1 > MAX_SHAPES) {
    throw new Error("对象数量已达上限");
  }
  const copies: Shape[] = [];
  const ids: string[] = [];
  const groups = new Map<string, string>();
  for (let index = 0; index < selected.length - 1; index = index + 1) {
    const source = selected[index];
    if (!supportsSymmetry(source)) {
      throw new Error("函数曲线、连接线和整图 SVG 不支持对称");
    }
    const copy = structuredClone(source);
    copy.id = crypto.randomUUID();
    const suffix = " 对称";
    copy.name = source.name.slice(0, MAX_NAME_LENGTH - suffix.length) + suffix;
    copy.locked = true;
    copy.layer = document.shapes.length + copies.length;
    copy.relation = { kind: "reflect", sources: [source.id, reference.id] };
    delete copy.textPathId;
    delete copy.symbolId;
    if (copy.group !== "") {
      if (!groups.has(copy.group)) {
        groups.set(copy.group, crypto.randomUUID());
      }
      copy.group = groups.get(copy.group) || "";
    }
    if (!updateSymmetryShape(copy, source, reference)) {
      throw new Error("对称结果超出画布坐标范围");
    }
    copies.push(copy);
    ids.push(copy.id);
  }
  for (const copy of copies) {
    document.shapes.push(copy);
  }
  return ids;
}

/** 计算选区整体中心，供水平/垂直翻转与环形阵列使用 */
function selectionCenter(shapes: Shape[]): Point {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of shapes) {
    const box = getRotatedBounds(shape);
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
}

/** 对选中的自由对象执行水平或垂直翻转 */
export function flipShapes(shapes: Shape[], axis: "horizontal" | "vertical"): number {
  const movable: Shape[] = [];
  for (const shape of shapes) {
    if (!shape.locked && !isDependent(shape) && shape.kind !== "function") {
      movable.push(shape);
    }
  }
  if (movable.length === 0) {
    throw new Error("请先选择可移动的未锁定图形");
  }
  const center = selectionCenter(movable);
  let angle = 180;
  if (axis === "vertical") {
    angle = 0;
  }
  const transform = createTransform(center, angle, true);
  // 矩形等对称外形的方向保持原有翻转习惯
  transform.angleOffset = 0;
  for (const shape of movable) {
    applyShapeTransform(shape, shape, transform);
  }
  return movable.length;
}

/** 按行列数和间距生成选区的网格阵列副本 */
export function createGridArray(
  document: BoardDocument,
  selected: Shape[],
  rows: number,
  columns: number,
  gapX: number,
  gapY: number
): string[] {
  if (selected.length === 0) {
    throw new Error("请先选择要阵列的图形");
  }
  if (
    !Number.isInteger(rows) ||
    !Number.isInteger(columns) ||
    rows < 1 ||
    columns < 1 ||
    rows > MAX_ARRAY_COUNT ||
    columns > MAX_ARRAY_COUNT
  ) {
    throw new Error("阵列行列数必须在 1 到 " + MAX_ARRAY_COUNT + " 之间");
  }
  const copyCount = rows * columns - 1;
  if (copyCount <= 0) {
    return [];
  }
  if (document.shapes.length + copyCount * selected.length > MAX_SHAPES) {
    throw new Error("阵列后对象数量超过上限");
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const shape of selected) {
    const box = getRotatedBounds(shape);
    minX = Math.min(minX, box.x);
    minY = Math.min(minY, box.y);
    maxX = Math.max(maxX, box.x + box.width);
    maxY = Math.max(maxY, box.y + box.height);
  }
  const stepX = maxX - minX + gapX;
  const stepY = maxY - minY + gapY;
  const createdIds: string[] = [];
  for (let row = 0; row < rows; row = row + 1) {
    for (let column = 0; column < columns; column = column + 1) {
      if (row === 0 && column === 0) {
        continue;
      }
      const groupMap = new Map<string, string>();
      for (const source of selected) {
        const copy = structuredClone(source);
        copy.id = crypto.randomUUID();
        copy.relation = { kind: "none", sources: [] };
        copy.locked = false;
        if (copy.group !== "") {
          if (!groupMap.has(copy.group)) {
            groupMap.set(copy.group, crypto.randomUUID());
          }
          copy.group = groupMap.get(copy.group) || "";
        }
        copy.x = copy.x + column * stepX;
        copy.y = copy.y + row * stepY;
        copy.layer = document.shapes.length;
        document.shapes.push(copy);
        createdIds.push(copy.id);
      }
    }
  }
  return createdIds;
}

/** 围绕选区下方的旋转中心生成均匀分布的环形阵列副本 */
export function createPolarArray(
  document: BoardDocument,
  selected: Shape[],
  count: number,
  radius: number
): string[] {
  if (selected.length === 0) {
    throw new Error("请先选择要环绕阵列的图形");
  }
  if (!Number.isInteger(count) || count < 2 || count > MAX_ARRAY_COUNT) {
    throw new Error("环形阵列份数必须在 2 到 " + MAX_ARRAY_COUNT + " 之间");
  }
  if (!Number.isFinite(radius) || radius < 0 || radius > 10000) {
    throw new Error("环绕半径无效");
  }
  if (document.shapes.length + (count - 1) * selected.length > MAX_SHAPES) {
    throw new Error("阵列后对象数量超过上限");
  }
  const baseCenter = selectionCenter(selected);
  const pivot = { x: baseCenter.x, y: baseCenter.y + radius };
  const createdIds: string[] = [];
  for (let index = 1; index < count; index = index + 1) {
    const transform = createTransform(pivot, (index * 360) / count, false);
    const groupMap = new Map<string, string>();
    for (const source of selected) {
      const copy = structuredClone(source);
      copy.id = crypto.randomUUID();
      copy.relation = { kind: "none", sources: [] };
      copy.locked = false;
      if (copy.group !== "") {
        if (!groupMap.has(copy.group)) {
          groupMap.set(copy.group, crypto.randomUUID());
        }
        copy.group = groupMap.get(copy.group) || "";
      }
      applyShapeTransform(copy, source, transform);
      copy.layer = document.shapes.length;
      document.shapes.push(copy);
      createdIds.push(copy.id);
    }
  }
  return createdIds;
}
