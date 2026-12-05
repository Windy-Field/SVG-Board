import type { Point, RelationKind, Shape, Tool } from "../core/types";

/** 保存一种图形使用的关系类型和初始控制点位置 */
export interface FigureControlPlan {
  relation: RelationKind;
  positions: Point[];
}

/** 判断绘图工具是否会为图形创建控制点 */
export function usesFigureControlPoints(tool: Tool): boolean {
  return (
    tool === "line" ||
    tool === "ray" ||
    tool === "straight" ||
    tool === "rect" ||
    tool === "square" ||
    tool === "ellipse" ||
    tool === "circle" ||
    tool === "diamond" ||
    tool === "polygon"
  );
}

/** 返回线段端点、图形对角点或多边形中心与顶点 */
export function createFigureControlPlan(shape: Shape, tool: Tool): FigureControlPlan | undefined {
  const positions: Point[] = [];
  let relation: RelationKind = "segment";
  if (shape.kind === "line") {
    positions.push({ x: shape.x, y: shape.y });
    positions.push({ x: shape.x + shape.width, y: shape.y + shape.height });
  } else if (shape.kind === "polygon" && tool === "polygon") {
    relation = "regular-polygon-from-points";
    positions.push({ x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 });
    positions.push({ x: shape.x + shape.width / 2, y: shape.y });
  } else if (shape.kind === "polygon") {
    return undefined;
  } else if (shape.kind === "ellipse" && tool === "circle") {
    relation = "circle-from-points";
    positions.push({ x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 });
    positions.push({ x: shape.x + shape.width, y: shape.y + shape.height / 2 });
  } else if (shape.kind === "ellipse") {
    relation = "box-from-points";
    positions.push({ x: shape.x, y: shape.y });
    positions.push({ x: shape.x + shape.width, y: shape.y + shape.height });
  } else if (shape.kind === "rect" && tool === "square") {
    relation = "square-from-points";
    positions.push({ x: shape.x, y: shape.y });
    positions.push({ x: shape.x + shape.width, y: shape.y + shape.height });
  } else if (shape.kind === "rect") {
    relation = "box-from-points";
    positions.push({ x: shape.x, y: shape.y });
    positions.push({ x: shape.x + shape.width, y: shape.y + shape.height });
  } else {
    return undefined;
  }
  return { relation: relation, positions: positions };
}

/** 将自定义多边形的所有顶点作为独立控制点 */
export function createCustomPolygonPlan(vertices: Point[]): FigureControlPlan {
  const positions: Point[] = [];
  for (const vertex of vertices) {
    positions.push({ x: vertex.x, y: vertex.y });
  }
  return { relation: "polygon-from-points", positions: positions };
}
