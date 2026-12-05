import {
  Circle,
  Ellipse,
  FabricImage,
  Gradient,
  Line,
  Path,
  Polygon,
  Rect,
  Shadow,
  Textbox
} from "fabric";
import type { FabricObject } from "fabric";
import { getBounds } from "../core/model";
import type {
  ArrowHeadKind,
  Bounds,
  GradientFill,
  LineCapStyle,
  LineJoinStyle,
  Shape
} from "../core/types";
import { extendedLinePoints } from "../geometry/extended-lines";
import { functionLabelAnchor, getFunctionLabel, updateFunctionPath } from "../math/plots";
import { hasOpenDomain } from "../math/domain";
import { svgImageUrl } from "../storage/svg-image";
import { curvePath, regularPoints } from "../objects/shapes";
import { shapeToCenteredSvgPath } from "../geometry/path-layout";

// 控制点大小，单位为屏幕像素
export const HANDLE_SIZE = 10;
// 选区与文字外侧的交互留白
export const OBJECT_PADDING = 4;
// 选区边框和控制点描边颜色
export const SELECTION_COLOR = "#2563eb";
// 箭头两翼的最小长度
const ARROW_HEAD_SIZE = 20;
// 箭头两翼长度相对线宽的倍率
const ARROW_HEAD_STROKE_RATIO = 5;
// 箭头两翼与线身的夹角，单位为弧度
const ARROW_HEAD_ANGLE = Math.PI / 6;
// 图形标签文本框的最小宽度
const LABEL_MIN_WIDTH = 100;
// 图形标签左右预留的总宽度
const LABEL_HORIZONTAL_PADDING = 16;
// 线条标签向上偏移的距离
const LINE_LABEL_OFFSET = 16;
// 函数说明的最大宽度，单位为画布坐标，较长的式子自动换行
const FUNCTION_LABEL_WIDTH = 520;
// 函数说明与曲线锚点之间的水平距离，单位为画布坐标
const FUNCTION_LABEL_GAP = 12;
// 估计文字宽度时，一个字符相对字号的平均宽度
const LABEL_CHARACTER_RATIO = 0.65;

/** 根据作品创建库中的几何对象，控制点与变换交给 Fabric */
export function createFabricShape(shape: Shape, clip?: Bounds, allShapes?: Shape[]): FabricObject {
  if (clip !== undefined && hasOpenDomain(shape.formula)) {
    shape = structuredClone(shape);
    updateFunctionPath(shape, clip);
  }
  const bounds = getBounds(shape);
  const width = Math.max(1, bounds.width);
  const height = Math.max(1, bounds.height);
  const radius = Math.min(shape.cornerRadius, width / 2, height / 2);
  let object: FabricObject = new Rect({ width: width, height: height, rx: radius, ry: radius });
  if (shape.kind === "ellipse") {
    object = new Ellipse({ rx: width / 2, ry: height / 2 });
  } else if (shape.kind === "diamond") {
    object = new Polygon([
      { x: width / 2, y: 0 },
      { x: width, y: height / 2 },
      { x: width / 2, y: height },
      { x: 0, y: height / 2 }
    ]);
  } else if (shape.kind === "point") {
    object = new Circle({ radius: shape.pointRadius });
  } else if (shape.kind === "line") {
    if (usesArrowPath(shape)) {
      object = createArrow(shape);
    } else {
      const points = extendedLinePoints(shape, clip);
      object = new Line([points[0].x, points[0].y, points[1].x, points[1].y]);
    }
  } else if (shape.kind === "arrow" || shape.kind === "connector") {
    object = createArrow(shape);
  } else if (shape.kind === "svg-image" && shape.svgImage !== undefined) {
    const source = shape.svgImage;
    const image = new Image(source.width, source.height);
    const picture = new FabricImage(image, {
      scaleX: width / source.width,
      scaleY: height / source.height
    });
    /** 图片解码完成后刷新画布，不需要重建对象或提交编辑 */
    function showImage(): void {
      if (picture.canvas !== undefined) {
        picture.canvas.requestRenderAll();
      }
    }
    image.addEventListener("load", showImage, { once: true });
    image.src = svgImageUrl(source);
    object = picture;
  } else if (shape.kind === "pencil" || shape.kind === "path") {
    object = new Path(shape.path, { fill: "" });
    if (object.width > 0) {
      object.scaleX = width / object.width;
    }
    if (object.height > 0) {
      object.scaleY = height / object.height;
    }
  } else if (shape.kind === "polygon") {
    let points = shape.points;
    if (points.length < 3) {
      points = regularPoints(width, height, shape.sides);
    }
    object = new Polygon(points);
    if (object.width > 0 && object.height > 0) {
      object.set({ scaleX: width / object.width, scaleY: height / object.height });
    }
  } else if (shape.kind === "curve" || shape.kind === "function") {
    let path = shape.path;
    if (path === "" && shape.kind === "curve") {
      path = curvePath(shape);
    }
    object = new Path(path, { fill: "" });
    if (shape.kind !== "function" && shape.path !== "" && object.width > 0 && object.height > 0) {
      object.set({ scaleX: width / object.width, scaleY: height / object.height });
    }
  } else if (shape.kind === "text") {
    let displayText = shape.text;
    if (shape.textDirection === "vertical") {
      const characters = Array.from(shape.text);
      displayText = characters.join("\n");
    }
    let carrierPath: Path | undefined;
    if (
      shape.textPathId !== undefined &&
      allShapes !== undefined &&
      typeof document !== "undefined"
    ) {
      for (const candidate of allShapes) {
        if (candidate.id === shape.textPathId) {
          const pathData = shapeToCenteredSvgPath(candidate);
          if (pathData !== "") {
            carrierPath = new Path(pathData, { fill: "", stroke: "" });
          }
          break;
        }
      }
    }
    if (carrierPath !== undefined) {
      object = new Textbox(displayText, {
        width: width,
        fontSize: shape.fontSize,
        fontFamily: shape.fontFamily,
        fontWeight: getFontWeight(shape),
        fontStyle: getFontStyle(shape),
        underline: shape.underline,
        textAlign: getTextAlign(shape.textAlign),
        fill: shape.stroke,
        splitByGrapheme: true,
        padding: OBJECT_PADDING,
        path: carrierPath,
        pathAlign: "center"
      });
    } else {
      object = new Textbox(displayText, {
        width: width,
        fontSize: shape.fontSize,
        fontFamily: shape.fontFamily,
        fontWeight: getFontWeight(shape),
        fontStyle: getFontStyle(shape),
        underline: shape.underline,
        textAlign: getTextAlign(shape.textAlign),
        fill: shape.stroke,
        splitByGrapheme: true,
        padding: OBJECT_PADDING
      });
    }
    object.set({ minWidth: 12 });
    // 使用字体的自然高度，不把一行标题强行拉伸成预设文本框高度
  }
  let fill: string | Gradient<"linear"> | Gradient<"radial"> = shape.fill;
  const fillable =
    !isStrokeOnlyKind(shape) && (shape.kind !== "curve" || shape.pathClosed === true);
  if (fill === "none" || !fillable) {
    fill = "";
  } else if (shape.gradient !== undefined) {
    fill = createFabricGradient(shape.gradient, width, height);
  }
  let stroke = shape.stroke;
  let strokeWidth = shape.strokeWidth;
  if (stroke === "none") {
    stroke = "";
    strokeWidth = 0;
  }
  if (shape.kind === "svg-image") {
    fill = "";
    stroke = "";
    strokeWidth = 0;
  }
  if (shape.kind === "text") {
    fill = shape.stroke;
    stroke = "";
    strokeWidth = 0;
  }
  let dash: number[] | null = null;
  if (shape.dash) {
    dash = [8, 6];
  }
  let shadow: Shadow | null = null;
  if (
    shape.shadow !== undefined &&
    (shape.shadow.blur > 0 || shape.shadow.offsetX !== 0 || shape.shadow.offsetY !== 0)
  ) {
    shadow = new Shadow({
      color: shape.shadow.color,
      blur: shape.shadow.blur,
      offsetX: shape.shadow.offsetX,
      offsetY: shape.shadow.offsetY
    });
  }
  let lineCap: LineCapStyle = "round";
  if (shape.lineCap !== undefined) {
    lineCap = shape.lineCap;
  }
  let lineJoin: LineJoinStyle = "round";
  if (shape.kind === "arrow" || shape.kind === "connector") {
    lineJoin = "miter";
  }
  if (shape.lineJoin !== undefined) {
    lineJoin = shape.lineJoin;
  }
  object.set({
    left: bounds.x + bounds.width / 2,
    top: bounds.y + bounds.height / 2,
    originX: "center",
    originY: "center",
    angle: shape.rotation,
    stroke: stroke,
    fill: fill,
    strokeWidth: strokeWidth,
    strokeDashArray: dash,
    opacity: shape.opacity,
    shadow: shadow,
    strokeUniform: true,
    cornerStyle: "circle",
    cornerSize: HANDLE_SIZE,
    cornerColor: "#ffffff",
    cornerStrokeColor: SELECTION_COLOR,
    borderColor: SELECTION_COLOR,
    transparentCorners: false,
    padding: OBJECT_PADDING,
    objectCaching: false,
    lockScalingFlip: true
  });
  object.set({ strokeLineCap: lineCap, strokeLineJoin: lineJoin });
  if (object instanceof Path && usesArrowPath(shape)) {
    // 路径外框包含箭头两翼，不能把外框中心误当成线段中心
    const angle = (shape.rotation * Math.PI) / 180;
    object.left =
      object.left + object.pathOffset.x * Math.cos(angle) - object.pathOffset.y * Math.sin(angle);
    object.top =
      object.top + object.pathOffset.x * Math.sin(angle) + object.pathOffset.y * Math.cos(angle);
  }
  if (shape.kind === "text") {
    if (shape.textPathId !== undefined && allShapes !== undefined) {
      for (const candidate of allShapes) {
        if (candidate.id === shape.textPathId) {
          const carrierBounds = getBounds(candidate);
          object.left = carrierBounds.x + carrierBounds.width / 2;
          object.top = carrierBounds.y + carrierBounds.height / 2;
          break;
        }
      }
    } else {
      object.top = bounds.y + object.getScaledHeight() / 2;
    }
  }
  if (shape.kind === "line" && shape.lineType !== "segment" && !usesArrowPath(shape)) {
    const points = extendedLinePoints(shape, clip);
    object.set({
      left: (points[0].x + points[1].x) / 2,
      top: (points[0].y + points[1].y) / 2,
      angle: 0
    });
  }
  if (object instanceof Path && shape.kind === "function") {
    object.set({ left: object.pathOffset.x, top: object.pathOffset.y });
  }
  // 细线只响应实际笔画，避免点在线条外接矩形的空白处也被选中
  object.perPixelTargetFind = isStrokeShape(shape);
  // 字体初始化可能缓存旧边界，位置设置完成后再计算命中与导出范围
  object.setCoords();
  return object;
}

/** 判断对象是否配置了起止端头且需要按路径箭头方式绘制 */
export function usesArrowPath(shape: Shape): boolean {
  if (shape.kind === "arrow" || shape.kind === "connector") {
    return true;
  }
  if (shape.kind === "line" && shape.lineType === "segment") {
    const hasStart = shape.startHead !== undefined && shape.startHead !== "none";
    const hasEnd = shape.endHead !== undefined && shape.endHead !== "none";
    return hasStart || hasEnd;
  }
  return false;
}

/** 判断图形类型是否固定只绘制描边而不使用面填充 */
function isStrokeOnlyKind(shape: Shape): boolean {
  return (
    shape.kind === "line" ||
    shape.kind === "arrow" ||
    shape.kind === "connector" ||
    shape.kind === "pencil" ||
    shape.kind === "function"
  );
}

/** 根据渐变类型与角度生成 Fabric 渐变填充对象 */
function createFabricGradient(
  gradient: GradientFill,
  width: number,
  height: number
): Gradient<"linear"> | Gradient<"radial"> {
  if (gradient.kind === "radial") {
    const radius = Math.max(width, height) / 2;
    return new Gradient({
      type: "radial",
      gradientUnits: "pixels",
      coords: {
        x1: width / 2,
        y1: height / 2,
        r1: 0,
        x2: width / 2,
        y2: height / 2,
        r2: Math.max(1, radius)
      },
      colorStops: [
        { offset: 0, color: gradient.startColor },
        { offset: 1, color: gradient.endColor }
      ]
    });
  }
  const radians = (gradient.angle * Math.PI) / 180;
  const halfW = width / 2;
  const halfH = height / 2;
  const dx = Math.cos(radians) * halfW;
  const dy = Math.sin(radians) * halfH;
  return new Gradient({
    type: "linear",
    gradientUnits: "pixels",
    coords: {
      x1: halfW - dx,
      y1: halfH - dy,
      x2: halfW + dx,
      y2: halfH + dy
    },
    colorStops: [
      { offset: 0, color: gradient.startColor },
      { offset: 1, color: gradient.endColor }
    ]
  });
}

/** 判断对象是否只有笔画，用于设置精确命中 */
function isStrokeShape(shape: Shape): boolean {
  if (shape.kind === "text") {
    return false;
  }
  return (
    shape.kind === "line" ||
    shape.kind === "arrow" ||
    shape.kind === "connector" ||
    shape.kind === "pencil" ||
    (shape.kind === "curve" && shape.pathClosed !== true) ||
    shape.kind === "function" ||
    shape.fill === "none"
  );
}

/** 在原对象上更新关联几何，不从画布移除对象，以保留选区与图层顺序 */
export function updateFabricGeometry(
  object: FabricObject,
  shape: Shape,
  clip?: Bounds,
  allShapes?: Shape[]
): void {
  const replacement = createFabricShape(shape, clip, allShapes);
  if (object instanceof Path && replacement instanceof Path) {
    object.set({ path: replacement.path, pathOffset: replacement.pathOffset });
  }
  if (object instanceof Line && replacement instanceof Line) {
    object.set({ x1: replacement.x1, y1: replacement.y1, x2: replacement.x2, y2: replacement.y2 });
  }
  if (object instanceof Polygon && replacement instanceof Polygon) {
    object.set({ points: replacement.points, pathOffset: replacement.pathOffset });
  }
  if (object instanceof Ellipse && replacement instanceof Ellipse) {
    object.set({ rx: replacement.rx, ry: replacement.ry });
  }
  object.set({
    width: replacement.width,
    height: replacement.height,
    scaleX: replacement.scaleX,
    scaleY: replacement.scaleY,
    angle: shape.rotation
  });
  object.setXY(replacement.getCenterPoint(), "center", "center");
  object.setCoords();
  replacement.dispose();
}

/** 按给定端头类型生成 SVG 路径片段，同时返回主干应缩短的距离 */
function headPathSegment(
  tipX: number,
  tipY: number,
  angle: number,
  head: ArrowHeadKind,
  headSize: number
): { commands: string; shorten: number } {
  if (head === "none") {
    return { commands: "", shorten: 0 };
  }
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  if (head === "classic") {
    const firstX = tipX - headSize * Math.cos(angle - ARROW_HEAD_ANGLE);
    const firstY = tipY - headSize * Math.sin(angle - ARROW_HEAD_ANGLE);
    const secondX = tipX - headSize * Math.cos(angle + ARROW_HEAD_ANGLE);
    const secondY = tipY - headSize * Math.sin(angle + ARROW_HEAD_ANGLE);
    return {
      commands:
        " M " + firstX + " " + firstY + " L " + tipX + " " + tipY + " L " + secondX + " " + secondY,
      shorten: 0
    };
  }
  if (head === "triangle" || head === "hollow-triangle") {
    const firstX = tipX - headSize * Math.cos(angle - ARROW_HEAD_ANGLE);
    const firstY = tipY - headSize * Math.sin(angle - ARROW_HEAD_ANGLE);
    const secondX = tipX - headSize * Math.cos(angle + ARROW_HEAD_ANGLE);
    const secondY = tipY - headSize * Math.sin(angle + ARROW_HEAD_ANGLE);
    const baseDist = headSize * Math.cos(ARROW_HEAD_ANGLE);
    let commands =
      " M " +
      firstX +
      " " +
      firstY +
      " L " +
      tipX +
      " " +
      tipY +
      " L " +
      secondX +
      " " +
      secondY +
      " Z";
    if (head === "triangle") {
      // 实心效果通过内嵌折线补足，避免连接线折角区域误填充
      const innerX = tipX - cos * (baseDist * 0.55);
      const innerY = tipY - sin * (baseDist * 0.55);
      const mid1X = (firstX + tipX) / 2;
      const mid1Y = (firstY + tipY) / 2;
      const mid2X = (secondX + tipX) / 2;
      const mid2Y = (secondY + tipY) / 2;
      commands =
        commands +
        " M " +
        mid1X +
        " " +
        mid1Y +
        " L " +
        innerX +
        " " +
        innerY +
        " L " +
        mid2X +
        " " +
        mid2Y +
        " M " +
        (firstX + secondX) / 2 +
        " " +
        (firstY + secondY) / 2 +
        " L " +
        tipX +
        " " +
        tipY;
    }
    return { commands: commands, shorten: baseDist };
  }
  if (head === "diamond") {
    const span = headSize * 0.95;
    const halfSpan = span / 2;
    const wing = span * 0.42;
    const midX = tipX - cos * halfSpan;
    const midY = tipY - sin * halfSpan;
    const backX = tipX - cos * span;
    const backY = tipY - sin * span;
    const perpX = -sin * wing;
    const perpY = cos * wing;
    const commands =
      " M " +
      tipX +
      " " +
      tipY +
      " L " +
      (midX + perpX) +
      " " +
      (midY + perpY) +
      " L " +
      backX +
      " " +
      backY +
      " L " +
      (midX - perpX) +
      " " +
      (midY - perpY) +
      " Z";
    return { commands: commands, shorten: span };
  }
  const radius = headSize * 0.3;
  const centerX = tipX - cos * radius;
  const centerY = tipY - sin * radius;
  const leftX = centerX - radius;
  const rightX = centerX + radius;
  const commands =
    " M " +
    leftX +
    " " +
    centerY +
    " A " +
    radius +
    " " +
    radius +
    " 0 1 0 " +
    rightX +
    " " +
    centerY +
    " A " +
    radius +
    " " +
    radius +
    " 0 1 0 " +
    leftX +
    " " +
    centerY +
    " Z";
  return { commands: commands, shorten: radius * 2 };
}

/** 生成箭头或直角连接线的路径，支持多端头样式且始终作为一个对象编辑 */
function createArrow(shape: Shape): Path {
  const startX = -shape.width / 2;
  const startY = -shape.height / 2;
  const endX = shape.width / 2;
  const endY = shape.height / 2;
  let startHead: ArrowHeadKind = "none";
  if (shape.startHead !== undefined) {
    startHead = shape.startHead;
  }
  let endHead: ArrowHeadKind = "none";
  if (shape.kind === "arrow" || shape.kind === "connector") {
    endHead = "classic";
  }
  if (shape.endHead !== undefined) {
    endHead = shape.endHead;
  }
  const lineLength = Math.hypot(shape.width, shape.height);
  let startAngle = Math.atan2(-shape.height, -shape.width);
  let endAngle = Math.atan2(shape.height, shape.width);
  if (shape.kind === "connector") {
    startAngle = Math.PI;
    if (shape.width < 0) {
      startAngle = 0;
    }
    endAngle = 0;
    if (shape.width < 0) {
      endAngle = Math.PI;
    }
    if (Math.abs(shape.width) < 1) {
      startAngle = -Math.PI / 2;
      endAngle = Math.PI / 2;
      if (shape.height < 0) {
        startAngle = Math.PI / 2;
        endAngle = -Math.PI / 2;
      }
    }
  }
  const headSize = Math.max(ARROW_HEAD_SIZE, shape.strokeWidth * ARROW_HEAD_STROKE_RATIO);
  const startInfo = headPathSegment(startX, startY, startAngle, startHead, headSize);
  const endInfo = headPathSegment(endX, endY, endAngle, endHead, headSize);
  let stemStartX = startX;
  let stemStartY = startY;
  let stemEndX = endX;
  let stemEndY = endY;
  if (lineLength > startInfo.shorten + endInfo.shorten + 2) {
    stemStartX = startX - Math.cos(startAngle) * startInfo.shorten;
    stemStartY = startY - Math.sin(startAngle) * startInfo.shorten;
    stemEndX = endX - Math.cos(endAngle) * endInfo.shorten;
    stemEndY = endY - Math.sin(endAngle) * endInfo.shorten;
  }
  let path = "M " + stemStartX + " " + stemStartY + " L " + stemEndX + " " + stemEndY;
  if (shape.kind === "connector") {
    const bendX = startX + shape.width * shape.bend;
    path =
      "M " + stemStartX + " " + stemStartY + " H " + bendX + " V " + stemEndY + " H " + stemEndX;
  }
  path = path + startInfo.commands + endInfo.commands;
  return new Path(path, { fill: "" });
}

/** 将项目的文本锚点转换为库支持的对齐名称 */
function getTextAlign(anchor: string): "left" | "center" | "right" {
  if (anchor === "start") {
    return "left";
  }
  if (anchor === "end") {
    return "right";
  }
  return "center";
}

/** 按图形位置创建标签，函数解析式直接取自计算结果 */
export function createFabricLabel(shape: Shape): Textbox | null {
  let text = shape.text;
  if (shape.kind === "function") {
    text = getFunctionLabel(shape);
  }
  if (text === "" || shape.kind === "text") {
    return null;
  }
  const bounds = getBounds(shape);
  let left = bounds.x + bounds.width / 2;
  let top = bounds.y + bounds.height / 2;
  let width = Math.max(LABEL_MIN_WIDTH, bounds.width - LABEL_HORIZONTAL_PADDING);
  if (shape.kind === "point") {
    left = shape.x + 20;
    top = shape.y - 18;
    width = 80;
  }
  if (shape.kind === "line" || shape.kind === "arrow" || shape.kind === "connector") {
    top = top - LINE_LABEL_OFFSET;
  }
  if (shape.kind === "function") {
    const anchor = functionLabelAnchor(shape);
    width = Math.min(
      FUNCTION_LABEL_WIDTH,
      Math.max(LABEL_MIN_WIDTH, text.length * shape.fontSize * LABEL_CHARACTER_RATIO)
    );
    left = anchor.x + FUNCTION_LABEL_GAP + width / 2;
    top = anchor.y - LINE_LABEL_OFFSET - shape.fontSize / 2;
  }
  return new Textbox(text, {
    left: left,
    top: top,
    width: width,
    originX: "center",
    originY: "center",
    fontFamily: shape.fontFamily,
    fontWeight: getFontWeight(shape),
    fontStyle: getFontStyle(shape),
    underline: shape.underline,
    fontSize: shape.fontSize,
    textAlign: getTextAlign(shape.textAlign),
    fill: shape.stroke,
    angle: shape.rotation,
    opacity: shape.opacity,
    selectable: false,
    evented: false,
    splitByGrapheme: true
  });
}

/** 将加粗开关转换为字体字重 */
function getFontWeight(shape: Shape): number {
  if (shape.bold) {
    return 700;
  }
  return 400;
}

/** 返回文本的斜体设置 */
function getFontStyle(shape: Shape): "italic" | "normal" {
  if (shape.italic) {
    return "italic";
  }
  return "normal";
}
