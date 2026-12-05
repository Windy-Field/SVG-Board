import { MAX_COORDINATE, MIN_POLYGON_SIDES } from "../core/model";
import type { Point, RelationKind, Shape } from "../core/types";
import { fitPolygon, regularPoints } from "../objects/shapes";

// 小于一个画布单位的外框不能确定有效的二维图形
const MIN_FIGURE_SPAN = 1;

/** 判断构造关系是否用点控制外框或多边形 */
export function isFigureRelation(kind: RelationKind): boolean {
  return (
    kind === "box-from-points" ||
    kind === "square-from-points" ||
    kind === "polygon-from-points" ||
    kind === "regular-polygon-from-points"
  );
}

/** 矩形和椭圆取对角，正方形取较长的坐标差作为边长 */
function updateBox(draft: Shape, first: Point, second: Point): void {
  let endX = second.x;
  let endY = second.y;
  if (draft.relation.kind === "square-from-points") {
    const horizontal = endX - first.x;
    const vertical = endY - first.y;
    const size = Math.max(Math.abs(horizontal), Math.abs(vertical));
    endX = first.x + size;
    endY = first.y + size;
    if (horizontal < 0) {
      endX = first.x - size;
    }
    if (vertical < 0) {
      endY = first.y - size;
    }
  }
  draft.x = Math.min(first.x, endX);
  draft.y = Math.min(first.y, endY);
  draft.width = Math.abs(endX - first.x);
  draft.height = Math.abs(endY - first.y);
}

/** 自定义多边形取各个顶点，正多边形取中心和一个顶点 */
function updatePolygon(draft: Shape, points: Shape[]): void {
  draft.x = 0;
  draft.y = 0;
  draft.points = [];
  if (draft.relation.kind === "regular-polygon-from-points") {
    const center = points[0];
    const vertex = points[1];
    const horizontal = vertex.x - center.x;
    const vertical = vertex.y - center.y;
    const radius = Math.hypot(horizontal, vertical);
    const angle = Math.atan2(vertical, horizontal);
    const diameter = radius * 2;
    draft.x = center.x - radius;
    draft.y = center.y - radius;
    draft.points = regularPoints(diameter, diameter, draft.sides, angle);
  } else {
    draft.sides = points.length;
    for (const point of points) {
      draft.points.push({ x: point.x, y: point.y });
    }
  }
  fitPolygon(draft);
}

/** 根据控制点更新图形，退化或超出坐标范围时保留上一次可保存的尺寸 */
export function updateFigureFromPoints(shape: Shape, points: Shape[]): boolean {
  if (points.length < 2) {
    return false;
  }
  const draft = Object.assign({}, shape);
  if (shape.kind === "polygon") {
    if (shape.relation.kind === "polygon-from-points" && points.length < MIN_POLYGON_SIDES) {
      return false;
    }
    if (
      shape.relation.kind === "regular-polygon-from-points" &&
      Math.hypot(points[1].x - points[0].x, points[1].y - points[0].y) < MIN_FIGURE_SPAN
    ) {
      return false;
    }
    updatePolygon(draft, points);
  } else {
    updateBox(draft, points[0], points[1]);
  }
  if (
    Math.abs(draft.x) > MAX_COORDINATE ||
    Math.abs(draft.y) > MAX_COORDINATE ||
    draft.width < MIN_FIGURE_SPAN ||
    draft.width > MAX_COORDINATE ||
    draft.height < MIN_FIGURE_SPAN ||
    draft.height > MAX_COORDINATE
  ) {
    return false;
  }
  shape.x = draft.x;
  shape.y = draft.y;
  shape.width = draft.width;
  shape.height = draft.height;
  shape.points = draft.points;
  shape.sides = draft.sides;
  return true;
}
