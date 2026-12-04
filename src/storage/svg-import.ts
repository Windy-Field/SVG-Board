import {
  Circle,
  Color,
  Ellipse,
  FabricText,
  Gradient,
  Group,
  Line,
  Path,
  Polygon,
  Polyline,
  Rect,
  loadSVGFromString
} from "fabric";
import type { FabricObject } from "fabric";
import {
  createDocument,
  createShape,
  MAX_BOARD_SIZE,
  MAX_COORDINATE,
  MAX_NAME_LENGTH,
  MAX_PATH_LENGTH,
  MAX_POLYGON_POINTS,
  MAX_SHAPES,
  MAX_STROKE_WIDTH,
  MAX_TEXT_LENGTH
} from "../core/model";
import type { BoardDocument, GradientFill, Shape, SvgImage } from "../core/types";
import { isFont } from "../ui/fonts";
import { SVG_NAMESPACE, svgImageUrl } from "./svg-image";

// 这些图元和定义标签的几何与样式可以用项目原有的对象属性表达
const EDITABLE_TAGS = new Set([
  "rect",
  "circle",
  "ellipse",
  "line",
  "polygon",
  "polyline",
  "path",
  "text",
  "tspan",
  "g",
  "defs",
  "linearGradient",
  "radialGradient",
  "stop",
  "title",
  "desc"
]);

// 支持无损映射的 SVG 属性集合，未收录的属性会触发整图保留模式
const EDITABLE_ATTRIBUTES = new Set([
  "id",
  "xmlns",
  "xmlns:xlink",
  "version",
  "width",
  "height",
  "viewBox",
  "x",
  "y",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x1",
  "x2",
  "y1",
  "y2",
  "points",
  "d",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "opacity",
  "transform",
  "font-size",
  "font-family",
  "font-weight",
  "font-style",
  "text-anchor",
  "offset",
  "stop-color",
  "stop-opacity",
  "gradientUnits"
]);

/** 解析 defs 中的双色线性或径向渐变定义，供图形 fill="url(#id)" 映射 */
function parseGradients(root: Element): Map<string, GradientFill> {
  const gradients = new Map<string, GradientFill>();
  for (const node of root.querySelectorAll("linearGradient, radialGradient")) {
    const id = node.getAttribute("id");
    if (id === null || id === "") {
      continue;
    }
    const stops = node.querySelectorAll("stop");
    if (stops.length < 2) {
      continue;
    }
    const firstStop = stops[0].getAttribute("stop-color") || "#000000";
    const lastStop = stops[stops.length - 1].getAttribute("stop-color") || "#ffffff";
    const startColor = toHexColor(firstStop);
    const endColor = toHexColor(lastStop);
    if (startColor === null || endColor === null) {
      continue;
    }
    if (node.localName === "radialGradient") {
      gradients.set(id, {
        kind: "radial",
        startColor: startColor,
        endColor: endColor,
        angle: 0
      });
      continue;
    }
    const x1 = Number.parseFloat(node.getAttribute("x1") || "0");
    const y1 = Number.parseFloat(node.getAttribute("y1") || "0");
    const x2 = Number.parseFloat(node.getAttribute("x2") || "100");
    const y2 = Number.parseFloat(node.getAttribute("y2") || "0");
    let angle = 0;
    if (Number.isFinite(x1) && Number.isFinite(y1) && Number.isFinite(x2) && Number.isFinite(y2)) {
      angle = Math.round((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI);
    }
    gradients.set(id, {
      kind: "linear",
      startColor: startColor,
      endColor: endColor,
      angle: angle
    });
  }
  return gradients;
}

/** 将可识别的 CSS 颜色转为六位十六进制字符串 */
function toHexColor(value: string): string | null {
  const trimmed = value.trim();
  if (trimmed === "" || trimmed === "none") {
    return null;
  }
  const color = new Color(trimmed);
  if (color.isUnrecognised) {
    return null;
  }
  return "#" + color.toHex().toLowerCase();
}

/** 从 url(#id) 中提取渐变编号，不是合法站内编号时返回空字符串 */
function extractUrlId(value: string): string {
  const match = /^url\(\s*#([A-Za-z0-9_-]+)\s*\)$/.exec(value.trim());
  if (match === null) {
    return "";
  }
  return match[1];
}

/** 判断整张图能否拆分，脚本、外部引用或复杂特效交给浏览器按原图显示 */
function canEditShapes(root: Element, gradients: Map<string, GradientFill>): boolean {
  const elements = [root];
  for (const child of root.querySelectorAll("*")) {
    elements.push(child);
  }
  for (const element of elements) {
    if (
      element !== root &&
      (element.namespaceURI !== SVG_NAMESPACE || !EDITABLE_TAGS.has(element.localName))
    ) {
      return false;
    }
    for (const attribute of element.attributes) {
      if (!EDITABLE_ATTRIBUTES.has(attribute.name)) {
        return false;
      }
      if (
        attribute.name === "fill" ||
        attribute.name === "stroke" ||
        attribute.name === "stop-color"
      ) {
        const raw = attribute.value.trim();
        if (raw === "none") {
          continue;
        }
        if (attribute.name === "fill" && raw.startsWith("url(")) {
          const gradientId = extractUrlId(raw);
          if (gradientId !== "" && gradients.has(gradientId)) {
            continue;
          }
          return false;
        }
        const paint = new Color(raw);
        if (paint.isUnrecognised) {
          return false;
        }
      }
    }
  }
  return true;
}

/** 将可理解的颜色转换成六位十六进制并提取透明通道 */
function readPaintAndAlpha(value: unknown): { color: string; alpha: number } {
  if (typeof value !== "string" || value === "" || value === "none") {
    return { color: "none", alpha: 1 };
  }
  const color = new Color(value);
  if (color.isUnrecognised) {
    return { color: "none", alpha: 1 };
  }
  return { color: "#" + color.toHex().toLowerCase(), alpha: color.getAlpha() };
}

/** 从 Fabric 渐变实例提取项目的双色渐变模型 */
function extractFabricGradient(fillValue: unknown): GradientFill | undefined {
  if (!(fillValue instanceof Gradient)) {
    return undefined;
  }
  const stops = fillValue.colorStops;
  if (stops === undefined || stops.length < 2) {
    return undefined;
  }
  const start = toHexColor(stops[0].color);
  const end = toHexColor(stops[stops.length - 1].color);
  if (start === null || end === null) {
    return undefined;
  }
  let kind: "linear" | "radial" = "linear";
  if (fillValue.type === "radial") {
    kind = "radial";
  }
  let angle = 0;
  if (
    kind === "linear" &&
    "x1" in fillValue.coords &&
    "x2" in fillValue.coords &&
    "y1" in fillValue.coords &&
    "y2" in fillValue.coords
  ) {
    const dx = Number(fillValue.coords.x2) - Number(fillValue.coords.x1);
    const dy = Number(fillValue.coords.y2) - Number(fillValue.coords.y1);
    if (Number.isFinite(dx) && Number.isFinite(dy) && (dx !== 0 || dy !== 0)) {
      angle = Math.round((Math.atan2(dy, dx) * 180) / Math.PI);
    }
  }
  return { kind: kind, startColor: start, endColor: end, angle: angle };
}

/** 将 Fabric 解析出的一个图元转换为可编辑对象，无法准确表示时返回 null */
function convertObject(
  object: FabricObject,
  layer: number,
  groupId: string,
  gradients: Map<string, GradientFill>
): Shape | null {
  const center = object.getCenterPoint();
  const width = Math.max(1, Math.abs(object.width * object.scaleX));
  const height = Math.max(1, Math.abs(object.height * object.scaleY));
  const shape = createShape("rect", { x: center.x - width / 2, y: center.y - height / 2 });
  shape.width = width;
  shape.height = height;
  shape.rotation = object.angle;
  shape.group = groupId;
  const strokeInfo = readPaintAndAlpha(object.stroke);
  shape.stroke = strokeInfo.color;
  const fillGradient = extractFabricGradient(object.fill);
  if (fillGradient !== undefined) {
    shape.fill = fillGradient.startColor;
    shape.gradient = fillGradient;
  } else {
    const fillInfo = readPaintAndAlpha(object.fill);
    shape.fill = fillInfo.color;
    shape.opacity = Math.max(0, Math.min(1, object.opacity * fillInfo.alpha * strokeInfo.alpha));
  }
  if (fillGradient !== undefined) {
    shape.opacity = Math.max(0, Math.min(1, object.opacity * strokeInfo.alpha));
  }
  // 兼容按 id 直接引用但被转换后仍保留标记的情况
  if ("id" in object && typeof object.id === "string") {
    const found = gradients.get(object.id);
    if (found !== undefined && shape.gradient === undefined) {
      shape.gradient = found;
    }
  }
  shape.strokeWidth = object.strokeWidth * Math.abs(object.scaleX);
  shape.layer = layer;
  if (Array.isArray(object.strokeDashArray) && object.strokeDashArray.length > 0) {
    shape.dash = true;
  }
  if (object.strokeLineCap === "butt" || object.strokeLineCap === "square") {
    shape.lineCap = object.strokeLineCap;
  }
  if (object.strokeLineJoin === "miter" || object.strokeLineJoin === "bevel") {
    shape.lineJoin = object.strokeLineJoin;
  }
  if (object instanceof Rect) {
    if (Math.abs(object.rx * object.scaleX - object.ry * object.scaleY) > 0.5) {
      return null;
    }
    shape.cornerRadius = object.rx * Math.abs(object.scaleX);
  } else if (object instanceof Circle || object instanceof Ellipse) {
    shape.kind = "ellipse";
    shape.name = "椭圆";
  } else if (object instanceof Line) {
    shape.kind = "line";
    shape.name = "线段";
    const endpoints = object.calcLinePoints();
    shape.x = center.x + endpoints.x1 * object.scaleX;
    shape.y = center.y + endpoints.y1 * object.scaleY;
    shape.width = (endpoints.x2 - endpoints.x1) * object.scaleX;
    shape.height = (endpoints.y2 - endpoints.y1) * object.scaleY;
    shape.rotation = 0;
  } else if (object instanceof Polyline) {
    if (object.points.length < 2 || object.points.length > MAX_POLYGON_POINTS) {
      return null;
    }
    shape.kind = "path";
    shape.name = "SVG 折线";
    shape.pathClosed = false;
    const commands: string[] = [];
    for (let index = 0; index < object.points.length; index = index + 1) {
      const point = object.points[index];
      if (index === 0) {
        commands.push("M " + point.x + " " + point.y);
      } else {
        commands.push("L " + point.x + " " + point.y);
      }
    }
    shape.path = commands.join(" ");
  } else if (object instanceof Polygon && object.points.length <= MAX_POLYGON_POINTS) {
    shape.kind = "polygon";
    shape.name = "多边形";
    for (const point of object.points) {
      shape.points.push({ x: point.x, y: point.y });
    }
  } else if (object instanceof Path) {
    shape.kind = "path";
    shape.name = "SVG 路径";
    const commands: string[] = [];
    for (const part of object.path) {
      commands.push(part.join(" "));
    }
    shape.path = commands.join(" ");
    const last = object.path[object.path.length - 1];
    shape.pathClosed = last !== undefined && last[0] === "Z";
  } else if (object instanceof FabricText) {
    shape.kind = "text";
    shape.name = "文字";
    const rawText = object.text || "";
    if (rawText.length > MAX_TEXT_LENGTH) {
      return null;
    }
    shape.text = rawText;
    shape.fontSize = Math.max(8, Math.min(200, object.fontSize * Math.abs(object.scaleY)));
    if (typeof object.fontFamily === "string" && isFont(object.fontFamily)) {
      shape.fontFamily = object.fontFamily;
    }
    shape.bold = object.fontWeight === "bold" || Number(object.fontWeight) >= 600;
    shape.italic = object.fontStyle === "italic";
    if (object.textAlign === "left") {
      shape.textAlign = "start";
    } else if (object.textAlign === "right") {
      shape.textAlign = "end";
    } else {
      shape.textAlign = "middle";
    }
    const textColor = readPaintAndAlpha(object.fill);
    if (textColor.color !== "none") {
      shape.stroke = textColor.color;
    }
    shape.fill = "none";
    shape.strokeWidth = 0;
  } else {
    return null;
  }
  if (shape.path.length > MAX_PATH_LENGTH || shape.strokeWidth > MAX_STROKE_WIDTH) {
    return null;
  }
  for (const value of [shape.x, shape.y, shape.width, shape.height]) {
    if (!Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE) {
      return null;
    }
  }
  return shape;
}

/** 递归展开 SVG 分组，把嵌套的 g 标签成员转换为带共享分组编号的对象列表 */
function flattenObjects(
  objects: (FabricObject | null)[],
  parentGroup: string,
  result: { object: FabricObject; groupId: string }[]
): void {
  for (const item of objects) {
    if (item === null) {
      continue;
    }
    if (item instanceof Group) {
      let groupId = parentGroup;
      if (groupId === "") {
        groupId = crypto.randomUUID();
      }
      const groupOpacity = item.opacity;
      const children = item.removeAll();
      for (const child of children) {
        child.opacity = child.opacity * groupOpacity;
      }
      flattenObjects(children, groupId, result);
      item.dispose();
    } else {
      result.push({ object: item, groupId: parentGroup });
    }
  }
}

/** 按 DOM 节点向上查找最外层 g 分组并返回共享分组编号 */
function resolveDomGroupId(element: Element | undefined, groupIds: Map<Element, string>): string {
  if (element === undefined) {
    return "";
  }
  let topGroup: Element | null = null;
  let current = element.parentElement;
  while (current !== null) {
    if (current.localName === "g") {
      topGroup = current;
    }
    current = current.parentElement;
  }
  if (topGroup === null) {
    return "";
  }
  const existing = groupIds.get(topGroup);
  if (existing !== undefined) {
    return existing;
  }
  const created = crypto.randomUUID();
  groupIds.set(topGroup, created);
  return created;
}

/** 只解析受支持的图元，任何一个无法转换时保留整图 */
async function readEditableShapes(root: Element, source: string): Promise<Shape[]> {
  const gradients = parseGradients(root);
  if (!canEditShapes(root, gradients)) {
    return [];
  }
  const result = await loadSVGFromString(source);
  const groupIds = new Map<Element, string>();
  const flattened: { object: FabricObject; groupId: string }[] = [];
  for (let index = 0; index < result.objects.length; index = index + 1) {
    const object = result.objects[index];
    if (object === null) {
      continue;
    }
    const domGroupId = resolveDomGroupId(result.elements[index], groupIds);
    flattenObjects([object], domGroupId, flattened);
  }
  const shapes: Shape[] = [];
  let complete = flattened.length <= MAX_SHAPES;
  for (const entry of flattened) {
    if (complete) {
      const shape = convertObject(entry.object, shapes.length, entry.groupId, gradients);
      if (shape === null) {
        complete = false;
      } else {
        shapes.push(shape);
      }
    }
    entry.object.dispose();
  }
  if (!complete) {
    return [];
  }
  return shapes;
}

/** 以浏览器图片模式读取 SVG 比例，并限制新对象的显示尺寸 */
async function readImage(source: string, root: Element): Promise<SvgImage> {
  const element = new Image();
  element.src = svgImageUrl({ source: source, width: 1, height: 1 });
  await element.decode();
  let width = element.naturalWidth;
  let height = element.naturalHeight;
  const viewBox = root.getAttribute("viewBox");
  if (viewBox !== null && !root.hasAttribute("width") && !root.hasAttribute("height")) {
    const trimmed = viewBox.trim();
    const parts = trimmed.split(/[\s,]+/);
    const viewWidth = Number(parts[2]);
    const viewHeight = Number(parts[3]);
    if (
      parts.length === 4 &&
      viewWidth > 0 &&
      viewHeight > 0 &&
      Number.isFinite(viewWidth) &&
      Number.isFinite(viewHeight)
    ) {
      width = viewWidth;
      height = viewHeight;
    }
  }
  const scale = Math.min(1, MAX_BOARD_SIZE / Math.max(width, height));
  width = Math.max(1, Math.round(width * scale));
  height = Math.max(1, Math.round(height * scale));
  // 明确图片的内部尺寸，使只有 viewBox 的 SVG 在画布和导出中使用同一比例
  root.setAttribute("width", String(width));
  root.setAttribute("height", String(height));
  const normalized = new XMLSerializer().serializeToString(root);
  return { source: normalized, width: width, height: height };
}

/** 将普通 SVG 打开为新作品，复杂文件仍可整体移动、缩放和导出 */
export async function importSvg(root: Element, filename: string): Promise<BoardDocument> {
  const board = createDocument();
  const name = filename.replace(/\.svg$/i, "");
  board.name = name.slice(0, MAX_NAME_LENGTH);
  const source = new XMLSerializer().serializeToString(root);
  try {
    board.shapes = await readEditableShapes(root, source);
  } catch {
    // 图元转换不完整时使用原图，不丢弃画面的一部分
  }
  if (board.shapes.length === 0) {
    const image = await readImage(source, root);
    const shape = createShape("svg-image", { x: 0, y: 0 });
    shape.svgImage = image;
    shape.width = image.width;
    shape.height = image.height;
    shape.strokeWidth = 0;
    board.shapes.push(shape);
  }
  return board;
}
