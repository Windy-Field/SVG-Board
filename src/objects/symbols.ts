import {
  Bookmark,
  CalendarDays,
  Check,
  CircleX,
  ClipboardList,
  FileText,
  Flag,
  Folder,
  GitBranch,
  Heart,
  Laptop,
  Lightbulb,
  MapPin,
  MessageSquare,
  Network,
  OctagonAlert,
  Printer,
  Route,
  Settings,
  ShieldCheck,
  Signpost,
  Star,
  Terminal,
  Workflow,
  Zap
} from "lucide";
import { Path } from "fabric";
import {
  createShape,
  MAX_BOARD_SIZE,
  getRotatedBounds,
  MAX_NAME_LENGTH,
  MAX_SHAPES,
  MAX_SYMBOLS
} from "../core/model";
import type { BoardDocument, BoardSymbol, Point, Shape } from "../core/types";

// 内置 Lucide 图标从 24x24 视图框放大到画布的默认倍率
const ICON_SCALE = 3;
// 内置图标的原始视图框边长
const ICON_VIEWBOX_SIZE = 24;
// 插入画布时的描边宽度，单位为画布像素
const ICON_STROKE_WIDTH = 2.5;

/** 描述一个内置可编辑矢量图标条目 */
export interface BuiltinIconItem {
  key: string;
  label: string;
  node: typeof Folder;
}

/** 将同一用途的内置图标放在一个折叠分类中 */
interface BuiltinIconCategory {
  label: string;
  items: BuiltinIconItem[];
}

// 分类内沿用 Lucide 的图形数据，预览和插入使用同一份图标
export const BUILTIN_ICON_CATEGORIES: BuiltinIconCategory[] = [
  {
    label: "流程与路线",
    items: [
      { key: "workflow", label: "流程", node: Workflow },
      { key: "git-branch", label: "分支", node: GitBranch },
      { key: "network", label: "拓扑", node: Network },
      { key: "route", label: "路线", node: Route },
      { key: "map-pin", label: "位置", node: MapPin },
      { key: "signpost", label: "路标", node: Signpost }
    ]
  },
  {
    label: "文档与协作",
    items: [
      { key: "folder", label: "文件夹", node: Folder },
      { key: "file-text", label: "文档", node: FileText },
      { key: "clipboard-list", label: "清单", node: ClipboardList },
      { key: "calendar-days", label: "日历", node: CalendarDays },
      { key: "message-square", label: "评论", node: MessageSquare },
      { key: "bookmark", label: "书签", node: Bookmark }
    ]
  },
  {
    label: "状态与标记",
    items: [
      { key: "check", label: "完成", node: Check },
      { key: "circle-x", label: "失败", node: CircleX },
      { key: "alert", label: "警告", node: OctagonAlert },
      { key: "flag", label: "旗标", node: Flag },
      { key: "star", label: "星标", node: Star },
      { key: "heart", label: "心形", node: Heart }
    ]
  },
  {
    label: "设备与工具",
    items: [
      { key: "laptop", label: "笔记本", node: Laptop },
      { key: "printer", label: "打印机", node: Printer },
      { key: "terminal", label: "终端", node: Terminal },
      { key: "settings", label: "设置", node: Settings },
      { key: "shield-check", label: "安全", node: ShieldCheck },
      { key: "lightbulb", label: "灯泡", node: Lightbulb },
      { key: "zap", label: "闪电", node: Zap }
    ]
  }
];

/** 读取数字属性，缺少或无效时使用默认值 */
function readAttrNumber(
  attrs: Record<string, string | number>,
  key: string,
  fallback: number
): number {
  const raw = attrs[key];
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw;
  }
  if (typeof raw === "string") {
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallback;
}

/** 解析 polyline 或 polygon 的 points 字符串为局部顶点数组 */
function parsePointsAttr(text: string): Point[] {
  const tokens = text.trim().split(/[\s,]+/);
  const points: Point[] = [];
  for (let index = 0; index + 1 < tokens.length; index = index + 2) {
    const x = Number.parseFloat(tokens[index]);
    const y = Number.parseFloat(tokens[index + 1]);
    if (Number.isFinite(x) && Number.isFinite(y)) {
      points.push({ x: x * ICON_SCALE, y: y * ICON_SCALE });
    }
  }
  return points;
}

/** 按编号查找图标，使用与左侧组件库相同的分类 */
function findBuiltinIcon(iconKey: string): BuiltinIconItem | undefined {
  for (const category of BUILTIN_ICON_CATEGORIES) {
    for (const item of category.items) {
      if (item.key === iconKey) {
        return item;
      }
    }
  }
  return undefined;
}

/** 把内置图标的子图元转换为作品原生可编辑对象并居中放入指定位置 */
export function insertBuiltinIcon(
  document: BoardDocument,
  iconKey: string,
  center: Point,
  strokeColor: string
): Shape[] {
  const target = findBuiltinIcon(iconKey);
  if (target === undefined) {
    throw new Error("未找到指定的内置图标");
  }
  const children = target.node[2];
  if (children === undefined || children.length === 0) {
    throw new Error("图标数据为空");
  }
  if (document.shapes.length + children.length > MAX_SHAPES) {
    throw new Error("对象数量已达上限");
  }
  const size = ICON_VIEWBOX_SIZE * ICON_SCALE;
  const originX = center.x - size / 2;
  const originY = center.y - size / 2;
  let groupId = "";
  if (children.length > 1) {
    groupId = crypto.randomUUID();
  }
  const created: Shape[] = [];
  for (const entry of children) {
    const tag = entry[0];
    const attrs = entry[1];
    let shape: Shape | null = null;
    if (tag === "rect") {
      const x = readAttrNumber(attrs, "x", 0) * ICON_SCALE;
      const y = readAttrNumber(attrs, "y", 0) * ICON_SCALE;
      const width = Math.max(1, readAttrNumber(attrs, "width", 10) * ICON_SCALE);
      const height = Math.max(1, readAttrNumber(attrs, "height", 10) * ICON_SCALE);
      shape = createShape("rect", { x: originX + x, y: originY + y });
      shape.width = width;
      shape.height = height;
      shape.cornerRadius = readAttrNumber(attrs, "rx", 0) * ICON_SCALE;
      shape.fill = "none";
    } else if (tag === "circle") {
      const cx = readAttrNumber(attrs, "cx", 12) * ICON_SCALE;
      const cy = readAttrNumber(attrs, "cy", 12) * ICON_SCALE;
      const r = Math.max(1, readAttrNumber(attrs, "r", 4) * ICON_SCALE);
      shape = createShape("ellipse", { x: originX + cx - r, y: originY + cy - r });
      shape.width = r * 2;
      shape.height = r * 2;
      shape.fill = "none";
    } else if (tag === "line") {
      const x1 = readAttrNumber(attrs, "x1", 0) * ICON_SCALE;
      const y1 = readAttrNumber(attrs, "y1", 0) * ICON_SCALE;
      const x2 = readAttrNumber(attrs, "x2", 12) * ICON_SCALE;
      const y2 = readAttrNumber(attrs, "y2", 12) * ICON_SCALE;
      shape = createShape("line", { x: originX + x1, y: originY + y1 });
      shape.width = x2 - x1;
      shape.height = y2 - y1;
      shape.fill = "none";
    } else if (tag === "polygon" && typeof attrs.points === "string") {
      const points = parsePointsAttr(attrs.points);
      if (points.length >= 3) {
        let minX = points[0].x;
        let minY = points[0].y;
        let maxX = points[0].x;
        let maxY = points[0].y;
        for (const pt of points) {
          minX = Math.min(minX, pt.x);
          minY = Math.min(minY, pt.y);
          maxX = Math.max(maxX, pt.x);
          maxY = Math.max(maxY, pt.y);
        }
        shape = createShape("polygon", { x: originX + minX, y: originY + minY });
        shape.width = Math.max(1, maxX - minX);
        shape.height = Math.max(1, maxY - minY);
        shape.sides = points.length;
        for (const pt of points) {
          shape.points.push({ x: pt.x - minX, y: pt.y - minY });
        }
        shape.fill = "none";
      }
    } else if (tag === "polyline" && typeof attrs.points === "string") {
      const points = parsePointsAttr(attrs.points);
      if (points.length >= 2) {
        let minX = points[0].x;
        let minY = points[0].y;
        let maxX = points[0].x;
        let maxY = points[0].y;
        for (const pt of points) {
          minX = Math.min(minX, pt.x);
          minY = Math.min(minY, pt.y);
          maxX = Math.max(maxX, pt.x);
          maxY = Math.max(maxY, pt.y);
        }
        const commands: string[] = [];
        for (let index = 0; index < points.length; index = index + 1) {
          const px = points[index].x - minX;
          const py = points[index].y - minY;
          if (index === 0) {
            commands.push("M " + px + " " + py);
          } else {
            commands.push("L " + px + " " + py);
          }
        }
        shape = createShape("path", { x: originX + minX, y: originY + minY });
        shape.width = Math.max(1, maxX - minX);
        shape.height = Math.max(1, maxY - minY);
        shape.path = commands.join(" ");
        shape.pathClosed = false;
        shape.fill = "none";
      }
    } else if (tag === "path" && typeof attrs.d === "string") {
      // 用 Fabric 计算曲线和圆弧的边界，保留各个笔画之间的原有位置
      const path = new Path(attrs.d);
      const left = path.pathOffset.x - path.width / 2;
      const top = path.pathOffset.y - path.height / 2;
      shape = createShape("path", {
        x: originX + left * ICON_SCALE,
        y: originY + top * ICON_SCALE
      });
      shape.width = Math.max(1, path.width * ICON_SCALE);
      shape.height = Math.max(1, path.height * ICON_SCALE);
      shape.path = attrs.d;
      shape.pathClosed = attrs.d.includes("Z") || attrs.d.includes("z");
      shape.fill = "none";
    }
    if (shape !== null) {
      shape.name = target.label;
      shape.stroke = strokeColor;
      shape.strokeWidth = ICON_STROKE_WIDTH;
      shape.group = groupId;
      shape.layer = document.shapes.length;
      document.shapes.push(shape);
      created.push(shape);
    }
  }
  return created;
}

/** 计算一组图形的总外接矩形，用于组件归一化保存 */
function groupBoundingBox(shapes: Shape[]): {
  x: number;
  y: number;
  width: number;
  height: number;
} {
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
  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY)
  };
}

/** 将当前选区保存为可复用组件，并为原对象打上组件关联标记 */
export function saveSelectionAsSymbol(
  document: BoardDocument,
  selected: Shape[],
  symbolName?: string,
  linkOriginals = true
): BoardSymbol {
  if (selected.length === 0) {
    throw new Error("请先选择要存为组件的图形");
  }
  const symbols = document.symbols || [];
  if (symbols.length >= MAX_SYMBOLS) {
    throw new Error("组件数量已达上限");
  }
  const box = groupBoundingBox(selected);
  if (box.width > MAX_BOARD_SIZE || box.height > MAX_BOARD_SIZE) {
    throw new Error("组件尺寸超过上限");
  }
  const symbolId = crypto.randomUUID();
  let groupId = "";
  if (selected.length > 1) {
    groupId = crypto.randomUUID();
  }
  const normalized: Shape[] = [];
  const ids = new Map<string, string>();
  for (const source of selected) {
    ids.set(source.id, crypto.randomUUID());
  }
  for (const source of selected) {
    const copy = structuredClone(source);
    copy.id = ids.get(source.id) || copy.id;
    remapTextPath(copy, ids);
    copy.x = copy.x - box.x;
    copy.y = copy.y - box.y;
    copy.relation = { kind: "none", sources: [] };
    copy.locked = false;
    copy.group = groupId;
    copy.symbolId = symbolId;
    normalized.push(copy);
    if (linkOriginals) {
      source.symbolId = symbolId;
      if (groupId !== "" && source.group === "") {
        source.group = groupId;
      }
    }
  }
  let name = "组件 " + (symbols.length + 1);
  if (symbolName !== undefined && symbolName.trim() !== "") {
    name = symbolName.trim();
  } else if (selected.length === 1 && selected[0].name.trim() !== "") {
    name = selected[0].name.trim();
  }
  const symbol: BoardSymbol = {
    id: symbolId,
    name: name.slice(0, MAX_NAME_LENGTH),
    width: Math.round(box.width * 100) / 100,
    height: Math.round(box.height * 100) / 100,
    shapes: normalized
  };
  symbols.push(symbol);
  document.symbols = symbols;
  return symbol;
}

/** 路径也在组件里时重新绑定文字，移除对组件外部路径的引用 */
function remapTextPath(shape: Shape, ids: Map<string, string>): void {
  if (shape.textPathId === undefined) {
    return;
  }
  const path = ids.get(shape.textPathId);
  if (path === undefined) {
    delete shape.textPathId;
  } else {
    shape.textPathId = path;
  }
}

/** 从组件库插入一个新的组件实例，新实例可独立移动并保留同名组件关联 */
export function insertSymbolInstance(
  document: BoardDocument,
  symbolId: string,
  center: Point
): Shape[] {
  if (document.symbols === undefined) {
    throw new Error("当前作品没有保存的组件");
  }
  let target: BoardSymbol | undefined;
  for (const item of document.symbols) {
    if (item.id === symbolId) {
      target = item;
      break;
    }
  }
  if (target === undefined) {
    throw new Error("未找到指定组件");
  }
  if (document.shapes.length + target.shapes.length > MAX_SHAPES) {
    throw new Error("对象数量已达上限");
  }
  const offsetX = center.x - target.width / 2;
  const offsetY = center.y - target.height / 2;
  let groupId = "";
  if (target.shapes.length > 1) {
    groupId = crypto.randomUUID();
  }
  const inserted: Shape[] = [];
  const ids = new Map<string, string>();
  for (const template of target.shapes) {
    ids.set(template.id, crypto.randomUUID());
  }
  for (const template of target.shapes) {
    const copy = structuredClone(template);
    copy.id = ids.get(template.id) || copy.id;
    remapTextPath(copy, ids);
    copy.x = copy.x + offsetX;
    copy.y = copy.y + offsetY;
    copy.group = groupId;
    copy.symbolId = target.id;
    copy.layer = document.shapes.length;
    document.shapes.push(copy);
    inserted.push(copy);
  }
  return inserted;
}

/** 复制来源成员的外观、尺寸与路径属性到目标实例成员，保留目标位置 */
function copyInstanceAppearance(target: Shape, source: Shape): void {
  target.width = source.width;
  target.height = source.height;
  target.rotation = source.rotation;
  target.cornerRadius = source.cornerRadius;
  target.pointRadius = source.pointRadius;
  target.stroke = source.stroke;
  target.fill = source.fill;
  target.strokeWidth = source.strokeWidth;
  target.opacity = source.opacity;
  target.dash = source.dash;
  target.text = source.text;
  target.fontSize = source.fontSize;
  target.fontFamily = source.fontFamily;
  target.textAlign = source.textAlign;
  target.bold = source.bold;
  target.italic = source.italic;
  target.underline = source.underline;
  target.points = structuredClone(source.points);
  target.sides = source.sides;
  target.path = source.path;
  target.pathClosed = source.pathClosed;
  if (source.pathNodes !== undefined) {
    target.pathNodes = structuredClone(source.pathNodes);
  } else {
    delete target.pathNodes;
  }
  if (source.gradient !== undefined) {
    target.gradient = Object.assign({}, source.gradient);
  } else {
    delete target.gradient;
  }
  if (source.shadow !== undefined) {
    target.shadow = Object.assign({}, source.shadow);
  } else {
    delete target.shadow;
  }
  target.lineCap = source.lineCap;
  target.lineJoin = source.lineJoin;
  target.startHead = source.startHead;
  target.endHead = source.endHead;
}

/** 将选中组件实例的样式与形态同步更新到组件模板及所有同名实例 */
export function syncSymbolFromSelection(document: BoardDocument, selected: Shape[]): number {
  if (
    selected.length === 0 ||
    selected[0].symbolId === undefined ||
    document.symbols === undefined
  ) {
    throw new Error("请先选择已关联组件的图形实例");
  }
  const symbolId = selected[0].symbolId;
  let symbol: BoardSymbol | undefined;
  for (const item of document.symbols) {
    if (item.id === symbolId) {
      symbol = item;
      break;
    }
  }
  if (symbol === undefined) {
    throw new Error("未找到对应的组件模板");
  }
  const selectedIds = new Set<string>();
  for (const item of selected) {
    if (item.symbolId === symbolId) {
      selectedIds.add(item.id);
    }
  }
  if (selected.length !== symbol.shapes.length || selectedIds.size !== selected.length) {
    throw new Error("请选中该组件实例的全部成员再同步");
  }
  const box = groupBoundingBox(selected);
  if (box.width > MAX_BOARD_SIZE || box.height > MAX_BOARD_SIZE) {
    throw new Error("组件尺寸超过上限");
  }
  symbol.width = Math.round(box.width * 100) / 100;
  symbol.height = Math.round(box.height * 100) / 100;
  const newTemplates: Shape[] = [];
  const ids = new Map<string, string>();
  for (const item of selected) {
    ids.set(item.id, crypto.randomUUID());
  }
  for (const item of selected) {
    const copy = structuredClone(item);
    copy.id = ids.get(item.id) || copy.id;
    remapTextPath(copy, ids);
    copy.x = copy.x - box.x;
    copy.y = copy.y - box.y;
    copy.relation = { kind: "none", sources: [] };
    newTemplates.push(copy);
  }
  symbol.shapes = newTemplates;
  // 按分组或单对象收集画板上其余同名实例
  const buckets = new Map<string, Shape[]>();
  for (const shape of document.shapes) {
    if (shape.symbolId !== symbolId || selectedIds.has(shape.id)) {
      continue;
    }
    let key = shape.id;
    if (shape.group !== "") {
      key = shape.group;
    }
    const bucket = buckets.get(key);
    if (bucket === undefined) {
      buckets.set(key, [shape]);
    } else {
      bucket.push(shape);
    }
  }
  let updatedInstances = 0;
  for (const members of buckets.values()) {
    if (members.length !== symbol.shapes.length) {
      continue;
    }
    const instanceBox = groupBoundingBox(members);
    for (let index = 0; index < members.length; index = index + 1) {
      const target = members[index];
      const source = symbol.shapes[index];
      copyInstanceAppearance(target, source);
      target.x = instanceBox.x + source.x;
      target.y = instanceBox.y + source.y;
    }
    updatedInstances = updatedInstances + 1;
  }
  return updatedInstances;
}

/** 从组件库移除指定组件，并解除作品中对应实例的组件绑定 */
export function removeSymbol(document: BoardDocument, symbolId: string): boolean {
  if (document.symbols === undefined) {
    return false;
  }
  const remaining: BoardSymbol[] = [];
  let removed = false;
  for (const item of document.symbols) {
    if (item.id === symbolId) {
      removed = true;
    } else {
      remaining.push(item);
    }
  }
  if (!removed) {
    return false;
  }
  if (remaining.length === 0) {
    delete document.symbols;
  } else {
    document.symbols = remaining;
  }
  for (const shape of document.shapes) {
    if (shape.symbolId === symbolId) {
      delete shape.symbolId;
    }
  }
  return true;
}
