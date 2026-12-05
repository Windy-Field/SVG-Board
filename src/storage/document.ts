import {
  DEFAULT_BACKGROUND,
  DEFAULT_BEND_RATIO,
  DEFAULT_POINT_RADIUS,
  DEFAULT_POLYGON_SIDES,
  MAX_ANIMATION_DURATION,
  MAX_BOARD_SIZE,
  MAX_COORDINATE,
  MAX_CORNER_RADIUS,
  MAX_DESCRIPTION_LENGTH,
  MAX_IDENTIFIER_LENGTH,
  MAX_LAYER,
  MAX_NAME_LENGTH,
  MAX_PAGES,
  MAX_POLYGON_POINTS,
  MAX_REGULAR_SIDES,
  MAX_ROTATION,
  MAX_SHADOW_BLUR,
  MAX_SHADOW_OFFSET,
  MAX_SHAPES,
  MAX_STROKE_WIDTH,
  MAX_SYMBOLS,
  MAX_TEXT_LENGTH,
  MIN_ANIMATION_DURATION,
  MIN_BOARD_SIZE,
  MIN_FONT_SIZE,
  MIN_POLYGON_SIDES,
  MIN_POINT_RADIUS,
  MAX_FONT_SIZE,
  MAX_POINT_RADIUS,
  MAX_PATH_LENGTH,
  MIN_ZOOM,
  MAX_ZOOM,
  MAX_BEND_RATIO,
  MAX_PATH_NODES
} from "../core/model";
import type {
  ArrowHeadKind,
  BoardDocument,
  BoardPage,
  BoardSettings,
  BoardSymbol,
  FunctionDefinition,
  GradientFill,
  LineCapStyle,
  LineJoinStyle,
  PathNode,
  Relation,
  ShadowStyle,
  Shape,
  ShapeKind,
  SvgAnimationKind
} from "../core/types";
import { MAX_COORDINATE_POINTS } from "../math/coordinates";
import { MAX_FIT_DEGREE, updateFunctionPath } from "../math/plots";
import { readDomainMaximum, readDomainMinimum } from "../math/domain";
import { SVG_NAMESPACE } from "./svg-image";
import { MAX_EXPRESSION_LENGTH } from "../math/expressions";
import { isFont } from "../ui/fonts";
import { isRecord } from "../core/validation";
import { straightOutlineEdges } from "../geometry/outlines";
import { isFigureRelation } from "../geometry/figures-from-points";
import { canAttachPoint } from "../geometry/point-attachment";
import { canHaveNameLabel, createBoardSettings, createDocument } from "../core/model";
import { convertPointLabels } from "../objects/point-labels";

// 项目文件大小上限，单位为字节
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
// 浏览器自动恢复作品的存储键
export const STORAGE_KEY = "svg-board-document-v1";
// 视角偏移使用屏幕像素，最大值取可精确表示的整数范围
const MAX_VIEW_OFFSET = Number.MAX_SAFE_INTEGER;

/** 读取有长度上限的字符串，不符合条件时拒绝整个文件 */
function readString(value: unknown, limit: number): string {
  if (typeof value !== "string" || value.length > limit) {
    throw new Error("文件中的文字或编号不符合格式要求");
  }
  return value;
}

/** 读取有限数值并检查范围，避免异常坐标导致画布失效 */
function readNumber(value: unknown, minimum: number, maximum: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error("文件包含无效的数值");
  }
  if (value < minimum || value > maximum) {
    throw new Error("文件中的尺寸或坐标超出允许范围");
  }
  return value;
}

/** 读取布尔值，不把字符串等输入隐式转换为开关状态 */
function readBoolean(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new Error("文件中的对象状态不符合格式要求");
  }
  return value;
}

/** 仅接受编辑器支持的对象类型 */
function readKind(value: unknown): ShapeKind {
  if (
    value === "rect" ||
    value === "ellipse" ||
    value === "diamond" ||
    value === "line" ||
    value === "arrow" ||
    value === "polygon" ||
    value === "curve" ||
    value === "function" ||
    value === "path" ||
    value === "svg-image"
  ) {
    return value;
  }
  if (value === "pencil" || value === "text" || value === "point" || value === "connector") {
    return value;
  }
  throw new Error("文件包含不支持的图形类型");
}

/** 颜色只允许十六进制或无填充，禁止导入外部资源链接 */
function readColor(value: unknown): string {
  const color = readString(value, 16);
  if (color === "none" || /^#[0-9a-f]{6}$/i.test(color)) {
    return color;
  }
  throw new Error("文件包含不支持的颜色格式");
}

/** 将未知对象逐字段转换为图形，不直接信任 JSON 中的类型 */
function readShape(value: unknown): Shape {
  if (!isRecord(value) || !isRecord(value.relation)) {
    throw new Error("文件缺少图形或构造信息");
  }
  // 旧版对称副本按保存时的位置保留，断开同步关系
  const legacySymmetry = value.relation.kind === "symmetry";
  let relationKind = value.relation.kind;
  if (legacySymmetry) {
    relationKind = "none";
  }
  if (
    relationKind !== "none" &&
    relationKind !== "connector" &&
    relationKind !== "segment" &&
    relationKind !== "midpoint" &&
    relationKind !== "intersection" &&
    relationKind !== "parallel" &&
    relationKind !== "perpendicular" &&
    relationKind !== "label" &&
    relationKind !== "point-on-outline" &&
    relationKind !== "fit" &&
    relationKind !== "bisector" &&
    relationKind !== "circle-from-points" &&
    relationKind !== "box-from-points" &&
    relationKind !== "square-from-points" &&
    relationKind !== "polygon-from-points" &&
    relationKind !== "regular-polygon-from-points" &&
    relationKind !== "midpoint-from-points" &&
    relationKind !== "perpendicular-bisector" &&
    relationKind !== "path-follow" &&
    relationKind !== "reflect"
  ) {
    throw new Error("文件包含不支持的构造关系");
  }
  let sourceLimit = MAX_COORDINATE_POINTS;
  if (relationKind === "polygon-from-points") {
    sourceLimit = MAX_POLYGON_POINTS;
  }
  if (!Array.isArray(value.relation.sources) || value.relation.sources.length > sourceLimit) {
    throw new Error("构造来源数量不正确");
  }
  const sources: string[] = [];
  if (!legacySymmetry) {
    for (const source of value.relation.sources) {
      sources.push(readString(source, MAX_IDENTIFIER_LENGTH));
    }
  }
  const path = readString(value.path, MAX_PATH_LENGTH);
  if (!/^[MLQCHVZASTmlqchvzast0-9eE.,\s+\-]*$/.test(path)) {
    throw new Error("画笔路径包含不支持的指令");
  }
  const fontFamily = readString(value.fontFamily, MAX_IDENTIFIER_LENGTH);
  if (!isFont(fontFamily)) {
    throw new Error("文件包含不支持的字体");
  }
  const textAlign = readString(value.textAlign, 10);
  if (textAlign !== "start" && textAlign !== "middle" && textAlign !== "end") {
    throw new Error("文字对齐格式不正确");
  }
  const relation: Relation = { kind: relationKind, sources: sources };
  if (!legacySymmetry) {
    readSourceEdges(relation, value.relation.sourceEdges);
  }
  const points = [];
  if (value.points !== undefined) {
    if (!Array.isArray(value.points) || value.points.length > MAX_POLYGON_POINTS) {
      throw new Error("多边形顶点过多");
    }
    for (const point of value.points) {
      if (!isRecord(point)) {
        throw new Error("顶点格式无效");
      }
      points.push({
        x: readNumber(point.x, -MAX_COORDINATE, MAX_COORDINATE),
        y: readNumber(point.y, -MAX_COORDINATE, MAX_COORDINATE)
      });
    }
  }
  if (relationKind === "label") {
    relation.offsetX = readNumber(value.relation.offsetX, -MAX_COORDINATE, MAX_COORDINATE);
    relation.offsetY = readNumber(value.relation.offsetY, -MAX_COORDINATE, MAX_COORDINATE);
  }
  if (relationKind === "point-on-outline" || relationKind === "path-follow") {
    relation.outlinePosition = readNumber(
      value.relation.outlinePosition,
      -MAX_COORDINATE,
      MAX_COORDINATE
    );
  }
  if (relationKind === "path-follow" && value.relation.followTangent !== undefined) {
    relation.followTangent = readBoolean(value.relation.followTangent);
  }
  if (
    relationKind === "segment" ||
    relationKind === "parallel" ||
    relationKind === "perpendicular" ||
    relationKind === "bisector" ||
    relationKind === "perpendicular-bisector"
  ) {
    if (value.relation.startOffset !== undefined) {
      relation.startOffset = readNumber(
        value.relation.startOffset,
        -MAX_COORDINATE,
        MAX_COORDINATE
      );
    }
    if (value.relation.endOffset !== undefined) {
      relation.endOffset = readNumber(value.relation.endOffset, -MAX_COORDINATE, MAX_COORDINATE);
    }
  }
  const shape: Shape = {
    id: readString(value.id, MAX_IDENTIFIER_LENGTH),
    kind: readKind(value.kind),
    lineType: readLineType(value.lineType),
    coordinatePoint: optionalBoolean(value.coordinatePoint),
    name: readString(value.name, MAX_NAME_LENGTH),
    x: readNumber(value.x, -MAX_COORDINATE, MAX_COORDINATE),
    y: readNumber(value.y, -MAX_COORDINATE, MAX_COORDINATE),
    width: readNumber(value.width, -MAX_COORDINATE, MAX_COORDINATE),
    height: readNumber(value.height, -MAX_COORDINATE, MAX_COORDINATE),
    cornerRadius: optionalNumber(value.cornerRadius, 0, 0, MAX_CORNER_RADIUS),
    pointRadius: optionalNumber(
      value.pointRadius,
      DEFAULT_POINT_RADIUS,
      MIN_POINT_RADIUS,
      MAX_POINT_RADIUS
    ),
    rotation: readNumber(value.rotation, -MAX_ROTATION, MAX_ROTATION),
    stroke: readColor(value.stroke),
    fill: readColor(value.fill),
    strokeWidth: readNumber(value.strokeWidth, 0, MAX_STROKE_WIDTH),
    opacity: readNumber(value.opacity, 0, 1),
    dash: readBoolean(value.dash),
    text: readString(value.text, MAX_TEXT_LENGTH),
    fontSize: readNumber(value.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE),
    fontFamily: fontFamily,
    textAlign: textAlign,
    textDirection: readTextDirection(value.textDirection),
    bold: optionalBoolean(value.bold),
    italic: optionalBoolean(value.italic),
    underline: optionalBoolean(value.underline),
    points: points,
    sides: optionalNumber(
      value.sides,
      DEFAULT_POLYGON_SIDES,
      MIN_POLYGON_SIDES,
      MAX_POLYGON_POINTS
    ),
    bend: optionalNumber(value.bend, DEFAULT_BEND_RATIO, -MAX_BEND_RATIO, MAX_BEND_RATIO),
    locked: readBoolean(value.locked),
    hidden: readBoolean(value.hidden),
    auxiliary: readBoolean(value.auxiliary),
    group: readString(value.group, MAX_IDENTIFIER_LENGTH),
    layer: readNumber(value.layer, -MAX_LAYER, MAX_LAYER),
    path: path,
    relation: relation
  };
  if (shape.kind === "function") {
    shape.formula = readFormula(value.formula);
    updateFunctionPath(shape);
  }
  if (shape.kind === "svg-image") {
    const image = value.svgImage;
    if (!isRecord(image)) {
      throw new Error("缺少 SVG 图像");
    }
    const source = readString(image.source, MAX_FILE_BYTES);
    if (!source.startsWith("<") || !source.includes(SVG_NAMESPACE)) {
      throw new Error("SVG 图像格式无效");
    }
    shape.svgImage = {
      source: source,
      width: readNumber(image.width, 1, MAX_BOARD_SIZE),
      height: readNumber(image.height, 1, MAX_BOARD_SIZE)
    };
  }
  if (value.gradient !== undefined) {
    shape.gradient = readGradient(value.gradient);
  }
  if (value.lineCap !== undefined) {
    shape.lineCap = readLineCap(value.lineCap);
  }
  if (value.lineJoin !== undefined) {
    shape.lineJoin = readLineJoin(value.lineJoin);
  }
  if (value.shadow !== undefined) {
    shape.shadow = readShadow(value.shadow);
  }
  if (value.startHead !== undefined) {
    shape.startHead = readArrowHead(value.startHead);
  }
  if (value.endHead !== undefined) {
    shape.endHead = readArrowHead(value.endHead);
  }
  if (value.svgAnimation !== undefined) {
    shape.svgAnimation = readSvgAnimation(value.svgAnimation);
  }
  if (value.animationDuration !== undefined) {
    shape.animationDuration = readNumber(
      value.animationDuration,
      MIN_ANIMATION_DURATION,
      MAX_ANIMATION_DURATION
    );
  }
  if (value.pathNodes !== undefined) {
    shape.pathNodes = readPathNodes(value.pathNodes);
  }
  if (value.pathClosed !== undefined) {
    shape.pathClosed = readBoolean(value.pathClosed);
  }
  if (value.textPathId !== undefined) {
    shape.textPathId = readString(value.textPathId, MAX_IDENTIFIER_LENGTH);
  }
  if (value.symbolId !== undefined) {
    shape.symbolId = readString(value.symbolId, MAX_IDENTIFIER_LENGTH);
  }
  return shape;
}

/** 校验并读取双色渐变配置 */
function readGradient(value: unknown): GradientFill {
  if (!isRecord(value) || (value.kind !== "linear" && value.kind !== "radial")) {
    throw new Error("渐变配置无效");
  }
  const startColor = readColor(value.startColor);
  const endColor = readColor(value.endColor);
  if (startColor === "none" || endColor === "none") {
    throw new Error("渐变颜色不能为无填充");
  }
  return {
    kind: value.kind,
    startColor: startColor,
    endColor: endColor,
    angle: readNumber(value.angle, -MAX_ROTATION, MAX_ROTATION)
  };
}

/** 校验线帽样式 */
function readLineCap(value: unknown): LineCapStyle {
  if (value === "round" || value === "butt" || value === "square") {
    return value;
  }
  throw new Error("线帽样式无效");
}

/** 校验拐角样式 */
function readLineJoin(value: unknown): LineJoinStyle {
  if (value === "round" || value === "miter" || value === "bevel") {
    return value;
  }
  throw new Error("拐角样式无效");
}

/** 校验线条端头样式 */
function readArrowHead(value: unknown): ArrowHeadKind {
  if (
    value === "none" ||
    value === "classic" ||
    value === "triangle" ||
    value === "hollow-triangle" ||
    value === "diamond" ||
    value === "circle"
  ) {
    return value;
  }
  throw new Error("端头样式无效");
}

/** 校验阴影参数 */
function readShadow(value: unknown): ShadowStyle {
  if (!isRecord(value)) {
    throw new Error("阴影配置无效");
  }
  const color = readColor(value.color);
  if (color === "none") {
    throw new Error("阴影颜色无效");
  }
  return {
    color: color,
    blur: readNumber(value.blur, 0, MAX_SHADOW_BLUR),
    offsetX: readNumber(value.offsetX, -MAX_SHADOW_OFFSET, MAX_SHADOW_OFFSET),
    offsetY: readNumber(value.offsetY, -MAX_SHADOW_OFFSET, MAX_SHADOW_OFFSET)
  };
}

/** 校验 SVG 动效类型 */
function readSvgAnimation(value: unknown): SvgAnimationKind {
  if (value === "none" || value === "draw" || value === "flow") {
    return value;
  }
  throw new Error("动画类型无效");
}

/** 校验钢笔或路径锚点列表 */
function readPathNodes(value: unknown): PathNode[] {
  if (!Array.isArray(value) || value.length > MAX_PATH_NODES) {
    throw new Error("路径锚点格式无效或数量超限");
  }
  const nodes: PathNode[] = [];
  for (const item of value) {
    if (!isRecord(item)) {
      throw new Error("路径锚点格式无效");
    }
    nodes.push({
      x: readNumber(item.x, -MAX_COORDINATE, MAX_COORDINATE),
      y: readNumber(item.y, -MAX_COORDINATE, MAX_COORDINATE),
      inX: readNumber(item.inX, -MAX_COORDINATE, MAX_COORDINATE),
      inY: readNumber(item.inY, -MAX_COORDINATE, MAX_COORDINATE),
      outX: readNumber(item.outX, -MAX_COORDINATE, MAX_COORDINATE),
      outY: readNumber(item.outY, -MAX_COORDINATE, MAX_COORDINATE),
      smooth: readBoolean(item.smooth)
    });
  }
  return nodes;
}

/** 旧作品未保存线类型时继续按线段读取 */
function readLineType(value: unknown): "segment" | "ray" | "straight" {
  if (value === undefined || value === "segment") {
    return "segment";
  }
  if (value === "ray" || value === "straight") {
    return value;
  }
  throw new Error("线类型无效");
}

/** 校验函数定义和有限多项式系数，不信任文件提供的路径 */
function readFormula(value: unknown): FunctionDefinition {
  if (
    !isRecord(value) ||
    !Array.isArray(value.coefficients) ||
    value.coefficients.length > MAX_FIT_DEGREE + 1
  ) {
    throw new Error("函数定义无效");
  }
  const coefficients: number[] = [];
  for (const coefficient of value.coefficients) {
    if (typeof coefficient !== "number" || !Number.isFinite(coefficient)) {
      throw new Error("拟合系数无效");
    }
    coefficients.push(coefficient);
  }
  const degree = readNumber(value.degree, 0, MAX_FIT_DEGREE);
  if (!Number.isInteger(degree)) {
    throw new Error("拟合阶数必须是整数");
  }
  return {
    expression: readString(value.expression, MAX_EXPRESSION_LENGTH),
    minimum: readDomainMinimum(value.minimum, degree === 0),
    maximum: readDomainMaximum(value.maximum, degree === 0),
    degree: degree,
    coefficients: coefficients
  };
}

/** 旧作品未保存开关时使用关闭状态 */
function optionalBoolean(value: unknown): boolean {
  if (value === undefined) {
    return false;
  }
  return readBoolean(value);
}

/** 旧作品缺少新增数值时使用默认值 */
function optionalNumber(
  value: unknown,
  fallback: number,
  minimum: number,
  maximum: number
): number {
  if (value === undefined) {
    return fallback;
  }
  return readNumber(value, minimum, maximum);
}

/** 旧项目没有文字方向字段时按横排读取，保证已有作品仍可打开 */
function readTextDirection(value: unknown): "horizontal" | "vertical" {
  if (value === undefined || value === "horizontal") {
    return "horizontal";
  }
  if (value === "vertical") {
    return "vertical";
  }
  throw new Error("文字方向无效");
}

/** 读取可选的来源边编号，旧项目没有该字段时继续按普通对象处理 */
function readSourceEdges(relation: Relation, value: unknown): void {
  if (value === undefined) {
    return;
  }
  if (!Array.isArray(value) || value.length !== relation.sources.length) {
    throw new Error("构造来源边格式不正确");
  }
  const kind = relation.kind;
  const usesTwoLines = kind === "intersection" || kind === "bisector";
  const usesOneLine = kind === "midpoint" || kind === "parallel" || kind === "perpendicular";
  const edges: (number | null)[] = [];
  for (const edge of value) {
    if (edge === null) {
      edges.push(null);
      continue;
    }
    if (!usesTwoLines && !(usesOneLine && edges.length === 0)) {
      throw new Error("该构造来源不能使用直边");
    }
    const index = readNumber(edge, 0, MAX_POLYGON_POINTS - 1);
    if (!Number.isInteger(index)) {
      throw new Error("构造来源边编号必须为整数");
    }
    edges.push(index);
  }
  relation.sourceEdges = edges;
}

/** 验证构造依赖的数量、来源类型和顺序，禁止循环或悬空引用 */
function validateRelations(shapes: Shape[]): void {
  const seen = new Map<string, Shape>();
  const allIds = new Set<string>();
  for (const item of shapes) {
    allIds.add(item.id);
  }
  for (const shape of shapes) {
    if (shape.id.length === 0 || seen.has(shape.id)) {
      throw new Error("文件包含空编号或重复的对象编号");
    }
    if (shape.textPathId !== undefined && shape.textPathId !== "") {
      if (!allIds.has(shape.textPathId) || shape.textPathId === shape.id) {
        throw new Error("路径文字引用的目标路径不存在");
      }
    }
    const relation = shape.relation;
    if (isFigureRelation(relation.kind)) {
      validateFigureSources(shape, seen);
      seen.set(shape.id, shape);
      continue;
    }
    let required = 2;
    if (relation.kind === "none") {
      required = 0;
    }
    if (
      relation.kind === "midpoint" ||
      relation.kind === "label" ||
      relation.kind === "point-on-outline" ||
      relation.kind === "path-follow"
    ) {
      required = 1;
    }
    if (relation.kind === "circle-from-points") {
      required = relation.sources.length;
      if (required !== 2 && required !== 3) {
        throw new Error("圆需要两个或三个几何点");
      }
    }
    if (relation.kind === "fit") {
      required = relation.sources.length;
      if (
        shape.kind !== "function" ||
        shape.formula === undefined ||
        required <= shape.formula.degree
      ) {
        throw new Error("拟合函数的来源点数不足");
      }
      const unique = new Set(relation.sources);
      if (unique.size !== required) {
        throw new Error("拟合来源点不能重复");
      }
    }
    if (relation.sources.length !== required) {
      throw new Error("构造来源数量与构造类型不匹配");
    }
    for (const id of relation.sources) {
      if (!seen.has(id)) {
        throw new Error("构造来源缺失、顺序错误或存在循环关系");
      }
      if (relation.kind === "fit") {
        const source = seen.get(id);
        if (source === undefined || source.kind !== "point") {
          throw new Error("拟合来源必须是点");
        }
      }
    }
    if (relation.kind !== "none") {
      const first = seen.get(relation.sources[0]);
      const second = seen.get(relation.sources[1]);
      if (first === undefined) {
        throw new Error("缺少构造来源");
      }
      if (
        relation.kind === "reflect" &&
        (second === undefined ||
          first.id === second.id ||
          (second.kind !== "point" && second.kind !== "line"))
      ) {
        throw new Error("对称需要原图和一条轴线或一个中心点");
      }
      if (relation.kind === "label" && (!canHaveNameLabel(first) || shape.kind !== "text")) {
        throw new Error("名称标注需要关联一个点或一条线");
      }
      if (relation.kind === "point-on-outline") {
        validateAttachedPoint(shape, first);
      }
      if (
        (relation.kind === "circle-from-points" ||
          relation.kind === "midpoint-from-points" ||
          relation.kind === "perpendicular-bisector") &&
        (first.kind !== "point" || second === undefined || second.kind !== "point")
      ) {
        throw new Error("该构造需要两个几何点");
      }
      if (
        (relation.kind === "circle-from-points" ||
          relation.kind === "midpoint-from-points" ||
          relation.kind === "perpendicular-bisector") &&
        new Set(relation.sources).size !== relation.sources.length
      ) {
        throw new Error("两个来源点不能相同");
      }
      if (relation.kind === "circle-from-points" && shape.kind !== "ellipse") {
        throw new Error("点构造圆必须保存为椭圆对象");
      }
      if (relation.kind === "midpoint-from-points" && shape.kind !== "point") {
        throw new Error("两点中点必须保存为几何点");
      }
      if (relation.kind === "perpendicular-bisector" && shape.kind !== "line") {
        throw new Error("垂直平分线必须保存为直线");
      }
      if (relation.kind === "circle-from-points" && relation.sources.length === 3) {
        const third = seen.get(relation.sources[2]);
        if (third === undefined || third.kind !== "point") {
          throw new Error("三点圆的来源必须是三个几何点");
        }
      }
      if (relation.kind === "path-follow") {
        const position = relation.outlinePosition;
        if (position === undefined || position < 0 || position > 1 || !canAttachPoint(first)) {
          throw new Error("沿路径排布的来源或位置无效");
        }
      }
      const firstIsLine = isConstructionLineSource(relation, first, 0);
      const secondIsLine = isConstructionLineSource(relation, second, 1);
      if (
        relation.kind === "bisector" &&
        (!firstIsLine || !secondIsLine || shape.kind !== "line")
      ) {
        throw new Error("角平分线需要两条相交直线");
      }
      if (
        relation.kind === "segment" &&
        (first.kind !== "point" ||
          second === undefined ||
          second.kind !== "point" ||
          (shape.kind !== "line" && shape.kind !== "arrow"))
      ) {
        throw new Error("两点构造的来源必须是点");
      }
      if (relation.kind === "midpoint" && (!firstIsLine || shape.kind !== "point")) {
        throw new Error("中点必须依附在线段上");
      }
      if (
        relation.kind === "intersection" &&
        (!firstIsLine || !secondIsLine || shape.kind !== "point")
      ) {
        throw new Error("交点的来源必须是两条直线");
      }
      if (
        (relation.kind === "parallel" || relation.kind === "perpendicular") &&
        (!firstIsLine || second === undefined || second.kind !== "point" || shape.kind !== "line")
      ) {
        throw new Error("平行线或垂线需要一条线和一个点");
      }
      if (
        relation.kind === "connector" &&
        (shape.kind !== "connector" || !isNode(first) || second === undefined || !isNode(second))
      ) {
        throw new Error("连接线的来源必须是两个图形节点");
      }
      if (shape.rotation !== 0 && relation.kind !== "path-follow" && relation.kind !== "reflect") {
        throw new Error("构造对象不能单独旋转");
      }
    }
    seen.set(shape.id, shape);
  }
}

/** 验证点控制的图形类型、来源数量和保存顺序 */
function validateFigureSources(shape: Shape, seen: Map<string, Shape>): void {
  const relation = shape.relation;
  let expected = 2;
  if (relation.kind === "polygon-from-points") {
    expected = shape.sides;
  }
  const isPolygon =
    relation.kind === "polygon-from-points" || relation.kind === "regular-polygon-from-points";
  if (isPolygon && shape.kind !== "polygon") {
    throw new Error("多边形构造必须保存为多边形对象");
  }
  const validBox =
    relation.kind === "box-from-points" &&
    (shape.kind === "rect" || shape.kind === "ellipse" || shape.kind === "diamond");
  const validSquare = relation.kind === "square-from-points" && shape.kind === "rect";
  if (!isPolygon && !validBox && !validSquare) {
    throw new Error("对角点构造需要矩形或椭圆");
  }
  const unique = new Set(relation.sources);
  let validSides = true;
  if (relation.kind === "polygon-from-points") {
    validSides =
      shape.sides >= MIN_POLYGON_SIDES &&
      shape.sides <= MAX_POLYGON_POINTS &&
      shape.sides === relation.sources.length;
  }
  if (relation.kind === "regular-polygon-from-points") {
    validSides = shape.sides >= MIN_POLYGON_SIDES && shape.sides <= MAX_REGULAR_SIDES;
  }
  if (
    relation.sources.length !== expected ||
    unique.size !== expected ||
    shape.rotation !== 0 ||
    !validSides
  ) {
    throw new Error("控制点数量、顺序或图形角度不正确");
  }
  for (const id of relation.sources) {
    const point = seen.get(id);
    if (point === undefined || point.kind !== "point") {
      throw new Error("控制点必须先于所控制的图形保存");
    }
  }
}

/** 验证依附对象和位置参数，封闭边框与有限线段的位置不能越过端点 */
function validateAttachedPoint(point: Shape, source: Shape): void {
  const parameter = point.relation.outlinePosition;
  if (point.kind !== "point" || parameter === undefined || !canAttachPoint(source)) {
    throw new Error("点的依附对象无效");
  }
  if (source.kind === "function" || (source.kind === "line" && source.lineType === "straight")) {
    return;
  }
  const isRay = source.kind === "line" && source.lineType === "ray";
  if (parameter < 0 || (parameter > 1 && !isRay)) {
    throw new Error("点在轮廓上的位置无效");
  }
}

/** 验证边编号确实指向该图形的直边，点来源和普通直线不需要边编号 */
function isConstructionLineSource(
  relation: Relation,
  shape: Shape | undefined,
  index: number
): boolean {
  if (shape === undefined) {
    return false;
  }
  if (relation.sourceEdges === undefined) {
    return shape.kind === "line";
  }
  const edge = relation.sourceEdges[index];
  if (edge === undefined || edge === null) {
    return shape.kind === "line";
  }
  const edges = straightOutlineEdges(shape);
  if (edges[edge] === undefined) {
    throw new Error("构造来源不是有效直边");
  }
  return true;
}

/** 返回对象是否能作为流程图连接节点 */
export function isNode(shape: Shape): boolean {
  return shape.kind === "rect" || shape.kind === "ellipse" || shape.kind === "diamond";
}

/** 读取项目文件或本工具导出的 SVG 元数据，返回验证后的作品 */
export function parseDocument(text: string): BoardDocument {
  if (new TextEncoder().encode(text).length > MAX_FILE_BYTES) {
    throw new Error("文件超过 8 MB，请打开更小的作品");
  }
  const value: unknown = JSON.parse(text);
  if (
    !isRecord(value) ||
    value.format !== "svg-board" ||
    value.version !== 1 ||
    !Array.isArray(value.shapes)
  ) {
    throw new Error("不是受支持的 SVG-Board 项目文件");
  }
  if (value.shapes.length > MAX_SHAPES) {
    throw new Error("对象数量超过上限");
  }
  const shapes: Shape[] = [];
  for (const shape of value.shapes) {
    shapes.push(readShape(shape));
  }
  validateRelations(shapes);
  const document: BoardDocument = {
    format: "svg-board",
    version: 1,
    name: readString(value.name, MAX_NAME_LENGTH),
    width: readNumber(value.width, MIN_BOARD_SIZE, MAX_BOARD_SIZE),
    height: readNumber(value.height, MIN_BOARD_SIZE, MAX_BOARD_SIZE),
    shapes: shapes,
    description: createDocument().description,
    background: DEFAULT_BACKGROUND
  };
  if (value.background !== undefined) {
    const background = readColor(value.background);
    if (background === "none") {
      throw new Error("请选择画布颜色");
    }
    document.background = background;
  }
  if (value.description !== undefined) {
    document.description = readString(value.description, MAX_DESCRIPTION_LENGTH);
  }
  if (value.settings !== undefined) {
    document.settings = readBoardSettings(value.settings);
  }
  if (isRecord(value.contentBounds)) {
    document.contentBounds = {
      x: readNumber(value.contentBounds.x, -MAX_COORDINATE, MAX_COORDINATE),
      y: readNumber(value.contentBounds.y, -MAX_COORDINATE, MAX_COORDINATE),
      width: readNumber(value.contentBounds.width, 1, MAX_COORDINATE * 2),
      height: readNumber(value.contentBounds.height, 1, MAX_COORDINATE * 2)
    };
  }
  if (value.symbols !== undefined) {
    document.symbols = readSymbols(value.symbols);
  }
  if (value.pages !== undefined) {
    document.pages = readPages(value.pages);
  }
  if (value.activePageId !== undefined) {
    document.activePageId = readString(value.activePageId, MAX_IDENTIFIER_LENGTH);
  }
  convertPointLabels(document);
  return document;
}

/** 校验保存的开关、绘图默认值和视角，缺失字段沿用新建画板的默认值 */
function readBoardSettings(value: unknown): BoardSettings {
  if (!isRecord(value)) {
    throw new Error("画板设置格式不正确");
  }
  const settings = createBoardSettings();
  const switches: ("snap" | "showGrid" | "showAxes" | "readOnly" | "inspectorOpen")[] = [
    "snap",
    "showGrid",
    "showAxes",
    "readOnly",
    "inspectorOpen"
  ];
  for (const name of switches) {
    if (value[name] !== undefined) {
      settings[name] = readBoolean(value[name]);
    }
  }
  if (value.stroke !== undefined) {
    settings.stroke = readColor(value.stroke);
    if (settings.stroke === "none") {
      throw new Error("绘图描边颜色格式不正确");
    }
  }
  if (value.fill !== undefined) {
    settings.fill = readColor(value.fill);
  }
  if (value.polygonSides !== undefined) {
    settings.polygonSides = readNumber(value.polygonSides, MIN_POLYGON_SIDES, MAX_REGULAR_SIDES);
    if (!Number.isInteger(settings.polygonSides)) {
      throw new Error("多边形边数必须是整数");
    }
  }
  if (value.viewport !== undefined) {
    if (!isRecord(value.viewport)) {
      throw new Error("视角格式不正确");
    }
    settings.viewport = {
      x: readNumber(value.viewport.x, -MAX_VIEW_OFFSET, MAX_VIEW_OFFSET),
      y: readNumber(value.viewport.y, -MAX_VIEW_OFFSET, MAX_VIEW_OFFSET),
      zoom: readNumber(value.viewport.zoom, MIN_ZOOM, MAX_ZOOM)
    };
  }
  return settings;
}

/** 校验并读取自定义组件列表 */
function readSymbols(value: unknown): BoardSymbol[] {
  if (!Array.isArray(value) || value.length > MAX_SYMBOLS) {
    throw new Error("组件库格式无效或数量超限");
  }
  const symbols: BoardSymbol[] = [];
  for (const item of value) {
    if (!isRecord(item) || !Array.isArray(item.shapes) || item.shapes.length > MAX_SHAPES) {
      throw new Error("组件定义无效");
    }
    const shapes: Shape[] = [];
    for (const member of item.shapes) {
      shapes.push(readShape(member));
    }
    symbols.push({
      id: readString(item.id, MAX_IDENTIFIER_LENGTH),
      name: readString(item.name, MAX_NAME_LENGTH),
      width: readNumber(item.width, 1, MAX_BOARD_SIZE),
      height: readNumber(item.height, 1, MAX_BOARD_SIZE),
      shapes: shapes
    });
  }
  return symbols;
}

/** 校验并读取多页画板数据 */
function readPages(value: unknown): BoardPage[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_PAGES) {
    throw new Error("画板页数无效或超过上限");
  }
  const pages: BoardPage[] = [];
  for (const item of value) {
    if (!isRecord(item) || !Array.isArray(item.shapes) || item.shapes.length > MAX_SHAPES) {
      throw new Error("画板页面结构无效");
    }
    const background = readColor(item.background);
    if (background === "none") {
      throw new Error("画板页面背景色无效");
    }
    const shapes: Shape[] = [];
    for (const shapeItem of item.shapes) {
      shapes.push(readShape(shapeItem));
    }
    validateRelations(shapes);
    const page: BoardPage = {
      id: readString(item.id, MAX_IDENTIFIER_LENGTH),
      name: readString(item.name, MAX_NAME_LENGTH),
      width: readNumber(item.width, MIN_BOARD_SIZE, MAX_BOARD_SIZE),
      height: readNumber(item.height, MIN_BOARD_SIZE, MAX_BOARD_SIZE),
      background: background,
      shapes: shapes
    };
    pages.push(page);
  }
  return pages;
}
