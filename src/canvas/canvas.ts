import { ActiveSelection, Circle, Path, PencilBrush, Point, Textbox } from "fabric";
import type { FabricObject, TPointerEvent, TPointerEventInfo } from "fabric";
import { isNode } from "../storage/document";
import { compareLayers } from "../core/model";
import {
  createFabricLabel,
  createFabricShape,
  OBJECT_PADDING,
  updateFabricGeometry,
  usesArrowPath
} from "./fabric-shapes";
import { CanvasFeedback } from "./canvas-feedback";
import type { ConstructionMark, LockedObject } from "./canvas-feedback";
import { LineControls } from "./line-controls";
import { snapPosition } from "../geometry/snapping";
import { OverlapSelection } from "./overlap-selection";
import { PathControls } from "./path-controls";
import { EditorCanvas } from "./editor-canvas";
import { applySceneNodesToShape, cornerNode, getSceneNodes } from "../geometry/paths";
import { smoothShapePath } from "../geometry/path-smoothing";
import { constructShape, prepareConstruction } from "../core/commands";
import { constructSelection } from "../core/construction-batch";
import type { ConstructionResult } from "../core/construction-batch";
import { strokeInMarquee } from "../geometry/marquee";
import { detachLabel } from "../objects/shape-labels";
import { regularPoints, fitPolygon } from "../objects/shapes";
import {
  getLinePoints,
  isConstructionLine,
  lineFromOutlineEdge,
  SAME_POINT_DISTANCE,
  updateRelation,
  updateRelations
} from "../geometry/geometry";
import { extendedLinePoints } from "../geometry/extended-lines";
import { outlineEdgeDistance, straightOutlineEdges } from "../geometry/outlines";
import { attachNewPoint, slideAttachedPoint } from "../geometry/point-attachment";
import { createPointMotion, pointMotionPosition } from "../geometry/point-motion";
import type { PointMotion } from "../geometry/point-motion";
import {
  createPointConstruction,
  isPointConstructionTool,
  pointConstructionCount
} from "../geometry/point-construction";
import {
  createCustomPolygonPlan,
  createFigureControlPlan,
  usesFigureControlPoints
} from "../geometry/figure-controls";
import type { FigureControlPlan } from "../geometry/figure-controls";
import { isFigureRelation } from "../geometry/figures-from-points";
import type { OutlineEdge } from "../geometry/outlines";
import { hasOpenDomain } from "../math/domain";
import { drawAxes } from "./axes";
import {
  createShape,
  findShape,
  getBounds,
  getRotatedBounds,
  GRID_SIZE,
  canHaveNameLabel,
  isDependent,
  isLine,
  MAX_PATH_LENGTH,
  MAX_COORDINATE,
  MAX_POLYGON_POINTS,
  MAX_SHAPES,
  MIN_POLYGON_SIDES,
  moveShape,
  resizeShape
} from "../core/model";
import {
  createBoardSettings,
  DEFAULT_POINT_RADIUS,
  MIN_ZOOM,
  MAX_ZOOM,
  MIN_FONT_SIZE,
  MAX_FONT_SIZE
} from "../core/model";
import { MAX_POINT_RADIUS, MIN_POINT_RADIUS } from "../core/model";
import {
  isConstructionTool,
  constructionSourceCount,
  acceptsConstructionSource
} from "../geometry/construction-tools";
import type {
  BoardDocument,
  BoardSettings,
  Bounds,
  ConstructionTool,
  PathNode,
  Point as BoardPoint,
  Shape,
  Tool,
  PointConstructionTool,
  Viewport
} from "../core/types";

// 适应画布时四周预留的屏幕像素
const CANVAS_MARGIN = 40;
// 默认命中容差，窄屏可以通过画布样式增大，单位为屏幕像素
const TARGET_TOLERANCE = 7;
// 网格点半径，单位为屏幕像素
const GRID_RADIUS = 1.05;
// 单击与拖动的区分距离，单位为屏幕像素
const CLICK_DISTANCE = 4;
// 双击两次触屏的最大间隔和位置偏差，单位为毫秒和屏幕像素
const DOUBLE_TAP_INTERVAL = 350;
const DOUBLE_TAP_DISTANCE = 12;
// 几何点命中的容差，单位为屏幕像素
const POINT_HIT_DISTANCE = 12;
// 几何工具选择直边时允许的指针偏差，单位为屏幕像素
const EDGE_HIT_DISTANCE = 8;
// 几何点高亮圆环与点外缘的间隙，单位为屏幕像素
const POINT_HIGHLIGHT_GAP = 3;
// 右键框选边缘的容差，单位为屏幕像素
const MARQUEE_TOLERANCE = 3;
// 低于此亮度时使用浅色网格，取值范围为 0 至 255
const DARK_BACKGROUND_THRESHOLD = 128;
// 网格在缩小时仍保持的最小屏幕间距
const MIN_GRID_SPACING = 12;
// 自由画笔默认笔宽，单位为画布坐标
const PENCIL_WIDTH = 2;
// 滚轮缩放灵敏度
const WHEEL_ZOOM_SPEED = 0.005;
// 按住左键后进入平移的等待时间，单位为毫秒
const HOLD_PAN_DELAY = 450;
// 长按期间允许的手部移动距离，单位为屏幕像素
const HOLD_PAN_TOLERANCE = 12;
// 新对象小于此对角线长度时取消创建，单位为画布坐标
const MIN_DRAWING_LENGTH = 4;
// 封闭图形创建后的最小边长，单位为画布坐标
const MIN_SHAPE_SIZE = 8;
// 草稿相对正式对象的显示透明度，取值为 0 到 1
const PREVIEW_OPACITY = 0.75;
// 点击起点闭合多边形的范围，单位为屏幕像素
const POLYGON_CLOSE_DISTANCE = 10;

/** 画布通过回调报告作品、选择和视口变化 */
export interface CanvasCallbacks {
  changed(): void;
  draftChanged(): void;
  constructed(result: ConstructionResult): void;
  selected(): void;
  viewChanged(save?: boolean): void;
  editText(id: string): void;
  labelShape(shape: Shape): void;
  notify(message: string): void;
  toolChanged(tool: Tool): void;
  symmetryClick(id: string): void;
}

/** 将库解析过的路径命令写回作品，保存和导出使用同一份路径 */
function serializePath(object: Path): string {
  let path = "";
  for (const command of object.path) {
    path = path + command.join(" ") + " ";
  }
  return path;
}

/** 保存绘图或平移起点，选择与变换手势使用 Fabric 的现成实现 */
interface DrawingGesture {
  start: BoardPoint;
  screen: BoardPoint;
  view: BoardPoint;
  shape: Shape | null;
  selection: string[];
  startPointId?: string;
}

/** 记录双指的起始距离，以及手指中点下的画布坐标 */
interface PinchStart {
  distance: number;
  zoom: number;
  anchor: BoardPoint;
}

/** 保存构造选中的对象，形状直边用临时线段参与计算并保留原对象编号 */
interface ConstructionPick {
  shape: Shape;
  edgeIndex: number | undefined;
  edge: OutlineEdge | undefined;
}

/** 演示时只更新作品副本，存档和撤销仍使用原作品 */
interface PointPlayback {
  document: BoardDocument;
  point: Shape;
  motion: PointMotion;
  started: number;
  frame: number;
}

/** 适配 Fabric 编辑能力与作品模型，仅额外处理关系更新和绘制工具 */
export class BoardCanvas {
  document: BoardDocument;
  selectedIds: string[] = [];
  tool: Tool = "select";
  viewport: Viewport = { x: CANVAS_MARGIN, y: CANVAS_MARGIN, zoom: 1 };
  settings: BoardSettings;
  private host: HTMLElement;
  private fabric: EditorCanvas;
  private callbacks: CanvasCallbacks;
  private objects = new Map<string, FabricObject>();
  private ids = new Map<FabricObject, string>();
  private labels = new Map<string, FabricObject>();
  private originals = new Map<string, Shape>();
  private initialScales = new Map<string, BoardPoint>();
  private initialCenters = new Map<string, BoardPoint>();
  private gesture: DrawingGesture | null = null;
  private rebuilding = false;
  private initialFit = false;
  private pointMinRadius = 0;
  private touchPositions = new Map<number, BoardPoint>();
  private pinching = false;
  private pinchStart: PinchStart | null = null;
  private lastTextTap: { id: string; position: BoardPoint; time: number } | null = null;
  private feedback: CanvasFeedback;
  private transforming = false;
  private modificationPending = false;
  private spacePressed = false;
  private rightSelection: { start: BoardPoint; append: boolean } | null = null;
  private selectionClick: { id: string; x: number; y: number; ids: string[] } | null = null;
  private customVertices: BoardPoint[] = [];
  private polygonPress: BoardPoint | null = null;
  private penNodes: PathNode[] = [];
  private penDragging = false;
  private overlapSelection = new OverlapSelection();
  private overlapClick: {
    x: number;
    y: number;
    targets: string[];
    previousGroup: string;
  } | null = null;
  private drilledMemberId = "";
  private waitingForClick = false;
  private finishingClick = false;
  private segmentStart = "";
  private pointConstructionPicks: Shape[] = [];
  private pointPlayback: PointPlayback | null = null;
  private constructionPicks: ConstructionPick[] = [];
  private holdTimer = 0;
  private holdPosition: { x: number; y: number; pointerId: number } | null = null;
  private holdPanning = false;
  private blankPanning = false;
  private toolClick: { tool: ConstructionTool | "name-label"; screen: BoardPoint } | null = null;
  private symmetryReferenceSelection = false;

  /** 创建画布并绑定库提供的选择、变换与绘制事件 */
  constructor(host: HTMLElement, document: BoardDocument, callbacks: CanvasCallbacks) {
    this.host = host;
    this.document = document;
    this.settings = document.settings || createBoardSettings();
    document.settings = this.settings;
    this.callbacks = callbacks;
    const element = window.document.createElement("canvas");
    this.host.append(element);
    this.fabric = new EditorCanvas(element, {
      width: host.clientWidth,
      height: host.clientHeight,
      preserveObjectStacking: true,
      selection: true,
      selectionColor: "#2563eb22",
      selectionBorderColor: "#2563eb",
      selectionLineWidth: 1.5,
      selectionFullyContained: true,
      selectionKey: ["shiftKey", "ctrlKey", "metaKey"],
      altActionKey: null,
      enablePointerEvents: true,
      stopContextMenu: true,
      enableRetinaScaling: true,
      targetFindTolerance: TARGET_TOLERANCE
    });
    this.fabric.upperCanvasEl.setAttribute("aria-label", "绘图画布");
    this.fabric.upperCanvasEl.setAttribute("tabindex", "0");
    this.feedback = new CanvasFeedback(this.fabric, this.pointScreenRadius.bind(this));
    this.readDisplaySizes();
    this.fabric.upperCanvasEl.addEventListener(
      "pointerdown",
      this.handleBeforePointerDown.bind(this),
      { capture: true }
    );
    this.fabric.on("mouse:down", this.handlePointerDown.bind(this));
    this.fabric.on("mouse:move", this.handlePointerMove.bind(this));
    this.fabric.on("mouse:up", this.handlePointerUp.bind(this));
    this.fabric.on("mouse:wheel", this.handleWheel.bind(this));
    this.fabric.on("mouse:dblclick", this.handleDoubleClick.bind(this));
    this.fabric.on("selection:created", this.handleSelection.bind(this));
    this.fabric.on("selection:updated", this.handleSelection.bind(this));
    this.fabric.on("selection:cleared", this.handleSelection.bind(this));
    this.fabric.on("object:moving", this.handleMoving.bind(this));
    this.fabric.on("object:scaling", this.handleTransforming.bind(this));
    this.fabric.on("object:rotating", this.handleTransforming.bind(this));
    this.fabric.on("object:modified", this.handleModified.bind(this));
    this.fabric.on("text:editing:exited", this.handleTextExited.bind(this));
    this.fabric.on("text:changed", callbacks.draftChanged);
    this.fabric.on("path:created", this.handlePathCreated.bind(this));
    this.fabric.on("object:modifyPath", this.handleTransforming.bind(this));
    this.fabric.on("before:render", this.drawGrid.bind(this));
    this.fabric.upperCanvasEl.addEventListener("pointerleave", this.handlePointerLeave.bind(this));
    window.addEventListener("pointercancel", this.handleCancelledPointer.bind(this), {
      capture: true
    });
    window.addEventListener("keydown", this.handleSpaceDown.bind(this));
    window.addEventListener("keyup", this.handleSpaceUp.bind(this));
    window.addEventListener("blur", this.handleWindowBlur.bind(this));
    window.addEventListener("pointermove", this.handleRightMove.bind(this), { capture: true });
    window.addEventListener("pointermove", this.handleHoldMove.bind(this), { capture: true });
    window.addEventListener("pointerup", this.handleSelectionRelease.bind(this), { capture: true });
    const observer = new ResizeObserver(this.handleResize.bind(this));
    observer.observe(host);
    this.render();
  }

  /** 首次取得容器尺寸后适应画板，之后保留用户视角 */
  private handleResize(): void {
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    if (this.initialFit && width === this.fabric.getWidth() && height === this.fabric.getHeight()) {
      return;
    }
    this.readDisplaySizes();
    this.fabric.setDimensions({ width: width, height: height });
    if (!this.initialFit) {
      this.initialFit = true;
      this.restoreView();
      return;
    }
    // 改尺寸会清空画布，在浏览器显示这一帧前恢复内容
    this.refreshExtendedLines();
    this.refreshPointDisplay();
    this.fabric.renderAll();
    this.callbacks.viewChanged();
  }

  /** 从画布样式读取点的最小显示半径和对象命中容差 */
  private readDisplaySizes(): void {
    const styles = getComputedStyle(this.host);
    this.pointMinRadius =
      Number.parseFloat(styles.getPropertyValue("--canvas-point-min-radius")) || 0;
    const tolerance = Number.parseFloat(styles.getPropertyValue("--canvas-target-tolerance"));
    this.fabric.setTargetFindTolerance(tolerance || TARGET_TOLERANCE);
  }

  /** 返回点在屏幕上的半径，窄屏缩小画布时仍能看清几何点 */
  private pointScreenRadius(shape: Shape): number {
    return Math.max(shape.pointRadius * this.viewport.zoom, this.pointMinRadius);
  }

  /** 调整画布对象的显示半径，存档和导出仍使用作品里的尺寸 */
  private sizePointObject(object: FabricObject, shape: Shape): void {
    if (shape.kind !== "point" || !(object instanceof Circle)) {
      return;
    }
    const screenRadius = this.pointScreenRadius(shape);
    const radius = screenRadius / this.viewport.zoom;
    let padding = OBJECT_PADDING;
    if (this.pointMinRadius > 0) {
      padding = Math.max(padding, this.fabric.targetFindTolerance - screenRadius);
    }
    object.padding = padding;
    if (object.radius !== radius) {
      object.setRadius(radius);
      object.setCoords();
    }
  }

  /** 缩放或调整窗口后，更新已经显示在画布上的几何点 */
  private refreshPointDisplay(): void {
    for (const shape of this.document.shapes) {
      if (shape.kind === "point") {
        const object = this.objects.get(shape.id);
        if (object !== undefined) {
          this.sizePointObject(object, shape);
        }
      }
    }
  }

  /** 返回已选中的作品对象，忽略已经删除的编号 */
  getSelectedShapes(): Shape[] {
    const selected: Shape[] = [];
    for (const id of this.selectedIds) {
      const shape = findShape(this.document, id);
      if (shape !== undefined) {
        selected.push(shape);
      }
    }
    return selected;
  }

  /** 原地编辑的文字尚未写回作品时返回 true */
  hasTextDraft(): boolean {
    const object = this.fabric.getActiveObject();
    if (!(object instanceof Textbox) || !object.isEditing) {
      return false;
    }
    const id = this.ids.get(object);
    const shape = findShape(this.document, id || "");
    return shape !== undefined && object.text !== shape.text;
  }

  /** 保存项目之前结束原地编辑，把最新文字同步到作品 */
  finishTextEditing(): void {
    const object = this.fabric.getActiveObject();
    if (object instanceof Textbox && object.isEditing) {
      object.exitEditing();
    }
  }

  /** 返回选区在工作区内的位置，供浮动文本工具栏使用 */
  getSelectionBounds(): Bounds | null {
    const active = this.fabric.getActiveObject();
    if (active === undefined) {
      return null;
    }
    const box = active.getBoundingRect();
    return {
      x: box.left * this.viewport.zoom + this.viewport.x,
      y: box.top * this.viewport.zoom + this.viewport.y,
      width: box.width * this.viewport.zoom,
      height: box.height * this.viewport.zoom
    };
  }

  /** 更换作品时取消未完成图形并清空旧选区 */
  setDocument(document: BoardDocument): void {
    this.cancelGesture();
    this.document = document;
    this.settings = document.settings || createBoardSettings();
    document.settings = this.settings;
    if (this.settings.readOnly) {
      this.tool = "select";
      this.callbacks.toolChanged("select");
    }
    this.selectedIds = [];
    this.drilledMemberId = "";
    this.overlapSelection.reset();
    this.render();
    this.callbacks.selected();
  }

  /** 切换工具时取消半成品，选择工具启用库的变换能力 */
  setTool(tool: Tool): void {
    if (this.settings.readOnly && tool !== "select" && tool !== "hand") {
      return;
    }
    this.cancelGesture();
    this.tool = tool;
    this.drilledMemberId = "";
    if (isConstructionTool(tool)) {
      this.selectedIds = [];
    }
    this.render();
    this.callbacks.toolChanged(tool);
  }

  /** 允许用户继续点选对象，并把最后一次点击作为对称轴或中心 */
  setSymmetryReferenceSelection(enabled: boolean): void {
    this.symmetryReferenceSelection = enabled;
    this.drilledMemberId = "";
    if (enabled) {
      const wasRebuilding = this.rebuilding;
      this.rebuilding = true;
      this.fabric.discardActiveObject();
      this.rebuilding = wasRebuilding;
      this.fabric.requestRenderAll();
    } else {
      this.restoreSelection();
      this.fabric.requestRenderAll();
    }
  }

  /** 保留已有构造来源，接下来只需点选缺少的点或边 */
  startConstruction(
    kind: ConstructionTool,
    sources: Shape[],
    edges: ReadonlyMap<Shape, number>
  ): void {
    this.setTool(kind);
    if (this.settings.readOnly || sources.length === 0) {
      return;
    }
    if (kind === "segment") {
      this.segmentStart = sources[0].id;
      this.selectedIds = [this.segmentStart];
      this.updateConstructionFeedback();
      this.finishSelection();
      return;
    }
    for (const shape of sources) {
      const edgeIndex = edges.get(shape);
      let edge: OutlineEdge | undefined;
      if (edgeIndex === undefined) {
        this.selectedIds.push(shape.id);
      } else {
        const owner = findShape(this.document, shape.id);
        if (owner === undefined) {
          continue;
        }
        const outline = straightOutlineEdges(owner);
        edge = outline[edgeIndex];
      }
      this.constructionPicks.push({ shape: shape, edgeIndex: edgeIndex, edge: edge });
    }
    this.updateConstructionFeedback();
    this.finishSelection();
  }

  /** 先选的几何点可直接构图，也可以再到画布上补选 */
  startPointConstruction(tool: PointConstructionTool, sources: Shape[]): void {
    this.setTool(tool);
    if (this.settings.readOnly) {
      return;
    }
    const needed = pointConstructionCount(tool);
    if (sources.length > needed) {
      this.callbacks.notify("请选择 " + needed + " 个点");
      return;
    }
    for (const source of sources) {
      if (source.kind === "point" && !this.hasPointConstructionSource(source.id)) {
        this.pointConstructionPicks.push(source);
      }
    }
    this.selectedIds = [];
    this.updatePointConstructionFeedback(tool);
    if (this.pointConstructionPicks.length >= pointConstructionCount(tool)) {
      this.finishPointConstruction(tool);
    }
  }

  /** 检查该点是否已作为当前工具的来源 */
  private hasPointConstructionSource(id: string): boolean {
    for (const source of this.pointConstructionPicks) {
      if (source.id === id) {
        return true;
      }
    }
    return false;
  }

  /** 新建或连接几何点时复用点的吸附与轮廓附着规则 */
  private resolveConstructionPoint(event: TPointerEvent): Shape {
    const position = this.fabric.getScenePoint(event);
    const existing = this.findNearbyPoint(position);
    if (existing !== undefined) {
      return existing;
    }
    return this.draftSegmentPoint(position, this.freePoint(event));
  }

  /** 高亮已经选定的来源点，并绘制当前的圆、线或中点预览 */
  private updatePointConstructionFeedback(tool: PointConstructionTool, next?: Shape): void {
    const sources: ConstructionMark[] = [];
    for (const shape of this.pointConstructionPicks) {
      sources.push(this.pointConstructionMark(shape));
    }
    let hover: ConstructionMark | undefined;
    if (next !== undefined) {
      hover = this.pointConstructionMark(next);
    }
    const results: ConstructionMark[] = [];
    const needed = pointConstructionCount(tool);
    const pickedCount = this.pointConstructionPicks.length;
    if (next !== undefined && pickedCount + 1 === needed) {
      const points = this.pointConstructionPicks.slice();
      points.push(next);
      const preview = createPointConstruction(tool, points);
      if (preview !== undefined) {
        results.push(this.pointConstructionMark(preview));
      }
    }
    this.feedback.setConstruction(sources, hover, results);
  }

  /** 收齐来源后把动态几何对象追加到 SVG 作品，并刷新撤销历史 */
  private finishPointConstruction(tool: PointConstructionTool): void {
    const shape = createPointConstruction(tool, this.pointConstructionPicks);
    if (shape === undefined) {
      this.pointConstructionPicks.pop();
      this.updatePointConstructionFeedback(tool);
      this.callbacks.notify("所选点无法构成该图形");
      return;
    }
    let requiredSlots = 1;
    for (const point of this.pointConstructionPicks) {
      if (findShape(this.document, point.id) === undefined) {
        requiredSlots = requiredSlots + 1;
      }
    }
    if (this.document.shapes.length + requiredSlots > MAX_SHAPES) {
      this.pointConstructionPicks.pop();
      this.updatePointConstructionFeedback(tool);
      this.callbacks.notify("对象数量已达上限");
      return;
    }
    this.feedback.setConstruction([], undefined, []);
    // 来源点先加入，这样存档里的依赖顺序和撤销记录都完整
    for (const point of this.pointConstructionPicks) {
      if (findShape(this.document, point.id) === undefined) {
        this.addSegmentPoint(point);
      }
    }
    this.pointConstructionPicks = [];
    shape.stroke = this.settings.stroke;
    shape.layer = this.document.shapes.length;
    this.document.shapes.push(shape);
    this.selectedIds = [shape.id];
    this.render();
    this.callbacks.changed();
  }

  /** 鼠标释放时创建或拾取当前来源点 */
  private placePointConstructionSource(event: TPointerEvent): void {
    const tool = this.tool;
    if (!isPointConstructionTool(tool)) {
      return;
    }
    if (this.settings.readOnly) {
      return;
    }
    const point = this.resolveConstructionPoint(event);
    for (const source of this.pointConstructionPicks) {
      if (source.id === point.id || this.sameConstructionPoint(source, point)) {
        return;
      }
    }
    this.pointConstructionPicks.push(point);
    this.selectedIds = [];
    if (this.pointConstructionPicks.length >= pointConstructionCount(tool)) {
      this.finishPointConstruction(tool);
      return;
    }
    this.updatePointConstructionFeedback(tool);
  }

  /** 点的外缘保持屏幕尺寸，圆预览按画布缩放显示实际半径 */
  private pointConstructionMark(shape: Shape): ConstructionMark {
    if (shape.kind === "point") {
      const radius = this.pointScreenRadius(shape) + POINT_HIGHLIGHT_GAP;
      return { point: shape, radius: radius };
    }
    if (shape.kind === "ellipse") {
      const center = { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
      return { center: center, radius: (shape.width / 2) * this.viewport.zoom };
    }
    return this.visibleConstructionLine(shape);
  }

  /** 进入只读前撤回未完成操作，保留查看和选择能力 */
  setReadOnly(readonly: boolean): void {
    this.cancelGesture();
    this.settings.readOnly = readonly;
    if (readonly) {
      this.tool = "select";
      this.callbacks.toolChanged("select");
    }
    this.render();
  }

  /** 恢复已保存的视角，旧作品打开时自动适应画布 */
  restoreView(): void {
    const saved = this.settings.viewport;
    if (saved === undefined) {
      this.fit();
      return;
    }
    this.viewport = Object.assign({}, saved);
    this.applyViewport();
  }

  /** 将整个画板放进工作区，手动适应时保存新的视角 */
  fit(save = false): void {
    const styles = getComputedStyle(this.host);
    const fitMargin = Number.parseFloat(styles.getPropertyValue("--canvas-fit-margin"));
    const margin = fitMargin || CANVAS_MARGIN;
    const width = Math.max(margin * 2, this.host.clientWidth - margin * 2);
    const height = Math.max(margin * 2, this.host.clientHeight - margin * 2);
    let bounds = { x: 0, y: 0, width: this.document.width, height: this.document.height };
    const objects = this.fabric.getObjects();
    if (objects.length > 0) {
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      for (const object of objects) {
        if (!object.visible) {
          continue;
        }
        let box = object.getBoundingRect();
        const id = this.ids.get(object);
        const shape = findShape(this.document, id || "");
        if (
          shape !== undefined &&
          ((shape.kind === "point" && this.pointMinRadius > 0) ||
            (shape.kind === "line" && shape.lineType !== "segment"))
        ) {
          const anchors = getRotatedBounds(shape);
          box = { left: anchors.x, top: anchors.y, width: anchors.width, height: anchors.height };
        }
        left = Math.min(left, box.left);
        top = Math.min(top, box.top);
        right = Math.max(right, box.left + box.width);
        bottom = Math.max(bottom, box.top + box.height);
      }
      if (Number.isFinite(left)) {
        bounds = {
          x: left - margin,
          y: top - margin,
          width: right - left + margin * 2,
          height: bottom - top + margin * 2
        };
      }
    }
    this.viewport.zoom = Math.max(
      MIN_ZOOM,
      Math.min(1, width / bounds.width, height / bounds.height)
    );
    this.viewport.x =
      (this.host.clientWidth - bounds.width * this.viewport.zoom) / 2 -
      bounds.x * this.viewport.zoom;
    this.viewport.y =
      (this.host.clientHeight - bounds.height * this.viewport.zoom) / 2 -
      bounds.y * this.viewport.zoom;
    this.applyViewport(save);
  }

  /** 使用库的缩放 API，保持指定屏幕位置下的画布坐标不变 */
  zoomTo(zoom: number, position?: BoardPoint): void {
    let center = position;
    if (center === undefined) {
      center = { x: this.host.clientWidth / 2, y: this.host.clientHeight / 2 };
    }
    const targetZoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
    this.fabric.zoomToPoint(new Point(center.x, center.y), targetZoom);
    const transform = this.fabric.viewportTransform;
    this.viewport.zoom = this.fabric.getZoom();
    this.viewport.x = transform[4];
    this.viewport.y = transform[5];
    this.refreshExtendedLines();
    this.refreshPointDisplay();
    this.updateConstructionFeedback();
    this.callbacks.viewChanged(true);
    this.fabric.renderAll();
  }

  /** 将模型中的视角写入库，同步状态栏 */
  private applyViewport(save = false): void {
    const zoomChanged = this.fabric.getZoom() !== this.viewport.zoom;
    this.fabric.setViewportTransform([
      this.viewport.zoom,
      0,
      0,
      this.viewport.zoom,
      this.viewport.x,
      this.viewport.y
    ]);
    this.refreshExtendedLines();
    if (zoomChanged) {
      this.refreshPointDisplay();
    }
    this.updateConstructionFeedback();
    this.callbacks.viewChanged(save);
    this.fabric.renderAll();
  }

  /** 视口范围只影响无限线的显示，不改变保存的两个方向点 */
  viewBounds(): Bounds {
    return {
      x: -this.viewport.x / this.viewport.zoom,
      y: -this.viewport.y / this.viewport.zoom,
      width: this.fabric.getWidth() / this.viewport.zoom,
      height: this.fabric.getHeight() / this.viewport.zoom
    };
  }

  /** 平移或缩放后重新计算无限图形的可见部分 */
  private refreshExtendedLines(): void {
    if (this.transforming || this.rebuilding) {
      return;
    }
    for (const shape of this.document.shapes) {
      if ((shape.kind === "line" && shape.lineType !== "segment") || hasOpenDomain(shape.formula)) {
        const object = this.objects.get(shape.id);
        if (object !== undefined) {
          updateFabricGeometry(object, shape, this.viewBounds(), this.document.shapes);
          const center = object.getCenterPoint();
          this.initialCenters.set(shape.id, { x: center.x, y: center.y });
        }
      }
    }
    this.fabric.requestRenderAll();
  }

  /** 从对象列表单独选择成员，修改属性时不展开所在组合 */
  selectObject(id: string, append: boolean): void {
    if (findShape(this.document, id) === undefined) {
      return;
    }
    this.drilledMemberId = "";
    this.overlapSelection.reset();
    if (!append) {
      this.selectedIds = [];
    }
    this.toggleSelectedId(id);
    this.finishSelection();
  }

  /** 在画布上选择对象时，同组的可见成员一起选中 */
  select(id: string, append: boolean): void {
    const shape = findShape(this.document, id);
    if (shape === undefined) {
      return;
    }
    this.drilledMemberId = "";
    if (!append) {
      this.selectedIds = [];
    }
    for (const member of this.document.shapes) {
      if (
        member.id === id ||
        (shape.group !== "" && member.group === shape.group && !member.hidden)
      ) {
        this.toggleSelectedId(member.id);
      }
    }
    this.finishSelection();
  }

  /** 将编号加入选区，已选中时移出选区 */
  private toggleSelectedId(id: string): void {
    const index = this.selectedIds.indexOf(id);
    if (index < 0) {
      this.selectedIds.push(id);
    } else {
      this.selectedIds.splice(index, 1);
    }
  }

  /** 同步画布选框和右侧面板 */
  private finishSelection(): void {
    this.restoreSelection();
    this.fabric.requestRenderAll();
    this.callbacks.selected();
  }

  /** 把库中的选区转换为作品编号，背景和文字标签不参与选区 */
  private handleSelection(): void {
    if (this.rebuilding || this.spacePressed || this.holdPanning || this.tool === "hand") {
      return;
    }
    const previousIds = this.selectedIds.slice();
    this.selectedIds = [];
    for (const object of this.fabric.getActiveObjects()) {
      const id = this.ids.get(object);
      if (id !== undefined) {
        this.selectedIds.push(id);
      }
    }
    // Fabric 按图层整理多选，这里保留点击顺序供对称和路径工具使用
    const orderedIds: string[] = [];
    for (const id of previousIds) {
      if (this.selectedIds.includes(id)) {
        orderedIds.push(id);
      }
    }
    for (const id of this.selectedIds) {
      if (!orderedIds.includes(id)) {
        orderedIds.push(id);
      }
    }
    this.selectedIds = orderedIds;
    if (this.selectedIds.length === 1 && this.selectedIds[0] === this.drilledMemberId) {
      this.configureSelection();
      this.callbacks.selected();
      return;
    }
    this.drilledMemberId = "";
    // 组合是作品中的逻辑关系，选中其中一个成员时补齐同组对象
    const completeSelection = this.selectedIds.slice();
    for (const id of this.selectedIds) {
      const selected = findShape(this.document, id);
      if (selected === undefined || selected.group === "") {
        continue;
      }
      for (const member of this.document.shapes) {
        if (
          member.group === selected.group &&
          !member.hidden &&
          !completeSelection.includes(member.id)
        ) {
          completeSelection.push(member.id);
        }
      }
    }
    if (completeSelection.length !== this.selectedIds.length) {
      this.selectedIds = completeSelection;
      // 只扩展现有选区，不重建图形，当前鼠标手势可以继续使用库中的对象
      const active = this.fabric.getActiveObject();
      if (active instanceof ActiveSelection) {
        for (const id of completeSelection) {
          const member = this.objects.get(id);
          if (member !== undefined && member.group !== active) {
            active.multiSelectAdd(member);
          }
        }
      } else {
        this.restoreSelection();
      }
    }
    this.configureSelection();
    this.callbacks.selected();
  }

  /** 恢复现有对象的选区，不清空场景，也不重新创建标签 */
  private restoreSelection(): void {
    const wasRebuilding = this.rebuilding;
    this.rebuilding = true;
    this.fabric.discardActiveObject();
    if (
      this.tool === "select" ||
      this.tool === "curve" ||
      this.tool === "pen" ||
      isConstructionTool(this.tool)
    ) {
      const active: FabricObject[] = [];
      for (const id of this.selectedIds) {
        const object = this.objects.get(id);
        const shape = findShape(this.document, id);
        if (object !== undefined && shape !== undefined) {
          this.configureObject(shape, object);
        }
        let selectable = this.tool === "select" || isConstructionTool(this.tool);
        if (shape !== undefined && (shape.kind === "curve" || shape.kind === "path")) {
          selectable = true;
        }
        if (object !== undefined && object.visible && selectable) {
          active.push(object);
        }
      }
      if (active.length === 1) {
        this.fabric.setActiveObject(active[0]);
      } else if (active.length > 1) {
        const selection = new ActiveSelection(active, {
          canvas: this.fabric,
          hasBorders: false,
          hasControls: false,
          lockSkewingX: true,
          lockSkewingY: true,
          lockScalingFlip: true
        });
        this.fabric.setActiveObject(selection);
      }
    }
    this.configureSelection();
    this.rebuilding = wasRebuilding;
  }

  /** 框选、Shift 和对象列表的多选共用相同约束 */
  private configureSelection(): void {
    const selection = this.fabric.getActiveObject();
    if (!(selection instanceof ActiveSelection)) {
      return;
    }
    let fixed = false;
    for (const shape of this.getSelectedShapes()) {
      if (this.settings.readOnly || shape.locked) {
        fixed = true;
      }
    }
    // 多选时关闭每个对象的默认外框，由画布反馈层沿真实轮廓标记
    for (const object of this.fabric.getActiveObjects()) {
      object.set({ hasBorders: false, hasControls: false });
    }
    selection.set({
      hasBorders: false,
      lockMovementX: fixed,
      lockMovementY: fixed,
      lockScalingX: fixed,
      lockScalingY: fixed,
      lockRotation: fixed,
      lockSkewingX: true,
      lockSkewingY: true,
      lockScalingFlip: true,
      hasControls: false
    });
  }

  /** 判断图形是否由可拖动的几何点控制 */
  private hasFigureControlPoints(shape: Shape): boolean {
    if (isFigureRelation(shape.relation.kind)) {
      return true;
    }
    return (
      shape.kind === "line" &&
      shape.relation.kind === "segment" &&
      shape.relation.sources.length === 2
    );
  }

  /** 按图形本次位移同步控制点，保留点与图形之间的构造关系 */
  private moveFigureControlPoints(shape: Shape, center: Point): void {
    const original = this.originals.get(shape.id);
    const initialCenter = this.initialCenters.get(shape.id);
    if (original === undefined || initialCenter === undefined) {
      return;
    }
    const offsetX = center.x - initialCenter.x;
    const offsetY = center.y - initialCenter.y;
    const movingPoints: Shape[] = [];
    for (const sourceId of shape.relation.sources) {
      const controlPoint = findShape(this.document, sourceId);
      const originalPoint = this.originals.get(sourceId);
      if (
        controlPoint === undefined ||
        controlPoint.kind !== "point" ||
        originalPoint === undefined ||
        originalPoint.kind !== "point"
      ) {
        continue;
      }
      const position = {
        x: originalPoint.x + offsetX,
        y: originalPoint.y + offsetY
      };
      if (controlPoint.relation.kind === "point-on-outline") {
        slideAttachedPoint(this.document, controlPoint, position, this.viewBounds());
      } else if (controlPoint.relation.kind === "none" && !controlPoint.locked) {
        controlPoint.x = position.x;
        controlPoint.y = position.y;
      }
      // 组内对象的位置由 Fabric 管理，拖动期间改用反馈层显示最新点位
      const controlObject = this.objects.get(controlPoint.id);
      if (controlObject !== undefined) {
        controlObject.visible = false;
      }
      movingPoints.push(controlPoint);
    }
    this.feedback.setMovingControlPoints(movingPoints);
  }

  /** 同步全局位置和缩放比例，多选时不能直接读取组内的局部坐标 */
  private syncObject(object: FabricObject): void {
    const id = this.ids.get(object);
    if (id === undefined) {
      return;
    }
    const shape = findShape(this.document, id);
    if (shape === undefined || shape.locked || this.settings.readOnly) {
      return;
    }
    if (shape.kind === "function") {
      return;
    }
    const center = object.getCenterPoint();
    if (this.hasFigureControlPoints(shape)) {
      this.moveFigureControlPoints(shape, center);
      return;
    }
    if (shape.relation.kind === "point-on-outline") {
      return;
    }
    const attachedLabel = shape.relation.kind === "label";
    if (isDependent(shape) && !attachedLabel) {
      shape.relation = { kind: "none", sources: [] };
    }
    if (shape.kind === "line" && shape.lineType !== "segment") {
      const original = this.originals.get(id);
      const initial = this.initialCenters.get(id);
      if (original !== undefined && initial !== undefined) {
        shape.x = original.x + center.x - initial.x;
        shape.y = original.y + center.y - initial.y;
      }
      return;
    }
    if (object instanceof Path && usesArrowPath(shape)) {
      const radians = (object.getTotalAngle() * Math.PI) / 180;
      center.x =
        center.x -
        object.pathOffset.x * object.scaleX * Math.cos(radians) +
        object.pathOffset.y * object.scaleY * Math.sin(radians);
      center.y =
        center.y -
        object.pathOffset.x * object.scaleX * Math.sin(radians) -
        object.pathOffset.y * object.scaleY * Math.cos(radians);
    }
    const scale = object.getObjectScaling();
    const original = this.originals.get(id);
    const initialScale = this.initialScales.get(id);
    if (original === undefined || initialScale === undefined) {
      return;
    }
    let width = (original.width * scale.x) / initialScale.x;
    let height = (original.height * scale.y) / initialScale.y;
    if (shape.kind === "point") {
      width = 0;
      height = 0;
    }
    if (object instanceof Textbox) {
      width = object.width * scale.x;
      height = object.height * scale.y;
    }
    if (object instanceof Path && (shape.kind === "curve" || shape.kind === "path")) {
      width = object.width * scale.x;
      height = object.height * scale.y;
    }
    // 来源和标签一起拖动时，只移动来源，避免把位移再加到标签上
    if (!attachedLabel || !this.selectedIds.includes(shape.relation.sources[0])) {
      const offsetX = center.x - width / 2 - shape.x;
      const offsetY = center.y - height / 2 - shape.y;
      moveShape(shape, offsetX, offsetY);
    }
    resizeShape(shape, width, height);
    shape.rotation = object.getTotalAngle();
    if (object instanceof Textbox) {
      shape.width = object.width * scale.x;
      shape.text = object.text;
      if (shape.textDirection === "vertical") {
        shape.text = object.text.replace(/\n/g, "");
      }
      shape.fontSize = Math.min(
        MAX_FONT_SIZE,
        Math.max(MIN_FONT_SIZE, (original.fontSize * scale.y) / initialScale.y)
      );
      shape.height = object.getScaledHeight();
    }
    if (object instanceof Path && (shape.kind === "curve" || shape.kind === "path")) {
      shape.path = serializePath(object);
      shape.width = object.width * scale.x;
      shape.height = object.height * scale.y;
      if (shape.pathNodes !== undefined) {
        const flags: boolean[] = [];
        for (const node of shape.pathNodes) {
          flags.push(node.smooth);
        }
        const rawNodes = shape.pathNodes;
        delete shape.pathNodes;
        const reparsed = getSceneNodes(shape);
        if (reparsed.nodes.length === flags.length) {
          for (let index = 0; index < reparsed.nodes.length; index = index + 1) {
            reparsed.nodes[index].smooth = flags[index];
          }
          applySceneNodesToShape(shape, reparsed.nodes, reparsed.closed);
        } else {
          shape.pathNodes = rawNodes;
        }
      }
    }
  }

  /** 拖动过程中更新关系，不替换正在被库操作的对象 */
  private handleTransforming(): void {
    this.transforming = true;
    this.clearHover();
    for (const object of this.fabric.getActiveObjects()) {
      this.syncObject(object);
    }
    this.refreshRelationships();
    this.callbacks.viewChanged();
    this.fabric.renderAll();
  }

  /** 拖动时按对象类型吸附，文本框和包含文本框的选区自由移动 */
  private handleMoving(event: { target: FabricObject; e: TPointerEvent }): void {
    const center = event.target.getCenterPoint();
    const id = this.ids.get(event.target);
    const shape = findShape(this.document, id || "");
    if (shape !== undefined && shape.relation.kind === "point-on-outline") {
      slideAttachedPoint(this.document, shape, center, this.viewBounds());
      this.handleTransforming();
      return;
    }
    const free = shape !== undefined && shape.kind === "point" && this.freePoint(event.e);
    if (this.settings.snap && !free && this.canSnapMovingObject(event.target)) {
      let position = {
        x: Math.round(center.x / GRID_SIZE) * GRID_SIZE,
        y: Math.round(center.y / GRID_SIZE) * GRID_SIZE
      };
      if (shape !== undefined && shape.kind === "point") {
        position = this.snapPoint(center, shape.id);
      }
      const snapped = new Point(position.x, position.y);
      event.target.setXY(snapped, "center", "center");
      event.target.setCoords();
    }
    this.handleTransforming();
  }

  /** 选区里有文本框时整组自由移动，保留各对象之间的距离 */
  private canSnapMovingObject(object: FabricObject): boolean {
    if (object instanceof Textbox) {
      return false;
    }
    if (object instanceof ActiveSelection) {
      for (const member of object.getObjects()) {
        if (member instanceof Textbox) {
          return false;
        }
      }
    }
    return true;
  }

  /** 完成变换后恢复统一尺寸表示，只记录一次操作历史 */
  private handleModified(event: { action?: string }): void {
    if (this.rebuilding || this.settings.readOnly) {
      return;
    }
    const endpoint = event.action === "endpoint";
    if (!endpoint) {
      for (const object of this.fabric.getActiveObjects()) {
        this.syncObject(object);
      }
    }
    // 库需要先结束当前变换，再重建对象，否则清空选区会重复触发完成事件
    this.modificationPending = true;
    queueMicrotask(this.finishModification.bind(this));
  }

  /** 等待库完成事件收尾后重建画面，并提交本次操作 */
  private finishModification(): void {
    if (!this.modificationPending) {
      return;
    }
    this.modificationPending = false;
    this.transforming = false;
    this.render();
    this.callbacks.changed();
  }

  /** 播放或结束所选附着点的运动，返回当前播放状态 */
  togglePointPlayback(id: string): boolean {
    if (this.pointPlayback !== null) {
      const samePoint = this.pointPlayback.point.id === id;
      this.stopPointPlayback();
      if (samePoint) {
        return false;
      }
    }
    const original = findShape(this.document, id);
    const object = this.objects.get(id);
    if (original === undefined || object === undefined || !object.visible) {
      return false;
    }
    const source = findShape(this.document, original.relation.sources[0]);
    if (source === undefined) {
      return false;
    }
    const motion = createPointMotion(original, source, this.viewBounds());
    if (motion === undefined) {
      return false;
    }
    const preview = structuredClone(this.document);
    const point = findShape(preview, id);
    if (point === undefined) {
      return false;
    }
    const frame = window.requestAnimationFrame(this.playPointFrame.bind(this));
    this.pointPlayback = {
      document: preview,
      point: point,
      motion: motion,
      started: performance.now(),
      frame: frame
    };
    return true;
  }

  /** 查询当前播放的动点，供属性面板显示按钮状态 */
  playingPointId(): string {
    if (this.pointPlayback === null) {
      return "";
    }
    return this.pointPlayback.point.id;
  }

  /** 每帧沿来源调整参数，再按原有依赖顺序重算图形 */
  private playPointFrame(time: number): void {
    const playback = this.pointPlayback;
    if (playback === null) {
      return;
    }
    const elapsed = Math.max(0, time - playback.started);
    playback.point.relation.outlinePosition = pointMotionPosition(playback.motion, elapsed);
    this.refreshRelationships(playback.document);
    playback.frame = window.requestAnimationFrame(this.playPointFrame.bind(this));
  }

  /** 结束运动演示并恢复保存时的点位置 */
  private stopPointPlayback(): boolean {
    if (this.pointPlayback === null) {
      return false;
    }
    window.cancelAnimationFrame(this.pointPlayback.frame);
    this.pointPlayback = null;
    this.refreshRelationships();
    return true;
  }

  /** 原生文本编辑结束后保存文字，编辑期间不重建输入对象 */
  private handleTextExited(event: { target: FabricObject }): void {
    if (this.rebuilding) {
      return;
    }
    this.syncObject(event.target);
    this.modificationPending = true;
    queueMicrotask(this.finishModification.bind(this));
  }

  /** 重新计算构造与标签，退化的交点立即隐藏，恢复有效后再次显示 */
  private refreshRelationships(document: BoardDocument = this.document): void {
    const invalid = updateRelations(document);
    const locked: LockedObject[] = [];
    const bounds = this.viewBounds();
    for (const shape of document.shapes) {
      const object = this.objects.get(shape.id);
      if (object !== undefined && (isDependent(shape) || shape.textPathId !== undefined)) {
        object.visible = !shape.hidden && !invalid.has(shape.id);
        if (object.visible) {
          updateFabricGeometry(object, shape, bounds, document.shapes);
          this.sizePointObject(object, shape);
        }
      }
      if (object !== undefined && shape.locked) {
        locked.push({ object: object, shape: shape });
      }
      const label = this.labels.get(shape.id);
      if (label !== undefined) {
        const replacement = createFabricLabel(shape);
        label.visible = !shape.hidden && !invalid.has(shape.id);
        if (replacement !== null) {
          label.set({
            left: replacement.left,
            top: replacement.top,
            angle: replacement.angle,
            text: replacement.text,
            width: replacement.width
          });
          label.setCoords();
          replacement.dispose();
        }
      }
    }
    this.feedback.setLocked(locked);
    this.fabric.requestRenderAll();
  }

  /** 锁定对象和构造对象仍可选择，但不能通过控制点破坏关系 */
  private configureObject(shape: Shape, object: FabricObject): void {
    const fixed =
      this.settings.readOnly ||
      isConstructionTool(this.tool) ||
      shape.locked ||
      shape.kind === "function";
    const stretchable =
      !this.settings.readOnly && this.tool === "select" && isConstructionLine(shape);
    let hasControls = (!fixed || stretchable) && shape.kind !== "point";
    // 控制点负责调整关联图形，关闭外框手柄避免鼠标抓错目标
    if (isFigureRelation(shape.relation.kind)) {
      hasControls = false;
    }
    object.set({
      selectable: this.tool === "select",
      evented: true,
      lockMovementX: fixed,
      lockMovementY: fixed,
      lockRotation: fixed || shape.kind === "point",
      lockScalingX: fixed || shape.kind === "point",
      lockScalingY: fixed || shape.kind === "point",
      lockSkewingX: true,
      lockSkewingY: true,
      hasBorders: false,
      hasControls: hasControls,
      hoverCursor: "crosshair",
      moveCursor: "crosshair"
    });
    if (isLine(shape)) {
      const controls = new LineControls(
        shape,
        this.isSnapEnabled.bind(this),
        this.handleEndpointChanged.bind(this),
        this.canEdit.bind(this),
        this.snapPoint.bind(this),
        this.viewBounds.bind(this)
      );
      controls.install(object);
    }
    if (object instanceof Path && (shape.kind === "curve" || shape.kind === "path") && !fixed) {
      const controls = new PathControls(shape, this.snapPoint.bind(this));
      controls.install(object);
    }
    if (object instanceof Textbox) {
      // 组内文字通过对话框编辑，点击轮换选区时不会打断输入
      object.editable =
        !this.settings.readOnly &&
        !shape.locked &&
        shape.textDirection !== "vertical" &&
        shape.group === "";
    }
    if (this.tool === "select") {
      object.hoverCursor = "move";
      object.moveCursor = "move";
      if (fixed) {
        object.hoverCursor = "default";
        object.moveCursor = "not-allowed";
      }
    }
    if (this.tool === "hand" || this.spacePressed) {
      object.hoverCursor = "grab";
      object.moveCursor = "grabbing";
    }
  }

  /** 让端点控制器读取当前吸附开关，不复制一份状态 */
  private isSnapEnabled(): boolean {
    return this.settings.snap;
  }

  /** 控制器与快捷键共用只读状态，不另设一份编辑权限 */
  private canEdit(): boolean {
    return !this.settings.readOnly;
  }

  /** 端点拖动只更新关联预览，松开时统一保存历史 */
  private handleEndpointChanged(): void {
    this.transforming = true;
    this.refreshRelationships();
    this.fabric.renderAll();
  }

  /** 获取绘图指针的位置，文本框的起点和尺寸直接使用画布坐标 */
  private getPosition(event: TPointerEvent): BoardPoint {
    const position = this.fabric.getScenePoint(event);
    if (this.tool === "text" || this.tool === "vertical-text") {
      return position;
    }
    return this.snapPoint(position, "");
  }

  /** 绘制和端点编辑共用吸附规则，排除正在调整的对象 */
  private snapPoint(position: BoardPoint, excluded: string): BoardPoint {
    return snapPosition(
      this.document,
      position,
      this.settings.snap,
      this.viewport.zoom,
      excluded,
      this.settings.showAxes
    );
  }

  /** 计算新端点的实际位置，保留吸附到轮廓后需要的关系 */
  private draftSegmentPoint(position: BoardPoint, free: boolean): Shape {
    let snapped = position;
    if (!free) {
      snapped = this.snapPoint(position, "");
    }
    const point = createShape("point", snapped);
    if (!free) {
      this.attachPointAt(point, position);
    }
    return point;
  }

  /** 用当前绘图样式将新端点加入作品 */
  private addSegmentPoint(point: Shape): void {
    point.stroke = this.settings.stroke;
    point.fill = this.settings.fill;
    point.layer = this.document.shapes.length;
    this.document.shapes.push(point);
  }

  /** 建立无字母的控制点，并让它们成为图形可保存的来源 */
  private addFigureControlPoints(shape: Shape, plan: FigureControlPlan): boolean {
    const controlPoints: Shape[] = [];
    const newPoints: Shape[] = [];
    const minimumDistance = POINT_HIT_DISTANCE / this.viewport.zoom;
    for (const position of plan.positions) {
      let point = this.findNearbyPoint(position);
      if (point === undefined) {
        for (const pending of newPoints) {
          const distance = Math.hypot(pending.x - position.x, pending.y - position.y);
          if (distance <= minimumDistance) {
            point = pending;
          }
        }
      }
      if (point === undefined) {
        point = this.draftSegmentPoint(position, false);
        point.stroke = this.settings.stroke;
        point.fill = this.settings.fill;
        point.name = "控制点";
        point.text = "";
        newPoints.push(point);
      }
      if (controlPoints.includes(point)) {
        return false;
      }
      controlPoints.push(point);
    }
    if (this.document.shapes.length + newPoints.length + 1 > MAX_SHAPES) {
      return false;
    }
    let pointIndex = 0;
    for (const point of controlPoints) {
      if (point.layer <= shape.layer) {
        point.layer = shape.layer + pointIndex + 1;
      }
      pointIndex = pointIndex + 1;
    }
    // 控制点先保存，关系校验和撤销记录才能按依赖顺序处理
    for (const point of newPoints) {
      this.document.shapes.push(point);
    }
    const sourceIds: string[] = [];
    for (const point of controlPoints) {
      sourceIds.push(point.id);
    }
    shape.relation = { kind: plan.relation, sources: sourceIds };
    if (updateRelation(this.document, shape)) {
      return true;
    }
    while (newPoints.length > 0) {
      this.document.shapes.pop();
      newPoints.pop();
    }
    return false;
  }

  /** 只使用实际显示的对象作为来源，避免依附到已经退化的构造 */
  private attachPointAt(point: Shape, position: BoardPoint): void {
    const invisible = new Set<string>();
    for (const shape of this.document.shapes) {
      const object = this.objects.get(shape.id);
      if (object === undefined || !object.visible) {
        invisible.add(shape.id);
      }
    }
    attachNewPoint(
      this.document,
      point,
      position,
      this.viewport.zoom,
      this.viewBounds(),
      invisible
    );
  }

  /** 查找点击位置附近已有的可见几何点，不为普通绘图额外创建点 */
  private findNearbyPoint(position: BoardPoint): Shape | undefined {
    let nearest: Shape | undefined;
    let distance = POINT_HIT_DISTANCE / this.viewport.zoom;
    for (const shape of this.document.shapes) {
      const object = this.objects.get(shape.id);
      if (shape.kind !== "point" || shape.hidden || shape.opacity === 0) {
        continue;
      }
      if (object === undefined || !object.visible) {
        continue;
      }
      const current = Math.hypot(shape.x - position.x, shape.y - position.y);
      if (current <= distance) {
        nearest = shape;
        distance = current;
      }
    }
    return nearest;
  }

  /** 线条两端都点到已有几何点时，记录点的编号而不改变点本身 */
  private bindLineToPoints(gesture: DrawingGesture, shape: Shape, end: Shape | undefined): void {
    const start = gesture.startPointId;
    if (start === undefined || end === undefined || start === end.id) {
      return;
    }
    shape.relation = { kind: "segment", sources: [start, end.id] };
    shape.locked = true;
  }

  /** 两次点击确定来源点，完成后可继续创建下一条直线 */
  private placeSegmentPoint(event: TPointerEvent): void {
    const position = this.fabric.getScenePoint(event);
    const first = findShape(this.document, this.segmentStart);
    const existing = this.findNearbyPoint(position);
    let point = existing;
    if (point === undefined) {
      point = this.draftSegmentPoint(position, this.freePoint(event));
    }
    if (first !== undefined && this.sameConstructionPoint(first, point)) {
      return;
    }
    // 只为这次新增的点和直线预留位置，确保可以一起写入作品
    let requiredSlots = 0;
    if (existing === undefined) {
      requiredSlots = requiredSlots + 1;
    }
    if (first !== undefined) {
      requiredSlots = requiredSlots + 1;
    }
    if (this.document.shapes.length + requiredSlots > MAX_SHAPES) {
      this.callbacks.notify("对象数量已达上限");
      return;
    }
    if (existing === undefined) {
      this.addSegmentPoint(point);
    }
    if (first === undefined) {
      // 新直线可以连接构造点，不解除该点原有的来源关系
      this.segmentStart = point.id;
      this.selectedIds = [point.id];
    } else {
      const line = constructShape(this.document, [first, point], "segment");
      this.selectedIds = [line.id];
      this.segmentStart = "";
      this.callbacks.notify("已创建两点直线");
    }
    this.render();
    this.updateConstructionFeedback();
    this.callbacks.changed();
  }

  /** 重合的两个点无法确定直线方向，预览和落笔都跳过这种组合 */
  private sameConstructionPoint(first: BoardPoint, second: BoardPoint): boolean {
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    return distance < SAME_POINT_DISTANCE;
  }

  /** 根据点击位置挑选几何来源，文字标签不会代替底下的点或线 */
  private placeConstructionSource(event: TPointerEvent): void {
    if (!isConstructionTool(this.tool)) {
      return;
    }
    const candidate = this.findConstructionPick(this.tool, event);
    if (candidate === undefined) {
      return;
    }
    this.constructionPicks.push(candidate);
    if (this.constructionPicks.length >= constructionSourceCount(this.tool)) {
      this.completeConstructionPicks(this.tool);
      return;
    }
    this.selectedIds = [];
    if (candidate.edge === undefined) {
      this.selectedIds.push(candidate.shape.id);
    }
    this.updateConstructionFeedback();
    this.finishSelection();
  }

  /** 按指针到描边的距离选择来源，距离相同时保留最上层的图形 */
  private findConstructionPick(
    kind: ConstructionTool,
    event: TPointerEvent
  ): ConstructionPick | undefined {
    const position = this.fabric.getScenePoint(event);
    const selected: Shape[] = [];
    for (const pick of this.constructionPicks) {
      selected.push(pick.shape);
    }
    let nearest: ConstructionPick | undefined;
    let minimum = Infinity;
    const shapes = new Map<string, Shape>();
    for (const shape of this.document.shapes) {
      shapes.set(shape.id, shape);
    }
    const objects = this.fabric.getObjects();
    for (let index = objects.length - 1; index >= 0; index = index - 1) {
      const object = objects[index];
      const id = this.ids.get(object);
      if (id === undefined || !object.visible || object.opacity === 0) {
        continue;
      }
      const candidate = shapes.get(id);
      if (candidate === undefined) {
        continue;
      }
      const padding = EDGE_HIT_DISTANCE / this.viewport.zoom + candidate.strokeWidth / 2;
      if (candidate.kind !== "point" && !this.isNearConstructionBounds(object, position, padding)) {
        continue;
      }
      const pick = this.closestConstructionPick(
        kind,
        selected,
        candidate,
        position,
        padding,
        minimum
      );
      if (pick === undefined) {
        continue;
      }
      nearest = pick.source;
      minimum = pick.distance;
    }
    return nearest;
  }

  /** 先排除离指针较远的对象，避免每次移动都解析全部 SVG 路径 */
  private isNearConstructionBounds(
    object: FabricObject,
    position: BoardPoint,
    padding: number
  ): boolean {
    const bounds = object.getBoundingRect();
    return (
      position.x >= bounds.left - padding &&
      position.x <= bounds.left + bounds.width + padding &&
      position.y >= bounds.top - padding &&
      position.y <= bounds.top + bounds.height + padding
    );
  }

  /** 查找单个图形上最近的可选点或直边，已选边不参与比较 */
  private closestConstructionPick(
    kind: ConstructionTool,
    selected: Shape[],
    candidate: Shape,
    position: BoardPoint,
    padding: number,
    minimum: number
  ): { source: ConstructionPick; distance: number } | undefined {
    if (candidate.kind === "point") {
      if (!acceptsConstructionSource(kind, selected, candidate)) {
        return undefined;
      }
      const gap = Math.hypot(candidate.x - position.x, candidate.y - position.y);
      const radius = Math.max(candidate.pointRadius, POINT_HIT_DISTANCE / this.viewport.zoom);
      if (gap <= radius && gap < minimum) {
        const source = { shape: candidate, edgeIndex: undefined, edge: undefined };
        return { source: source, distance: gap };
      }
      return undefined;
    }
    if (candidate.kind === "line") {
      if (!acceptsConstructionSource(kind, selected, candidate)) {
        return undefined;
      }
      const line = this.visibleConstructionLine(candidate);
      const gap = outlineEdgeDistance(line, position);
      if (gap <= padding && gap < minimum) {
        const source = { shape: candidate, edgeIndex: undefined, edge: undefined };
        return { source: source, distance: gap };
      }
      return undefined;
    }
    if (kind === "segment") {
      return undefined;
    }
    if (kind === "parallel" || kind === "perpendicular") {
      if (selected.length > 0 && selected[0].kind === "line") {
        return undefined;
      }
    }
    const edges = straightOutlineEdges(candidate);
    let nearest: { source: ConstructionPick; distance: number } | undefined;
    for (let index = 0; index < edges.length; index = index + 1) {
      if (this.isPickedEdge(candidate.id, index)) {
        continue;
      }
      const edge = edges[index];
      const gap = outlineEdgeDistance(edge, position);
      if (gap <= padding && gap < minimum) {
        const shape = lineFromOutlineEdge(candidate, edge);
        const source = { shape: shape, edgeIndex: index, edge: edge };
        nearest = { source: source, distance: gap };
        minimum = gap;
      }
    }
    return nearest;
  }

  /** 同一图形的不同边可同时选择，但同一条边只选一次 */
  private isPickedEdge(id: string, index: number): boolean {
    for (const pick of this.constructionPicks) {
      if (pick.shape.id === id && pick.edgeIndex === index) {
        return true;
      }
    }
    return false;
  }

  /** 直线和射线的预览只画到屏幕边缘，范围与正式对象相同 */
  private visibleConstructionLine(shape: Shape): OutlineEdge {
    const points = extendedLinePoints(shape, this.viewBounds());
    return { start: points[0], end: points[1] };
  }

  /** 直边优先使用原始边，点的圆环随缩放调整但始终留出间隙 */
  private constructionMark(pick: ConstructionPick): ConstructionMark {
    if (pick.edge !== undefined) {
      return pick.edge;
    }
    return this.pointConstructionMark(pick.shape);
  }

  /** 把选中来源、悬停来源和待生成结果交给画布提示层 */
  private updateConstructionFeedback(hover?: ConstructionPick, previews: Shape[] = []): void {
    const sources: ConstructionMark[] = [];
    for (const pick of this.constructionPicks) {
      sources.push(this.constructionMark(pick));
    }
    const first = findShape(this.document, this.segmentStart);
    if (first !== undefined) {
      sources.push(this.constructionMark({ shape: first, edgeIndex: undefined, edge: undefined }));
    }
    let next: ConstructionMark | undefined;
    if (hover !== undefined) {
      next = this.constructionMark(hover);
    }
    const results: ConstructionMark[] = [];
    for (const preview of previews) {
      const mark = this.constructionMark({ shape: preview, edgeIndex: undefined, edge: undefined });
      results.push(mark);
    }
    this.feedback.setConstruction(sources, next, results);
  }

  /** 预览和提交共用来源转换，临时边线的编号对应原图上的边 */
  private constructionSources(picks: ConstructionPick[]): {
    shapes: Shape[];
    edges: Map<Shape, number>;
  } {
    const sources: Shape[] = [];
    const edges = new Map<Shape, number>();
    for (const pick of picks) {
      sources.push(pick.shape);
      if (pick.edgeIndex !== undefined) {
        edges.set(pick.shape, pick.edgeIndex);
      }
    }
    return { shapes: sources, edges: edges };
  }

  /** 预览还差最后一个来源的构造，整图补选时每条已选边都参与计算 */
  private previewConstruction(kind: ConstructionTool, event: TPointerEvent): void {
    if (isPointConstructionTool(kind)) {
      const next = this.resolveConstructionPoint(event);
      if (!this.hasPointConstructionSource(next.id)) {
        this.updatePointConstructionFeedback(kind, next);
      } else {
        this.updatePointConstructionFeedback(kind);
      }
      return;
    }
    if (kind === "segment") {
      this.previewSegment(event);
      return;
    }
    const hover = this.findConstructionPick(kind, event);
    if (hover === undefined) {
      this.updateConstructionFeedback(hover);
      return;
    }
    const previews: Shape[] = [];
    if (constructionSourceCount(kind) === 1) {
      this.addConstructionPreview([hover], kind, previews);
    } else {
      for (const pick of this.constructionPicks) {
        this.addConstructionPreview([pick, hover], kind, previews);
      }
    }
    this.updateConstructionFeedback(hover, previews);
  }

  /** 用正式构造的公式和边号算出草稿，不写入作品或撤销记录 */
  private addConstructionPreview(
    picks: ConstructionPick[],
    kind: ConstructionTool,
    previews: Shape[]
  ): void {
    const sources = this.constructionSources(picks);
    const preview = prepareConstruction(this.document, sources.shapes, kind, sources.edges);
    if (!updateRelation(this.document, preview)) {
      return;
    }
    if (Math.abs(preview.x) > MAX_COORDINATE || Math.abs(preview.y) > MAX_COORDINATE) {
      return;
    }
    if (kind === "intersection") {
      for (const shape of this.document.shapes) {
        if (shape.kind !== "point") {
          continue;
        }
        const distance = Math.hypot(shape.x - preview.x, shape.y - preview.y);
        const object = this.objects.get(shape.id);
        const visible = object !== undefined && object.visible;
        if (distance <= SAME_POINT_DISTANCE && (shape.hidden || visible)) {
          return;
        }
      }
    }
    previews.push(preview);
  }

  /** 检查本次落点是否临时跳过吸附，不改作品的吸附设置 */
  private freePoint(event: TPointerEvent): boolean {
    return event instanceof MouseEvent && event.altKey;
  }

  /** 从第一个点向待落点预览直线，空白处也显示吸附后的实际位置 */
  private previewSegment(event: TPointerEvent): void {
    const position = this.fabric.getScenePoint(event);
    const candidate = this.findNearbyPoint(position);
    const first = findShape(this.document, this.segmentStart);
    let hover: ConstructionPick | undefined;
    if (candidate !== undefined) {
      hover = { shape: candidate, edgeIndex: undefined, edge: undefined };
    }
    if (first === undefined) {
      this.updateConstructionFeedback(hover);
      return;
    }
    let end = candidate;
    if (end === undefined) {
      end = this.draftSegmentPoint(position, this.freePoint(event));
      hover = { shape: end, edgeIndex: undefined, edge: undefined };
    }
    if (this.sameConstructionPoint(first, end)) {
      this.updateConstructionFeedback();
      return;
    }
    // 空白处的预览点还没有加入作品，直接使用它的坐标确定方向
    const line = lineFromOutlineEdge(first, { start: first, end: end });
    line.lineType = "straight";
    this.updateConstructionFeedback(hover, [line]);
  }

  /** 收齐来源后只提交一次构造，边号随来源编号一起保存 */
  private completeConstructionPicks(kind: ConstructionTool): void {
    const sources = this.constructionSources(this.constructionPicks);
    this.constructionPicks = [];
    this.updateConstructionFeedback();
    this.finishConstruction(sources.shapes, kind, sources.edges);
  }

  /** 完成点选构造，重复交点不写入作品或撤销历史 */
  private finishConstruction(
    sources: Shape[],
    kind: ConstructionTool,
    edges: ReadonlyMap<Shape, number>
  ): void {
    try {
      const result = constructSelection(this.document, sources, kind, edges);
      if (result.created.length > 0) {
        this.selectedIds = [];
        for (const shape of result.created) {
          this.selectedIds.push(shape.id);
        }
        this.render();
        this.callbacks.changed();
      } else {
        this.restoreSelection();
        this.fabric.requestRenderAll();
        this.callbacks.selected();
      }
      this.callbacks.constructed(result);
    } catch (error) {
      if (error instanceof Error) {
        this.callbacks.notify(error.message);
      }
    }
  }

  /** 开始绘图或平移，选择工具的操作全部交给库 */
  private handlePointerDown(event: TPointerEventInfo<TPointerEvent>): void {
    this.clearHover();
    this.fabric.upperCanvasEl.focus({ preventScroll: true });
    if (event.e instanceof MouseEvent && event.e.button !== 0) {
      return;
    }
    if (this.gesture !== null) {
      if (this.waitingForClick) {
        this.finishingClick = true;
      }
      return;
    }
    const screen = this.fabric.getViewportPoint(event.e);
    if (this.tool === "hand" || this.spacePressed) {
      this.gesture = {
        start: this.fabric.getScenePoint(event.e),
        screen: screen,
        view: { x: this.viewport.x, y: this.viewport.y },
        shape: null,
        selection: this.selectedIds.slice()
      };
      this.fabric.setCursor("grabbing");
      return;
    }
    if (this.tool === "select" || this.tool === "pencil") {
      return;
    }
    if (this.tool === "coordinate-point" || this.tool === "function" || this.tool === "fit") {
      return;
    }
    if (isConstructionTool(this.tool) || this.tool === "name-label") {
      this.toolClick = { tool: this.tool, screen: screen };
      return;
    }
    if (
      this.tool === "curve" &&
      event.target instanceof Path &&
      this.fabric.getActiveObject() === event.target
    ) {
      return;
    }
    if (this.document.shapes.length >= MAX_SHAPES) {
      this.callbacks.notify("对象数量已达上限");
      return;
    }
    if (this.tool === "custom-polygon") {
      this.polygonPress = screen;
      return;
    }
    if (this.tool === "pen") {
      this.startPenNode(event.e);
      return;
    }
    let kind = this.tool;
    if (kind === "vertical-text") {
      kind = "text";
    }
    if (kind === "square") {
      kind = "rect";
    }
    if (kind === "circle") {
      kind = "ellipse";
    }
    if (kind === "ray" || kind === "straight") {
      kind = "line";
    }
    let start = this.getPosition(event.e);
    let startPointId: string | undefined;
    if (usesFigureControlPoints(this.tool) || kind === "arrow") {
      const position = this.fabric.getScenePoint(event.e);
      const point = this.findNearbyPoint(position);
      if (point !== undefined) {
        start = { x: point.x, y: point.y };
        startPointId = point.id;
      }
    }
    const shape = createShape(kind, start);
    if (this.tool === "ray" || this.tool === "straight") {
      shape.lineType = this.tool;
      shape.name = "直线";
      if (this.tool === "ray") {
        shape.name = "射线";
      }
    }
    shape.stroke = this.settings.stroke;
    shape.fill = this.settings.fill;
    shape.layer = this.document.shapes.length;
    shape.sides = this.settings.polygonSides;
    if (shape.kind === "text") {
      shape.text = "文字";
      if (this.tool === "vertical-text") {
        shape.textDirection = "vertical";
      }
    }
    if (shape.kind === "point") {
      const position = this.fabric.getScenePoint(event.e);
      if (this.freePoint(event.e)) {
        shape.x = position.x;
        shape.y = position.y;
      } else {
        this.attachPointAt(shape, position);
      }
    }
    if (shape.kind === "connector") {
      let id = "";
      if (event.target !== undefined) {
        id = this.ids.get(event.target) || "";
      }
      const source = findShape(this.document, id);
      if (source !== undefined && isNode(source)) {
        shape.relation = { kind: "connector", sources: [id] };
      }
    }
    this.gesture = {
      start: start,
      screen: screen,
      view: { x: 0, y: 0 },
      shape: shape,
      selection: this.selectedIds.slice(),
      startPointId: startPointId
    };
    this.drawPreview();
  }

  /** 更新绘图预览，Shift 保持矩形和椭圆等宽高 */
  private handlePointerMove(event: TPointerEventInfo<TPointerEvent>): void {
    const gesture = this.gesture;
    if (gesture === null) {
      if (isConstructionTool(this.tool) && !this.spacePressed) {
        this.previewConstruction(this.tool, event.e);
        return;
      }
      if (this.tool === "custom-polygon" && this.customVertices.length > 0 && !this.spacePressed) {
        this.previewPolygon(event.e);
        return;
      }
      if (this.tool === "pen" && !this.spacePressed) {
        this.movePenPreview(event.e);
        return;
      }
      this.updateHover(event.target);
      return;
    }
    const shape = gesture.shape;
    if (shape === null) {
      const screen = this.fabric.getViewportPoint(event.e);
      this.viewport.x = gesture.view.x + screen.x - gesture.screen.x;
      this.viewport.y = gesture.view.y + screen.y - gesture.screen.y;
      this.applyViewport(true);
      return;
    }
    this.updateDrawingSize(gesture, shape, event.e);
    this.drawPreview();
  }

  /** 更新预览或最终尺寸，并返回指针实际命中的线条终点 */
  private updateDrawingSize(
    gesture: DrawingGesture,
    shape: Shape,
    event: TPointerEvent
  ): Shape | undefined {
    if (shape.kind === "point") {
      const screen = this.fabric.getViewportPoint(event);
      const distance = Math.hypot(screen.x - gesture.screen.x, screen.y - gesture.screen.y);
      // 吸附只决定圆心，鼠标移动量决定半径，轻点保留默认大小
      shape.pointRadius = DEFAULT_POINT_RADIUS;
      if (distance >= CLICK_DISTANCE) {
        const radius = distance / this.viewport.zoom;
        shape.pointRadius = Math.min(MAX_POINT_RADIUS, Math.max(MIN_POINT_RADIUS, radius));
      }
      return undefined;
    }
    let position = this.getPosition(event);
    let endpoint: Shape | undefined;
    if (gesture.startPointId !== undefined || usesFigureControlPoints(this.tool)) {
      const pointer = this.fabric.getScenePoint(event);
      endpoint = this.findNearbyPoint(pointer);
      if (endpoint !== undefined && endpoint.id !== gesture.startPointId) {
        position = endpoint;
      }
    }
    shape.width = position.x - gesture.start.x;
    shape.height = position.y - gesture.start.y;
    if (this.tool === "circle") {
      const radius = Math.hypot(shape.width, shape.height);
      shape.x = gesture.start.x - radius;
      shape.y = gesture.start.y - radius;
      shape.width = radius * 2;
      shape.height = radius * 2;
    }
    if (shape.kind === "text") {
      const lines = Array.from(shape.text).length;
      let textHeight = Math.abs(shape.height);
      if (shape.textDirection === "vertical") {
        textHeight = textHeight / Math.max(1, lines);
      }
      shape.fontSize = Math.max(MIN_FONT_SIZE, Math.min(MAX_FONT_SIZE, textHeight / 1.2));
    }
    if ((event.shiftKey || this.tool === "square" || shape.kind === "polygon") && !isLine(shape)) {
      const size = Math.max(Math.abs(shape.width), Math.abs(shape.height));
      // 没有沿某个方向移动时，仍要给这一边保留完整尺寸
      const growsRight = shape.width >= 0;
      const growsDown = shape.height >= 0;
      shape.width = size;
      shape.height = size;
      if (!growsRight) {
        shape.width = -size;
      }
      if (!growsDown) {
        shape.height = -size;
      }
    }
    if (shape.kind === "polygon") {
      shape.points = regularPoints(shape.width, shape.height, shape.sides);
    }
    return endpoint;
  }

  /** 草稿只存在于手势中，预览不进入保存文件，也不重建已有图形 */
  private drawPreview(): void {
    const gesture = this.gesture;
    if (gesture === null || gesture.shape === null) {
      return;
    }
    const shape = gesture.shape;
    const previous = this.objects.get(shape.id);
    if (previous !== undefined) {
      this.fabric.remove(previous);
      previous.dispose();
    }
    const preview = createFabricShape(shape, this.viewBounds(), this.document.shapes);
    this.sizePointObject(preview, shape);
    preview.set({ selectable: false, evented: false, opacity: PREVIEW_OPACITY });
    this.fabric.add(preview);
    this.objects.set(shape.id, preview);
    this.fabric.requestRenderAll();
  }

  /** 将库生成的平滑画笔路径保存到模型 */
  private handlePathCreated(event: { path: Path }): void {
    if (this.settings.readOnly) {
      this.fabric.remove(event.path);
      return;
    }
    const object = event.path;
    const path = serializePath(object);
    if (path.length > MAX_PATH_LENGTH || this.document.shapes.length >= MAX_SHAPES) {
      this.fabric.remove(object);
      this.callbacks.notify("画笔内容超过上限，请缩短笔画");
      return;
    }
    const center = object.getCenterPoint();
    const shape = createShape("pencil", {
      x: center.x - object.width / 2,
      y: center.y - object.height / 2
    });
    shape.width = object.width;
    shape.height = object.height;
    shape.path = path;
    shape.stroke = this.settings.stroke;
    shape.fill = "none";
    shape.layer = this.document.shapes.length;
    smoothShapePath(shape);
    this.document.shapes.push(shape);
    this.selectedIds = [shape.id];
    this.modificationPending = true;
    queueMicrotask(this.finishModification.bind(this));
  }

  /** 完成绘制，连接两个节点的折线保留跟随关系 */
  private handlePointerUp(event: TPointerEventInfo<TPointerEvent>): void {
    if (this.pinching) {
      return;
    }
    if (event.e instanceof MouseEvent && event.e.button !== 0) {
      return;
    }
    if (this.penDragging) {
      this.penDragging = false;
      return;
    }
    if (this.polygonPress !== null) {
      const press = this.polygonPress;
      this.polygonPress = null;
      const pointer = this.fabric.getViewportPoint(event.e);
      if (Math.hypot(pointer.x - press.x, pointer.y - press.y) < CLICK_DISTANCE) {
        this.placePolygonVertex(event.e);
      }
      return;
    }
    const click = this.toolClick;
    this.toolClick = null;
    if (click !== null && click.tool === this.tool) {
      const pointer = this.fabric.getViewportPoint(event.e);
      const travel = Math.hypot(pointer.x - click.screen.x, pointer.y - click.screen.y);
      if (travel >= CLICK_DISTANCE) {
        return;
      }
      if (click.tool === "name-label") {
        this.placeNameLabel(event.e);
      } else if (isPointConstructionTool(click.tool)) {
        this.placePointConstructionSource(event.e);
      } else if (click.tool === "segment") {
        this.placeSegmentPoint(event.e);
      } else {
        this.placeConstructionSource(event.e);
      }
      return;
    }
    const gesture = this.gesture;
    if (gesture === null) {
      return;
    }
    const shape = gesture.shape;
    if (shape === null) {
      this.gesture = null;
      this.holdPanning = false;
      this.fabric.setCursor("grab");
      this.updateToolMode();
      queueMicrotask(this.restoreSelection.bind(this));
      return;
    }
    const pointer = this.fabric.getViewportPoint(event.e);
    const distance = Math.hypot(pointer.x - gesture.screen.x, pointer.y - gesture.screen.y);
    if (
      shape.kind !== "point" &&
      !this.finishingClick &&
      (this.waitingForClick || distance < CLICK_DISTANCE)
    ) {
      this.waitingForClick = true;
      return;
    }
    this.waitingForClick = false;
    this.finishingClick = false;
    const endpoint = this.updateDrawingSize(gesture, shape, event.e);
    if (shape.kind === "connector") {
      const hit = this.fabric.findTarget(event.e);
      let destination: Shape | undefined;
      if (hit.target !== undefined) {
        const id = this.ids.get(hit.target);
        if (id !== undefined) {
          destination = findShape(this.document, id);
        }
      }
      if (
        shape.relation.sources.length === 1 &&
        destination !== undefined &&
        isNode(destination) &&
        destination.id !== shape.relation.sources[0]
      ) {
        shape.relation.sources.push(destination.id);
        shape.layer = -1;
      } else {
        shape.relation = { kind: "none", sources: [] };
      }
    }
    if (shape.kind !== "point") {
      if (Math.hypot(shape.width, shape.height) < MIN_DRAWING_LENGTH) {
        this.cancelGesture();
        return;
      }
      if (!isLine(shape)) {
        const bounds = getBounds(shape);
        shape.x = bounds.x;
        shape.y = bounds.y;
        shape.width = Math.max(MIN_SHAPE_SIZE, bounds.width);
        shape.height = Math.max(MIN_SHAPE_SIZE, bounds.height);
      }
      if (shape.kind === "polygon") {
        shape.points = regularPoints(shape.width, shape.height, shape.sides);
        fitPolygon(shape);
      }
    }
    if (shape.kind === "curve") {
      const object = createFabricShape(shape);
      if (object instanceof Path) {
        const center = object.getCenterPoint();
        shape.path = serializePath(object);
        shape.width = object.width;
        shape.height = object.height;
        shape.x = center.x - object.width / 2;
        shape.y = center.y - object.height / 2;
      }
      object.dispose();
    }
    if (shape.kind === "text") {
      const object = createFabricShape(shape);
      shape.height = object.height;
      object.dispose();
    }
    const controlPlan = createFigureControlPlan(shape, this.tool);
    if (controlPlan !== undefined && !this.addFigureControlPoints(shape, controlPlan)) {
      this.cancelGesture();
      this.callbacks.notify("无法为图形创建控制点");
      return;
    }
    if (shape.kind === "arrow") {
      this.bindLineToPoints(gesture, shape, endpoint);
    }
    this.document.shapes.push(shape);
    this.selectedIds = [shape.id];
    this.gesture = null;
    this.modificationPending = true;
    queueMicrotask(this.finishDrawing.bind(this, shape.id));
  }

  /** 库结束鼠标事件后选中新对象，文字对象随后打开编辑框 */
  private finishDrawing(id: string): void {
    this.finishModification();
    const shape = findShape(this.document, id);
    if (shape !== undefined && shape.kind === "text") {
      this.callbacks.editText(id);
    }
  }

  /** 顶点足够时，指针靠近起点或吸附到起点都可以闭合 */
  private canClosePolygon(event: TPointerEvent, position: BoardPoint): boolean {
    if (this.customVertices.length < MIN_POLYGON_SIDES) {
      return false;
    }
    const first = this.customVertices[0];
    const raw = this.fabric.getScenePoint(event);
    const distance = Math.hypot(raw.x - first.x, raw.y - first.y);
    return (
      this.samePolygonVertex(first, position) ||
      distance * this.viewport.zoom <= POLYGON_CLOSE_DISTANCE
    );
  }

  /** 比较顶点是否落在同一处，避免双击和同一吸附位置产生重复顶点 */
  private samePolygonVertex(first: BoardPoint, second: BoardPoint): boolean {
    return Math.hypot(first.x - second.x, first.y - second.y) * this.viewport.zoom < CLICK_DISTANCE;
  }

  /** 预览点使用与正式落点相同的吸附和闭合规则 */
  private previewPolygon(event: TPointerEvent): void {
    let position = this.getPosition(event);
    const closing = this.canClosePolygon(event, position);
    if (closing) {
      position = this.customVertices[0];
    }
    this.feedback.setPolygon(this.customVertices, position, closing);
  }

  /** 松开鼠标后落点，点击起点闭合，重复点击同一位置不再添加顶点 */
  private placePolygonVertex(event: TPointerEvent): void {
    const position = this.getPosition(event);
    if (this.canClosePolygon(event, position)) {
      this.finishPolygon();
      return;
    }
    for (const vertex of this.customVertices) {
      if (this.samePolygonVertex(vertex, position)) {
        return;
      }
    }
    if (this.customVertices.length >= MAX_POLYGON_POINTS) {
      this.callbacks.notify("已达顶点上限，可点击起点闭合");
      return;
    }
    this.customVertices.push(position);
    this.feedback.setPolygon(this.customVertices, null, false);
  }

  /** 清除多边形草稿，不重建画布，也不修改作品 */
  private clearPolygon(): void {
    this.polygonPress = null;
    if (this.customVertices.length > 0) {
      this.customVertices = [];
      this.feedback.setPolygon(this.customVertices, null, false);
    }
  }

  /** 判断钢笔指针是否靠近起点，满足闭合条件 */
  private canClosePen(event: TPointerEvent, position: BoardPoint): boolean {
    if (this.penNodes.length < 2) {
      return false;
    }
    const first = this.penNodes[0];
    const raw = this.fabric.getScenePoint(event);
    const distance = Math.hypot(raw.x - first.x, raw.y - first.y);
    return (
      this.samePolygonVertex(first, position) ||
      distance * this.viewport.zoom <= POLYGON_CLOSE_DISTANCE
    );
  }

  /** 落下一个钢笔锚点；靠近起点时直接闭合生成路径 */
  private startPenNode(event: TPointerEvent): void {
    const position = this.getPosition(event);
    if (this.canClosePen(event, position)) {
      this.finishPen(true);
      return;
    }
    const last = this.penNodes[this.penNodes.length - 1];
    if (last !== undefined && this.samePolygonVertex(last, position)) {
      this.penDragging = true;
      return;
    }
    if (this.penNodes.length >= MAX_POLYGON_POINTS) {
      this.callbacks.notify("已达节点上限，可点击起点或双击完成路径");
      return;
    }
    this.penNodes.push(cornerNode(position));
    this.penDragging = true;
    this.feedback.setPenPreview(this.penNodes, null, false);
  }

  /** 按住拖动时拉出对称贝塞尔控制柄，松手移动时预览下一段路径 */
  private movePenPreview(event: TPointerEvent): void {
    if (this.penNodes.length === 0) {
      return;
    }
    const raw = this.fabric.getScenePoint(event);
    if (this.penDragging) {
      const current = this.penNodes[this.penNodes.length - 1];
      const dx = raw.x - current.x;
      const dy = raw.y - current.y;
      current.outX = raw.x;
      current.outY = raw.y;
      current.inX = current.x - dx;
      current.inY = current.y - dy;
      current.smooth = Math.hypot(dx, dy) * this.viewport.zoom >= CLICK_DISTANCE;
      this.feedback.setPenPreview(this.penNodes, null, false);
      return;
    }
    let position = this.getPosition(event);
    const closing = this.canClosePen(event, position);
    if (closing) {
      position = { x: this.penNodes[0].x, y: this.penNodes[0].y };
    }
    this.feedback.setPenPreview(this.penNodes, position, closing);
  }

  /** 清除钢笔草稿预览，不改变已保存作品 */
  private clearPen(): void {
    this.penDragging = false;
    if (this.penNodes.length > 0) {
      this.penNodes = [];
      this.feedback.setPenPreview(this.penNodes, null, false);
    }
  }

  /** 将钢笔草稿保存为可编辑路径对象，闭合路径默认带白色填充 */
  private finishPen(closed: boolean): boolean {
    if (this.penNodes.length < 2) {
      return false;
    }
    if (this.document.shapes.length >= MAX_SHAPES) {
      this.callbacks.notify("对象数量已达上限");
      this.clearPen();
      return false;
    }
    const shape = createShape("path", { x: 0, y: 0 });
    shape.name = "钢笔路径";
    shape.stroke = this.settings.stroke;
    if (closed) {
      shape.fill = this.settings.fill;
    } else {
      shape.fill = "none";
    }
    shape.layer = this.document.shapes.length;
    applySceneNodesToShape(shape, this.penNodes, closed);
    this.document.shapes.push(shape);
    this.clearPen();
    this.selectedIds = [shape.id];
    this.modificationPending = true;
    queueMicrotask(this.finishModification.bind(this));
    return true;
  }

  /** 供快捷键调用，完成当前未闭合的钢笔路径 */
  finishActivePen(): boolean {
    return this.finishPen(false);
  }

  /** 闭合至少三个顶点，复用多边形外框计算，再把草稿保存为一个对象 */
  private finishPolygon(): void {
    if (this.customVertices.length < MIN_POLYGON_SIDES) {
      return;
    }
    if (this.document.shapes.length >= MAX_SHAPES) {
      this.callbacks.notify("对象数量已达上限");
      return;
    }
    const shape = createShape("polygon", { x: 0, y: 0 });
    shape.points = this.customVertices;
    shape.sides = shape.points.length;
    fitPolygon(shape);
    shape.stroke = this.settings.stroke;
    shape.fill = this.settings.fill;
    shape.layer = this.document.shapes.length;
    const vertices: BoardPoint[] = [];
    for (const vertex of shape.points) {
      vertices.push({ x: shape.x + vertex.x, y: shape.y + vertex.y });
    }
    const controlPlan = createCustomPolygonPlan(vertices);
    if (!this.addFigureControlPoints(shape, controlPlan)) {
      this.callbacks.notify("无法为多边形创建控制点");
      this.clearPolygon();
      return;
    }
    this.document.shapes.push(shape);
    this.clearPolygon();
    this.selectedIds = [shape.id];
    this.modificationPending = true;
    queueMicrotask(this.finishModification.bind(this));
  }

  /** 取消半成品图形，避免保存不完整的连接关系 */
  cancelGesture(): void {
    this.clearHold();
    this.fabric.cancelBrushStroke();
    this.holdPanning = false;
    this.blankPanning = false;
    this.host.dataset.panning = "false";
    this.constructionPicks = [];
    this.pointConstructionPicks = [];
    this.segmentStart = "";
    this.updateConstructionFeedback();
    this.toolClick = null;
    this.waitingForClick = false;
    this.finishingClick = false;
    this.clearPolygon();
    this.clearPen();
    this.rightSelection = null;
    this.selectionClick = null;
    this.feedback.setMarquee(null);
    if (this.transforming) {
      this.rebuilding = true;
      this.fabric.endCurrentTransform();
      this.rebuilding = false;
      // 拖动图形也会移动它的控制点，取消时要一并恢复
      const movedIds = new Set(this.selectedIds);
      for (const id of this.selectedIds) {
        const shape = this.originals.get(id);
        if (shape !== undefined && this.hasFigureControlPoints(shape)) {
          for (const sourceId of shape.relation.sources) {
            movedIds.add(sourceId);
          }
        }
      }
      for (const id of movedIds) {
        const original = this.originals.get(id);
        const shape = findShape(this.document, id);
        if (original !== undefined && shape !== undefined) {
          Object.assign(shape, structuredClone(original));
        }
      }
      this.transforming = false;
      this.modificationPending = false;
      this.render();
      this.callbacks.selected();
    }
    if (this.gesture === null) {
      return;
    }
    const shape = this.gesture.shape;
    if (shape === null) {
      this.viewport.x = this.gesture.view.x;
      this.viewport.y = this.gesture.view.y;
    }
    this.selectedIds = this.gesture.selection;
    this.gesture = null;
    this.render();
    this.callbacks.selected();
  }

  /** 双击结束路径绘制，或在选择模式下编辑命中的文字 */
  private handleDoubleClick(event: TPointerEventInfo<TPointerEvent>): void {
    if (this.tool === "custom-polygon" && !this.settings.readOnly && !this.spacePressed) {
      this.finishPolygon();
      return;
    }
    if (this.tool === "pen" && !this.settings.readOnly && !this.spacePressed) {
      this.finishPen(false);
      return;
    }
    if (this.settings.readOnly || this.tool !== "select" || this.spacePressed || this.pinching) {
      return;
    }
    const textId = this.textBoxAt(event.e);
    if (textId !== undefined) {
      this.editTextBox(textId, event.e);
      return;
    }
    if (event.target === undefined) {
      return;
    }
    const id = this.ids.get(event.target);
    if (id !== undefined) {
      this.callbacks.editText(id);
    }
  }

  /** 从实际命中的对象查找文本框，组合选区和重叠图形也能双击编辑 */
  private textBoxAt(event: TPointerEvent): string | undefined {
    const position = this.fabric.getScenePoint(event);
    const active = this.fabric.getActiveObject();
    if (active instanceof Textbox) {
      const hit = this.fabric.searchPossibleTargets([active], position);
      if (hit.target === active) {
        return this.ids.get(active);
      }
    }
    for (const id of this.overlapCandidates(position)) {
      if (this.objects.get(id) instanceof Textbox) {
        return id;
      }
    }
    return undefined;
  }

  /** 竖排或组内文字打开对话框，独立横排文字可在画布上直接编辑 */
  private editTextBox(id: string, event: TPointerEvent): void {
    const shape = findShape(this.document, id);
    if (this.settings.readOnly || shape === undefined || shape.hidden || shape.locked) {
      return;
    }
    if (shape.textDirection === "vertical" || shape.group !== "") {
      this.callbacks.editText(id);
      return;
    }
    if (this.fabric.getActiveObject() !== this.objects.get(id)) {
      this.applyClickTarget("single:" + id);
      this.finishModification();
    }
    const object = this.objects.get(id);
    if (object instanceof Textbox && !object.isEditing) {
      object.enterEditing(event);
      object.setCursorByClick(event);
      this.fabric.requestRenderAll();
    }
  }

  /** 手机上两次轻点同一文本框即可编辑，拖动和捏合会打断双击 */
  private handleTextTap(event: PointerEvent): boolean {
    const press = this.holdPosition;
    const previous = this.lastTextTap;
    this.lastTextTap = null;
    if (
      press === null ||
      press.pointerId !== event.pointerId ||
      this.holdPanning ||
      this.settings.readOnly ||
      this.tool !== "select" ||
      this.spacePressed ||
      this.transforming
    ) {
      return false;
    }
    if (Math.hypot(event.clientX - press.x, event.clientY - press.y) >= CLICK_DISTANCE) {
      return false;
    }
    const id = this.textBoxAt(event);
    if (id === undefined) {
      return false;
    }
    const position = { x: event.clientX, y: event.clientY };
    if (
      previous !== null &&
      previous.id === id &&
      event.timeStamp - previous.time <= DOUBLE_TAP_INTERVAL &&
      Math.hypot(position.x - previous.position.x, position.y - previous.position.y) <=
        DOUBLE_TAP_DISTANCE
    ) {
      this.overlapClick = null;
      this.selectionClick = null;
      // 等 Fabric 处理完松手，再把焦点交给正在编辑的文字
      queueMicrotask(this.editTextBox.bind(this, id, event));
      return true;
    }
    this.lastTextTap = { id: id, position: position, time: event.timeStamp };
    return false;
  }

  /** 在库开始拖动前选中整个逻辑组，首次拖动就能一起移动 */
  private handleBeforePointerDown(event: PointerEvent): void {
    if (event.pointerType === "touch") {
      this.touchPositions.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (this.touchPositions.size >= 2) {
        this.startPinch();
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
    }
    if (this.stopPointPlayback()) {
      this.callbacks.selected();
    }
    this.overlapClick = null;
    if (event.button === 0 && !this.spacePressed) {
      this.clearHold();
      this.holdPosition = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
      this.holdTimer = window.setTimeout(this.startHoldPan.bind(this), HOLD_PAN_DELAY);
    }
    if (this.tool !== "select" || this.spacePressed) {
      return;
    }
    const position = this.fabric.getScenePoint(event);
    if (this.symmetryReferenceSelection && event.button === 0) {
      const reference = this.findSymmetryReference(position);
      if (reference !== undefined) {
        event.preventDefault();
        event.stopImmediatePropagation();
        this.callbacks.symmetryClick(reference.id);
        return;
      }
      // 普通对象仍可使用 Ctrl 和 Shift 继续选择
      if (event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      // 空白处取消本次对称选取
      this.symmetryReferenceSelection = false;
      this.selectedIds = [];
      this.restoreSelection();
      this.fabric.requestRenderAll();
      this.callbacks.selected();
      return;
    }
    if (event.button === 0 && !event.ctrlKey && !event.shiftKey && !event.metaKey) {
      const target = this.fabric.searchPossibleTargets(this.fabric.getObjects(), position).target;
      const active = this.fabric.getActiveObject();
      let control = false;
      if (active !== undefined) {
        control = active.findControl(this.fabric.getViewportPoint(event)) !== undefined;
      }
      if (target === undefined && !control) {
        this.startHoldPan();
        this.blankPanning = true;
        return;
      }
    }
    if (event.button === 2) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.rightSelection = {
        start: position,
        append: event.ctrlKey || event.shiftKey || event.metaKey
      };
      const selected = this.selectedIds.slice();
      this.fabric.discardActiveObject();
      this.selectedIds = selected;
      this.clearHover();
      return;
    }
    if (event.button !== 0) {
      return;
    }
    if (
      !this.settings.readOnly &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      this.selectShapeLabel(position)
    ) {
      return;
    }
    const actual = this.fabric.searchPossibleTargets(this.fabric.getObjects(), position).target;
    const active = this.fabric.getActiveObject();
    const activeId = this.selectedIds[0];
    const activeShape = findShape(this.document, activeId || "");
    if (activeShape !== undefined && activeShape.relation.kind === "segment") {
      for (const source of activeShape.relation.sources) {
        const point = findShape(this.document, source);
        const object = this.objects.get(source);
        if (
          point !== undefined &&
          object !== undefined &&
          object.visible &&
          Math.hypot(point.x - position.x, point.y - position.y) <=
            POINT_HIT_DISTANCE / this.viewport.zoom
        ) {
          this.select(point.id, false);
          return;
        }
      }
    }
    const currentGroup = this.selectedGroupId();
    if (active !== undefined && active.findControl(this.fabric.getViewportPoint(event))) {
      // 按住手柄仍可拖动，原地松开时也能切换手柄下重叠的线条或成员
      if (!event.shiftKey && !event.ctrlKey && !event.metaKey) {
        const targets = this.clickCycleTargets(this.overlapCandidates(position));
        if (targets.length > 1) {
          this.overlapClick = {
            x: event.clientX,
            y: event.clientY,
            targets: targets,
            previousGroup: currentGroup
          };
        }
      }
      return;
    }
    let actualId: string | undefined;
    if (actual !== undefined) {
      actualId = this.ids.get(actual);
    }
    if ((event.ctrlKey || event.metaKey) && actualId !== undefined) {
      event.preventDefault();
      event.stopImmediatePropagation();
      this.select(actualId, true);
      return;
    }
    if (
      !event.shiftKey &&
      actualId !== undefined &&
      this.selectedIds.length > 1 &&
      !this.selectedIds.includes(actualId)
    ) {
      const targets = this.clickCycleTargets(this.overlapCandidates(position));
      this.overlapClick = {
        x: event.clientX,
        y: event.clientY,
        targets: targets,
        previousGroup: ""
      };
      this.select(actualId, false);
      return;
    }
    if (!event.shiftKey && (this.selectedIds.length <= 1 || currentGroup !== "")) {
      const rawIds = this.overlapCandidates(position);
      const targets = this.clickCycleTargets(rawIds);
      this.overlapClick = {
        x: event.clientX,
        y: event.clientY,
        targets: targets,
        previousGroup: currentGroup
      };
      const first = findShape(this.document, rawIds[0] || "");
      if (
        this.selectedIds.length <= 1 &&
        first !== undefined &&
        (first.kind === "text" || first.kind === "point") &&
        first.group === "" &&
        !this.selectedIds.includes(first.id)
      ) {
        this.select(first.id, false);
      }
    }
    this.selectionClick = null;
    if (
      !event.shiftKey &&
      currentGroup === "" &&
      actualId !== undefined &&
      this.selectedIds.length > 1 &&
      this.selectedIds.includes(actualId)
    ) {
      this.selectionClick = {
        id: actualId,
        x: event.clientX,
        y: event.clientY,
        ids: this.selectedIds.slice()
      };
    }
    if (event.shiftKey) {
      return;
    }
    const hit = this.fabric.findTarget(event);
    if (hit.target === undefined) {
      return;
    }
    const id = this.ids.get(hit.target);
    if (id === undefined || (this.selectedIds.length > 1 && this.selectedIds.includes(id))) {
      return;
    }
    const shape = findShape(this.document, id);
    if (shape !== undefined && shape.group !== "" && shape.id !== this.drilledMemberId) {
      this.select(id, false);
    }
  }

  /** 直接按图形几何查找线或点，兼容零宽度的竖直轴线 */
  private findSymmetryReference(position: Point): Shape | undefined {
    const radius = POINT_HIT_DISTANCE / this.viewport.zoom;
    const objects = this.fabric.getObjects();
    objects.reverse();
    for (const object of objects) {
      const id = this.ids.get(object);
      if (id === undefined || !object.visible || !object.evented) {
        continue;
      }
      const shape = findShape(this.document, id);
      if (shape === undefined || shape.hidden) {
        continue;
      }
      if (shape.kind === "point") {
        const centerX = shape.x + shape.pointRadius;
        const centerY = shape.y + shape.pointRadius;
        if (Math.hypot(position.x - centerX, position.y - centerY) <= radius + shape.pointRadius) {
          return shape;
        }
        continue;
      }
      if (shape.kind !== "line") {
        continue;
      }
      const endpoints = getLinePoints(shape);
      const start = endpoints[0];
      const end = endpoints[1];
      const directionX = end.x - start.x;
      const directionY = end.y - start.y;
      const lengthSquared = directionX * directionX + directionY * directionY;
      if (lengthSquared === 0) {
        continue;
      }
      let progress =
        ((position.x - start.x) * directionX + (position.y - start.y) * directionY) / lengthSquared;
      if (shape.lineType === "segment") {
        progress = Math.max(0, Math.min(1, progress));
      } else if (shape.lineType === "ray") {
        progress = Math.max(0, progress);
      }
      const nearestX = start.x + progress * directionX;
      const nearestY = start.y + progress * directionY;
      if (Math.hypot(position.x - nearestX, position.y - nearestY) <= radius) {
        return shape;
      }
    }
    return undefined;
  }

  /** 松开、移动超过点击容差或切换工具时取消长按等待 */
  private clearHold(): void {
    window.clearTimeout(this.holdTimer);
    this.holdTimer = 0;
    this.holdPosition = null;
  }

  /** 第二根手指落下时，撤回单指绘图或拖动，再记录缩放基准 */
  private startPinch(): void {
    if (!this.pinching) {
      this.pinching = true;
      this.lastTextTap = null;
      // 如果第一根手指已平移画布，双指接手时从当前视角继续
      if (this.gesture !== null && this.gesture.shape === null) {
        this.gesture.view = { x: this.viewport.x, y: this.viewport.y };
      }
      this.cancelGesture();
      this.fabric.endCurrentTransform();
      this.fabric.cancelMarquee();
      this.clearHover();
      this.updateToolMode();
    }
    if (this.pinchStart === null) {
      this.recordPinchStart();
    }
  }

  /** 用最先落下的两个触点计算画布上的中点和指间距离 */
  private readPinch(): { center: BoardPoint; distance: number } | null {
    const touches = Array.from(this.touchPositions.values());
    if (touches.length < 2) {
      return null;
    }
    const first = touches[0];
    const second = touches[1];
    const bounds = this.host.getBoundingClientRect();
    const center = {
      x: (first.x + second.x) / 2 - bounds.left,
      y: (first.y + second.y) / 2 - bounds.top
    };
    const distance = Math.hypot(second.x - first.x, second.y - first.y);
    return { center: center, distance: distance };
  }

  /** 记下两指中点下的画布坐标，缩放时这处坐标继续跟随中点 */
  private recordPinchStart(): void {
    const pinch = this.readPinch();
    if (pinch === null || pinch.distance < 1) {
      return;
    }
    const zoom = this.viewport.zoom;
    const anchor = {
      x: (pinch.center.x - this.viewport.x) / zoom,
      y: (pinch.center.y - this.viewport.y) / zoom
    };
    this.pinchStart = { distance: pinch.distance, zoom: zoom, anchor: anchor };
  }

  /** 更新触点位置，双指改变距离时缩放，两指同向移动时平移 */
  private movePinch(event: PointerEvent): boolean {
    if (!this.touchPositions.has(event.pointerId)) {
      return false;
    }
    this.touchPositions.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (!this.pinching) {
      return false;
    }
    const start = this.pinchStart;
    const pinch = this.readPinch();
    if (start === null) {
      this.recordPinchStart();
    } else if (pinch !== null) {
      const scale = pinch.distance / start.distance;
      const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, start.zoom * scale));
      this.viewport.zoom = zoom;
      this.viewport.x = pinch.center.x - start.anchor.x * zoom;
      this.viewport.y = pinch.center.y - start.anchor.y * zoom;
      this.applyViewport();
    }
    return true;
  }

  /** 松开手指后重新取基准，所有手指离开才恢复单指操作 */
  private releaseTouch(event: PointerEvent): boolean {
    if (!this.touchPositions.delete(event.pointerId) || !this.pinching) {
      return false;
    }
    this.pinchStart = null;
    this.recordPinchStart();
    if (this.touchPositions.size === 0) {
      // 让 Fabric 先收到松手事件并清理监听，再恢复当前工具
      queueMicrotask(this.finishPinch.bind(this));
    }
    return true;
  }

  /** 保存缩放后的视角，恢复缩放前所用的工具 */
  private finishPinch(): void {
    this.pinching = false;
    this.updateToolMode();
    this.callbacks.viewChanged(true);
  }

  /** 平移使用窗口级指针坐标，移出画布后仍能继续拖动 */
  private handleHoldMove(event: PointerEvent): void {
    if (this.movePinch(event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    if (this.holdPanning && this.gesture !== null) {
      const bounds = this.host.getBoundingClientRect();
      this.viewport.x = this.gesture.view.x + event.clientX - bounds.left - this.gesture.screen.x;
      this.viewport.y = this.gesture.view.y + event.clientY - bounds.top - this.gesture.screen.y;
      this.applyViewport(true);
      event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    const start = this.holdPosition;
    if (
      start !== null &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > HOLD_PAN_TOLERANCE
    ) {
      if (isPointConstructionTool(this.tool)) {
        this.startHoldPan();
        this.handleHoldMove(event);
      } else {
        this.clearHold();
      }
    }
  }

  /** 长按结束时撤回尚未完成的绘制，再将同一次手势用于平移 */
  private startHoldPan(): void {
    const start = this.holdPosition;
    if (start === null) {
      return;
    }
    const bounds = this.host.getBoundingClientRect();
    const screen = { x: start.x - bounds.left, y: start.y - bounds.top };
    this.fabric.upperCanvasEl.setPointerCapture(start.pointerId);
    if (isPointConstructionTool(this.tool)) {
      this.clearHold();
      this.toolClick = null;
      this.feedback.setConstruction([], undefined, []);
    } else {
      this.cancelGesture();
    }
    this.rebuilding = true;
    this.fabric.endCurrentTransform();
    this.fabric.discardActiveObject();
    this.rebuilding = false;
    this.holdPanning = true;
    this.host.dataset.panning = "true";
    this.gesture = {
      start: { x: 0, y: 0 },
      screen: screen,
      view: { x: this.viewport.x, y: this.viewport.y },
      shape: null,
      selection: this.selectedIds.slice()
    };
    this.selectionClick = null;
    this.overlapClick = null;
    this.updateToolMode();
    this.fabric.setCursor("grabbing");
  }

  /** 点击标签时保留原外观，并改由独立文本框接收后续手势 */
  private selectShapeLabel(position: Point): boolean {
    const labels = Array.from(this.labels.entries());
    labels.reverse();
    for (const entry of labels) {
      const object = entry[1];
      if (
        !object.visible ||
        this.fabric.searchPossibleTargets([object], position).target === undefined
      ) {
        continue;
      }
      const owner = findShape(this.document, entry[0]);
      if (owner === undefined || owner.locked) {
        continue;
      }
      const label = detachLabel(this.document, owner);
      if (label !== null) {
        this.selectedIds = [label.id];
        this.render();
        this.callbacks.changed();
        return true;
      }
    }
    return false;
  }

  /** 判断指定图形所在组合是否包含两个及以上可见成员 */
  private hasGroupSiblings(shape: Shape): boolean {
    if (shape.group === "") {
      return false;
    }
    let count = 0;
    for (const member of this.document.shapes) {
      if (member.group === shape.group && !member.hidden) {
        count = count + 1;
        if (count >= 2) {
          return true;
        }
      }
    }
    return false;
  }

  /** 如果当前选区恰好完整对应一个多成员组合，返回该组合编号，否则返回空字符串 */
  private selectedGroupId(): string {
    if (this.selectedIds.length < 2) {
      return "";
    }
    const first = findShape(this.document, this.selectedIds[0]);
    if (first === undefined || first.group === "") {
      return "";
    }
    const groupId = first.group;
    for (const id of this.selectedIds) {
      const item = findShape(this.document, id);
      if (item === undefined || item.group !== groupId) {
        return "";
      }
    }
    for (const member of this.document.shapes) {
      if (member.group === groupId && !member.hidden && !this.selectedIds.includes(member.id)) {
        return "";
      }
    }
    return groupId;
  }

  /** 按鼠标命中顺序构建同位置单击轮换列表，多成员组合先选整组再依次切换内部成员 */
  private clickCycleTargets(ids: string[]): string[] {
    const targets: string[] = [];
    const seenGroups = new Set<string>();
    for (const id of ids) {
      const shape = findShape(this.document, id);
      if (shape !== undefined && this.hasGroupSiblings(shape)) {
        if (!seenGroups.has(shape.group)) {
          seenGroups.add(shape.group);
          targets.push("group:" + shape.group + ":" + id);
        }
      }
      targets.push("single:" + id);
    }
    return targets;
  }

  /** 根据点击轮换目标切换到整组或单个内部成员 */
  private applyClickTarget(target: string): void {
    if (target.startsWith("group:")) {
      const lastColon = target.lastIndexOf(":");
      const memberId = target.slice(lastColon + 1);
      this.drilledMemberId = "";
      this.select(memberId, false);
      return;
    }
    if (target.startsWith("single:")) {
      const id = target.slice("single:".length);
      const shape = findShape(this.document, id);
      if (shape === undefined) {
        return;
      }
      if (this.hasGroupSiblings(shape)) {
        this.drilledMemberId = id;
      } else {
        this.drilledMemberId = "";
      }
      this.selectedIds = [id];
      this.finishSelection();
    }
  }

  /** 用库的实际命中检查收集对象，文本框优先于同位置的线条 */
  private overlapCandidates(position: Point): string[] {
    const texts: string[] = [];
    const points: string[] = [];
    const others: string[] = [];
    const objects = this.fabric.getObjects();
    objects.reverse();
    for (const object of objects) {
      const id = this.ids.get(object);
      if (
        id === undefined ||
        !object.visible ||
        this.fabric.searchPossibleTargets([object], position).target === undefined
      ) {
        continue;
      }
      const shape = findShape(this.document, id);
      if (shape !== undefined && shape.kind === "text") {
        texts.push(id);
      } else if (shape !== undefined && shape.kind === "point") {
        points.push(id);
      } else {
        others.push(id);
      }
    }
    return texts.concat(points, others);
  }

  /** 点击点或线时请求添加下一个可用字母 */
  private placeNameLabel(event: TPointerEvent): void {
    const position = this.fabric.getScenePoint(event);
    for (const id of this.overlapCandidates(position)) {
      const shape = findShape(this.document, id);
      if (shape === undefined || shape.opacity === 0) {
        continue;
      }
      if (canHaveNameLabel(shape)) {
        this.callbacks.labelShape(shape);
        return;
      }
    }
    this.callbacks.notify("请点击要标注的点或线");
  }

  /** 从右键起点计算正宽高的框选范围 */
  private rightBounds(event: PointerEvent): Bounds | null {
    if (this.rightSelection === null) {
      return null;
    }
    const point = this.fabric.getScenePoint(event);
    const start = this.rightSelection.start;
    return {
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y)
    };
  }

  /** 右键移动时只画预览，不让浏览器弹出菜单或拖动页面 */
  private handleRightMove(event: PointerEvent): void {
    const bounds = this.rightBounds(event);
    if (bounds === null) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    this.feedback.setMarquee(bounds);
  }

  /** 结束右键框选，或在多选后单击成员将其移出选区 */
  private handleSelectionRelease(event: PointerEvent): void {
    if (this.releaseTouch(event)) {
      return;
    }
    if (event.pointerType === "touch" && this.handleTextTap(event)) {
      this.clearHold();
      return;
    }
    this.clearHold();
    if (this.holdPanning) {
      if (this.blankPanning && this.gesture !== null) {
        const bounds = this.host.getBoundingClientRect();
        const distance = Math.hypot(
          event.clientX - bounds.left - this.gesture.screen.x,
          event.clientY - bounds.top - this.gesture.screen.y
        );
        if (distance < CLICK_DISTANCE) {
          this.selectedIds = [];
          this.drilledMemberId = "";
          this.overlapSelection.reset();
        }
      }
      this.holdPanning = false;
      this.blankPanning = false;
      this.host.dataset.panning = "false";
      this.gesture = null;
      this.updateToolMode();
      this.restoreSelection();
      this.fabric.requestRenderAll();
      this.callbacks.selected();
      return;
    }
    const overlap = this.overlapClick;
    this.overlapClick = null;
    if (overlap !== null) {
      if (Math.hypot(event.clientX - overlap.x, event.clientY - overlap.y) < CLICK_DISTANCE) {
        let skipKey: string | undefined;
        if (
          overlap.previousGroup !== "" &&
          overlap.targets.length > 0 &&
          overlap.targets[0].startsWith("group:" + overlap.previousGroup + ":")
        ) {
          skipKey = overlap.targets[0];
        }
        const chosen = this.overlapSelection.choose(
          { x: event.clientX, y: event.clientY },
          overlap.targets,
          skipKey
        );
        if (chosen !== undefined && overlap.targets.length > 1) {
          // 等库结束本次鼠标手势，再切换到下一个整组、内部成员或重叠对象
          queueMicrotask(this.applyClickTarget.bind(this, chosen));
        }
      } else {
        this.overlapSelection.reset();
      }
    }
    if (this.rightSelection !== null) {
      const bounds = this.rightBounds(event);
      const append = this.rightSelection.append;
      this.rightSelection = null;
      this.feedback.setMarquee(null);
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!append) {
        this.selectedIds = [];
      }
      if (bounds !== null) {
        for (const shape of this.document.shapes) {
          const object = this.objects.get(shape.id);
          if (object === undefined || !object.visible) {
            continue;
          }
          const tolerance = MARQUEE_TOLERANCE / this.viewport.zoom;
          const topLeft = new Point(bounds.x - tolerance, bounds.y - tolerance);
          const bottomRight = new Point(
            bounds.x + bounds.width + tolerance,
            bounds.y + bounds.height + tolerance
          );
          let hit =
            object.intersectsWithRect(topLeft, bottomRight) ||
            object.isContainedWithinRect(topLeft, bottomRight);
          if (
            isLine(shape) ||
            shape.kind === "curve" ||
            shape.kind === "pencil" ||
            shape.kind === "function"
          ) {
            hit = strokeInMarquee(shape, {
              x: topLeft.x,
              y: topLeft.y,
              width: bottomRight.x - topLeft.x,
              height: bottomRight.y - topLeft.y
            });
          }
          if (hit && !this.selectedIds.includes(shape.id)) {
            this.selectedIds.push(shape.id);
          }
        }
      }
      this.restoreSelection();
      this.fabric.requestRenderAll();
      this.callbacks.selected();
      return;
    }
    const click = this.selectionClick;
    this.selectionClick = null;
    if (
      click !== null &&
      Math.hypot(event.clientX - click.x, event.clientY - click.y) < CLICK_DISTANCE
    ) {
      this.selectedIds = click.ids;
      this.select(click.id, true);
    }
  }

  /** 鼠标指向未选中的对象时显示轮廓，拖动与平移期间不显示 */
  private updateHover(object: FabricObject | undefined): void {
    if (
      this.tool !== "select" ||
      this.spacePressed ||
      this.transforming ||
      object === undefined ||
      !this.ids.has(object)
    ) {
      this.clearHover();
      return;
    }
    this.feedback.setHovered(object);
  }

  /** 离开画布或开始操作时移除悬停轮廓 */
  private clearHover(): void {
    this.feedback.setHovered(null);
  }

  /** 指针移出画布时收起临时预览，保留用户已经点过的来源 */
  private handlePointerLeave(): void {
    this.clearHover();
    this.updateConstructionFeedback();
    if (isPointConstructionTool(this.tool)) {
      this.updatePointConstructionFeedback(this.tool);
    }
    if (this.customVertices.length > 0) {
      this.feedback.setPolygon(this.customVertices, null, false);
    }
    if (this.penNodes.length > 0) {
      this.feedback.setPenPreview(this.penNodes, null, false);
    }
  }

  /** 系统取消触控手势时撤回草稿和未完成变换 */
  private handlePointerCancel(): void {
    this.lastTextTap = null;
    this.rightSelection = null;
    this.selectionClick = null;
    this.feedback.setMarquee(null);
    this.cancelGesture();
    this.clearHover();
  }

  /** 系统收回触点时结束对应的手势，忽略画布以外的取消事件 */
  private handleCancelledPointer(event: PointerEvent): void {
    const trackedTouch = this.touchPositions.has(event.pointerId);
    if (this.releaseTouch(event)) {
      return;
    }
    if (trackedTouch || event.target === this.fabric.upperCanvasEl) {
      this.handlePointerCancel();
    }
  }

  /** 判断键盘事件是否来自文字输入，避免空格平移打断输入 */
  private isTyping(event: KeyboardEvent): boolean {
    const target = event.target;
    if (
      target instanceof HTMLInputElement ||
      target instanceof HTMLTextAreaElement ||
      target instanceof HTMLSelectElement
    ) {
      return true;
    }
    if (target instanceof HTMLElement && target.isContentEditable) {
      return true;
    }
    if (
      target instanceof HTMLElement &&
      target.closest("#page-picker-button, #page-picker") !== null
    ) {
      return true;
    }
    if (window.document.querySelector("dialog[open]") !== null) {
      return true;
    }
    const active = this.fabric.getActiveObject();
    return active instanceof Textbox && active.isEditing;
  }

  /** 按住空格临时平移，松开后回到原来的绘图工具 */
  private handleSpaceDown(event: KeyboardEvent): void {
    if (event.code !== "Space" || this.isTyping(event)) {
      return;
    }
    event.preventDefault();
    if (
      this.spacePressed ||
      this.gesture !== null ||
      this.transforming ||
      this.fabric.hasBrushStroke()
    ) {
      return;
    }
    this.spacePressed = true;
    this.handlePointerLeave();
    this.updateToolMode();
    this.fabric.setCursor("grab");
  }

  /** 松开空格恢复原工具，平移尚未结束时等鼠标松开再恢复选区 */
  private handleSpaceUp(event: KeyboardEvent): void {
    if (event.code !== "Space" || !this.spacePressed) {
      return;
    }
    this.spacePressed = false;
    if (this.gesture === null) {
      this.updateToolMode();
      this.restoreSelection();
      this.fabric.requestRenderAll();
    }
  }

  /** 切换窗口时释放临时按键状态，防止回来后一直停在平移模式 */
  private handleWindowBlur(): void {
    this.spacePressed = false;
    this.touchPositions.clear();
    this.pinching = false;
    this.pinchStart = null;
    this.handlePointerCancel();
    this.updateToolMode();
    this.clearHover();
  }

  /** 原地切换交互开关，不重建正在显示的图形 */
  private updateToolMode(): void {
    const panning = this.tool === "hand" || this.spacePressed || this.holdPanning || this.pinching;
    this.fabric.selection = this.tool === "select" && !panning;
    this.fabric.skipTargetFind = panning;
    this.fabric.isDrawingMode = this.tool === "pencil" && !panning;
    this.fabric.defaultCursor = "crosshair";
    if (this.tool === "select") {
      this.fabric.defaultCursor = "default";
    }
    if (panning) {
      this.fabric.defaultCursor = "grab";
    }
    for (const shape of this.document.shapes) {
      const object = this.objects.get(shape.id);
      if (object !== undefined) {
        this.configureObject(shape, object);
        object.selectable =
          this.fabric.selection ||
          ((this.tool === "curve" || this.tool === "pen") &&
            (shape.kind === "curve" || shape.kind === "path"));
      }
    }
    if (this.fabric.isDrawingMode) {
      const brush = new PencilBrush(this.fabric);
      brush.color = this.settings.stroke;
      brush.width = PENCIL_WIDTH;
      this.fabric.freeDrawingBrush = brush;
    }
    this.fabric.setCursor(this.fabric.defaultCursor);
  }

  /** 普通滚轮平移，Ctrl 或 Command 加滚轮围绕指针缩放 */
  private handleWheel(event: TPointerEventInfo<WheelEvent>): void {
    event.e.preventDefault();
    if (event.e.ctrlKey || event.e.metaKey) {
      this.zoomTo(
        this.viewport.zoom * Math.exp(-event.e.deltaY * WHEEL_ZOOM_SPEED),
        this.fabric.getViewportPoint(event.e)
      );
      return;
    }
    this.viewport.x = this.viewport.x - event.e.deltaX;
    this.viewport.y = this.viewport.y - event.e.deltaY;
    this.applyViewport(true);
  }

  /** 只绘制当前视口内的无限网格，跳过工作区边缘的点 */
  private drawGrid(event: { ctx: CanvasRenderingContext2D }): void {
    const context = event.ctx;
    const width = this.fabric.getWidth();
    const height = this.fabric.getHeight();
    context.save();
    context.fillStyle = this.document.background;
    context.fillRect(0, 0, width, height);
    if (this.settings.showGrid) {
      let spacing = GRID_SIZE * this.viewport.zoom;
      while (spacing < MIN_GRID_SPACING) {
        spacing = spacing * 2;
      }
      const color = this.document.background;
      const red = Number.parseInt(color.slice(1, 3), 16);
      const green = Number.parseInt(color.slice(3, 5), 16);
      const blue = Number.parseInt(color.slice(5, 7), 16);
      const brightness = red * 0.2126 + green * 0.7152 + blue * 0.0722;
      const rootStyle = window.getComputedStyle(window.document.documentElement);
      const gridColor = rootStyle.getPropertyValue("--color-grid-point").trim();
      const lightGridColor = rootStyle.getPropertyValue("--color-grid-point-light").trim();
      context.fillStyle = gridColor;
      if (brightness < DARK_BACKGROUND_THRESHOLD) {
        context.fillStyle = lightGridColor;
      }
      const startX = ((this.viewport.x % spacing) + spacing) % spacing;
      const startY = ((this.viewport.y % spacing) + spacing) % spacing;
      for (let left = startX; left < width - 6; left = left + spacing) {
        if (left < 6) {
          continue;
        }
        for (let top = startY; top < height - 6; top = top + spacing) {
          if (top < 6) {
            continue;
          }
          context.beginPath();
          context.arc(left, top, GRID_RADIUS, 0, Math.PI * 2);
          context.fill();
        }
      }
    }
    if (this.settings.showAxes) {
      drawAxes(context, this.viewport, width, height);
    }
    context.restore();
  }

  /** 从模型恢复图形和选区，选中标记由提示层绘制 */
  render(): void {
    this.stopPointPlayback();
    this.feedback.setMovingControlPoints([]);
    this.rebuilding = true;
    this.clearHover();
    this.fabric.discardActiveObject();
    const previousObjects = this.fabric.getObjects();
    this.fabric.clear();
    for (const object of previousObjects) {
      object.dispose();
    }
    this.objects.clear();
    this.ids.clear();
    this.labels.clear();
    this.originals.clear();
    this.initialScales.clear();
    this.initialCenters.clear();
    const invalid = updateRelations(this.document);
    const ordered = this.document.shapes.slice();
    ordered.sort(compareLayers);
    const locked: LockedObject[] = [];
    for (const shape of ordered) {
      // 隐藏点不创建画布对象，但仍需快照才能带动关联图形
      this.originals.set(shape.id, structuredClone(shape));
      if (shape.hidden) {
        continue;
      }
      const object = createFabricShape(shape, this.viewBounds(), this.document.shapes);
      this.sizePointObject(object, shape);
      this.configureObject(shape, object);
      object.visible = !invalid.has(shape.id);
      this.fabric.add(object);
      if (shape.locked) {
        locked.push({ object: object, shape: shape });
      }
      this.objects.set(shape.id, object);
      this.ids.set(object, shape.id);
      this.initialScales.set(shape.id, { x: object.scaleX, y: object.scaleY });
      const center = object.getCenterPoint();
      this.initialCenters.set(shape.id, { x: center.x, y: center.y });
      const label = createFabricLabel(shape);
      if (label !== null) {
        label.visible = object.visible;
        label.evented = this.tool === "select";
        this.fabric.add(label);
        this.labels.set(shape.id, label);
      }
    }
    this.updateToolMode();
    this.feedback.setLocked(locked);
    this.restoreSelection();
    this.fabric.setViewportTransform([
      this.viewport.zoom,
      0,
      0,
      this.viewport.zoom,
      this.viewport.x,
      this.viewport.y
    ]);
    this.fabric.requestRenderAll();
    this.rebuilding = false;
  }
}
