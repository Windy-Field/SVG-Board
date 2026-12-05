import { Point } from "fabric";
import type { Canvas, FabricObject } from "fabric";
import type { Bounds, PathNode, Point as BoardPoint, Shape } from "../core/types";
import { getRotatedBounds, isLine } from "../core/model";
import { getLinePoints } from "../geometry/geometry";
import type { OutlineEdge } from "../geometry/outlines";
import { drawSelectionOutline } from "./selection-outline";

// 悬停和框选的提示颜色
const HOVER_COLOR = "#2563eb";
// 提示轮廓线宽，单位为屏幕像素
const OUTLINE_WIDTH = 1.5;
// 首个顶点的标记半径与预览虚线的长度，单位为屏幕像素
const POLYGON_START_RADIUS = 4;
const POLYGON_PREVIEW_DASH = [5, 4];
// 锁定标记的底色
const LOCK_BACKGROUND = "#ffffff";
// 锁定标记的描边颜色
const LOCK_COLOR = "#475569";
// 锁标记相对对象右上角的偏移，单位为屏幕像素
const LOCK_OFFSET_X = -8;
const LOCK_OFFSET_Y = -18;
// 结果预览的点半径，单位为屏幕像素
const CONSTRUCTION_POINT_RADIUS = 7;
// 结果预览用绿色，与蓝色来源区分
const CONSTRUCTION_PREVIEW_COLOR = "#2d8a62";
// 拖动中的控制点半径下限，单位为屏幕像素
const MOVING_POINT_MIN_RADIUS = 4;

/** 锁标记保存对象与模型，位置不依赖无限线临时裁剪后的外框 */
export interface LockedObject {
  object: FabricObject;
  shape: Shape;
}

/** 几何提示显示直边、点或圆，圆半径使用屏幕像素 */
export type ConstructionMark =
  OutlineEdge | { point: BoardPoint; radius: number } | { center: BoardPoint; radius: number };

/** 绘制画布提示和绘制草稿，不创建作品对象，也不参与保存与撤销 */
export class CanvasFeedback {
  private canvas: Canvas;
  private pointScreenRadius: (shape: Shape) => number;
  private hovered: FabricObject | null = null;
  private marquee: Bounds | null = null;
  private locked: LockedObject[] = [];
  private polygonVertices: BoardPoint[] = [];
  private polygonNext: BoardPoint | null = null;
  private polygonClosing = false;
  private penNodes: PathNode[] = [];
  private penNext: BoardPoint | null = null;
  private penClosing = false;
  private constructionSources: ConstructionMark[] = [];
  private constructionHover: ConstructionMark | undefined;
  private constructionResults: ConstructionMark[] = [];
  private movingControlPoints: Shape[] = [];

  /** 绑定库的绘制事件，在场景绘制后补充鼠标指向提示 */
  constructor(canvas: Canvas, pointScreenRadius: (shape: Shape) => number) {
    this.canvas = canvas;
    this.pointScreenRadius = pointScreenRadius;
    canvas.on("after:render", this.draw.bind(this));
  }

  /** 切换高亮目标，目标不变时不重复请求重绘 */
  setHovered(object: FabricObject | null): void {
    if (this.hovered === object) {
      return;
    }
    this.hovered = object;
    this.canvas.requestRenderAll();
  }

  /** 右键框选与原生左键框选使用相同的轮廓颜色 */
  setMarquee(bounds: Bounds | null): void {
    this.marquee = bounds;
    this.canvas.requestRenderAll();
  }

  /** 保存需要显示锁标记的对象，标记仅用于编辑画面 */
  setLocked(objects: LockedObject[]): void {
    this.locked = objects;
  }

  /** 更新拖动中的控制点预览，传入空列表会清除预览 */
  setMovingControlPoints(points: Shape[]): void {
    this.movingControlPoints = points;
    this.canvas.requestRenderAll();
  }

  /** 更新多边形已落下的顶点和待落点，传入空顶点列表可清除预览 */
  setPolygon(vertices: BoardPoint[], next: BoardPoint | null, closing: boolean): void {
    this.polygonVertices = vertices;
    this.polygonNext = next;
    this.polygonClosing = closing;
    this.canvas.requestRenderAll();
  }

  /** 更新钢笔路径已确认的节点、控制柄和待落点虚线预览 */
  setPenPreview(nodes: PathNode[], next: BoardPoint | null, closing: boolean): void {
    this.penNodes = nodes;
    this.penNext = next;
    this.penClosing = closing;
    this.canvas.requestRenderAll();
  }

  /** 更新已选来源、下一处可选来源和临时结果，不向作品添加对象 */
  setConstruction(
    sources: ConstructionMark[],
    hover: ConstructionMark | undefined,
    results: ConstructionMark[]
  ): void {
    if (
      sources.length === 0 &&
      this.constructionSources.length === 0 &&
      hover === undefined &&
      this.constructionHover === undefined &&
      results.length === 0 &&
      this.constructionResults.length === 0
    ) {
      return;
    }
    this.constructionSources = sources;
    this.constructionHover = hover;
    this.constructionResults = results;
    this.canvas.requestRenderAll();
  }

  /** 把草稿顶点换算成屏幕位置，使线宽和起点标记不随缩放改变 */
  private screenPoint(point: BoardPoint): Point {
    const position = new Point(point.x, point.y);
    return position.transform(this.canvas.viewportTransform);
  }

  /** 用实线显示已确认的边，虚线显示将要落下的边，起点可闭合时填实 */
  private drawPolygon(context: CanvasRenderingContext2D): void {
    if (this.polygonVertices.length === 0) {
      return;
    }
    const first = this.screenPoint(this.polygonVertices[0]);
    let last = first;
    context.save();
    context.strokeStyle = HOVER_COLOR;
    context.fillStyle = HOVER_COLOR;
    context.lineWidth = OUTLINE_WIDTH;
    context.beginPath();
    context.moveTo(first.x, first.y);
    for (let index = 1; index < this.polygonVertices.length; index = index + 1) {
      last = this.screenPoint(this.polygonVertices[index]);
      context.lineTo(last.x, last.y);
    }
    context.stroke();
    if (this.polygonNext !== null) {
      const next = this.screenPoint(this.polygonNext);
      context.setLineDash(POLYGON_PREVIEW_DASH);
      context.beginPath();
      context.moveTo(last.x, last.y);
      context.lineTo(next.x, next.y);
      context.stroke();
      context.setLineDash([]);
    }
    context.beginPath();
    context.arc(first.x, first.y, POLYGON_START_RADIUS, 0, Math.PI * 2);
    if (this.polygonClosing) {
      context.fill();
    } else {
      context.stroke();
    }
    context.restore();
  }

  /** 绘制钢笔草稿的贝塞尔线段、锚点与控制柄，闭合时填实起点提示 */
  private drawPen(context: CanvasRenderingContext2D): void {
    if (this.penNodes.length === 0) {
      return;
    }
    context.save();
    context.strokeStyle = HOVER_COLOR;
    context.fillStyle = HOVER_COLOR;
    context.lineWidth = OUTLINE_WIDTH;
    const firstAnchor = this.screenPoint(this.penNodes[0]);
    if (this.penNodes.length > 1) {
      context.beginPath();
      context.moveTo(firstAnchor.x, firstAnchor.y);
      for (let index = 1; index < this.penNodes.length; index = index + 1) {
        const previous = this.penNodes[index - 1];
        const current = this.penNodes[index];
        const c1 = this.screenPoint({ x: previous.outX, y: previous.outY });
        const c2 = this.screenPoint({ x: current.inX, y: current.inY });
        const end = this.screenPoint(current);
        context.bezierCurveTo(c1.x, c1.y, c2.x, c2.y, end.x, end.y);
      }
      context.stroke();
    }
    const last = this.penNodes[this.penNodes.length - 1];
    const lastAnchor = this.screenPoint(last);
    const lastOut = this.screenPoint({ x: last.outX, y: last.outY });
    const lastIn = this.screenPoint({ x: last.inX, y: last.inY });
    // 当前正在拖出的控制柄用细线和空心圆点显示
    if (Math.hypot(lastOut.x - lastAnchor.x, lastOut.y - lastAnchor.y) > 2) {
      context.beginPath();
      context.moveTo(lastIn.x, lastIn.y);
      context.lineTo(lastOut.x, lastOut.y);
      context.stroke();
      context.beginPath();
      context.arc(lastIn.x, lastIn.y, 3, 0, Math.PI * 2);
      context.arc(lastOut.x, lastOut.y, 3, 0, Math.PI * 2);
      context.fill();
    }
    if (this.penNext !== null) {
      const next = this.screenPoint(this.penNext);
      context.setLineDash(POLYGON_PREVIEW_DASH);
      context.beginPath();
      context.moveTo(lastAnchor.x, lastAnchor.y);
      context.bezierCurveTo(lastOut.x, lastOut.y, next.x, next.y, next.x, next.y);
      context.stroke();
      context.setLineDash([]);
    }
    for (let index = 0; index < this.penNodes.length; index = index + 1) {
      const anchor = this.screenPoint(this.penNodes[index]);
      context.beginPath();
      context.arc(anchor.x, anchor.y, POLYGON_START_RADIUS, 0, Math.PI * 2);
      if (index === 0 && this.penClosing) {
        context.fill();
      } else {
        context.fillStyle = LOCK_BACKGROUND;
        context.fill();
        context.stroke();
        context.fillStyle = HOVER_COLOR;
      }
    }
    context.restore();
  }

  /** 已选来源用实线，悬停来源用蓝色虚线，待生成的结果用绿色虚线 */
  private drawConstruction(context: CanvasRenderingContext2D): void {
    if (
      this.constructionSources.length === 0 &&
      this.constructionHover === undefined &&
      this.constructionResults.length === 0
    ) {
      return;
    }
    context.save();
    context.strokeStyle = HOVER_COLOR;
    context.lineWidth = OUTLINE_WIDTH * 2;
    context.beginPath();
    for (const source of this.constructionSources) {
      this.addConstructionPath(context, source);
    }
    context.stroke();
    context.setLineDash(POLYGON_PREVIEW_DASH);
    if (this.constructionHover !== undefined) {
      context.beginPath();
      this.addConstructionPath(context, this.constructionHover);
      context.stroke();
    }
    if (this.constructionResults.length > 0) {
      context.strokeStyle = CONSTRUCTION_PREVIEW_COLOR;
      context.beginPath();
      for (const result of this.constructionResults) {
        this.addConstructionPath(context, result);
      }
      context.stroke();
    }
    context.restore();
  }

  /** 把画布坐标转成屏幕路径，点提示至少保留一个容易看见的小圆环 */
  private addConstructionPath(context: CanvasRenderingContext2D, mark: ConstructionMark): void {
    if ("center" in mark) {
      const center = this.screenPoint(mark.center);
      context.moveTo(center.x + mark.radius, center.y);
      context.arc(center.x, center.y, mark.radius, 0, Math.PI * 2);
      return;
    }
    if ("point" in mark) {
      const point = this.screenPoint(mark.point);
      const radius = Math.max(mark.radius, CONSTRUCTION_POINT_RADIUS);
      context.moveTo(point.x + radius, point.y);
      context.arc(point.x, point.y, radius, 0, Math.PI * 2);
      return;
    }
    const start = this.screenPoint(mark.start);
    const end = this.screenPoint(mark.end);
    context.moveTo(start.x, start.y);
    context.lineTo(end.x, end.y);
  }

  /** 普通对象在右上角显示小锁，线条标记跟随实际方向点，不随作品导出 */
  private drawLocks(context: CanvasRenderingContext2D): void {
    for (const item of this.locked) {
      const object = item.object;
      if (!object.visible || object.canvas !== this.canvas) {
        continue;
      }
      const bounds = getRotatedBounds(item.shape);
      let position = new Point(bounds.x + bounds.width, bounds.y);
      if (isLine(item.shape)) {
        const endpoints = getLinePoints(item.shape);
        position = new Point(endpoints[1].x, endpoints[1].y);
      }
      const anchor = position.transform(this.canvas.viewportTransform);
      const left = anchor.x + LOCK_OFFSET_X;
      const top = anchor.y + LOCK_OFFSET_Y;
      context.save();
      context.fillStyle = LOCK_BACKGROUND;
      context.strokeStyle = LOCK_COLOR;
      context.lineWidth = OUTLINE_WIDTH;
      context.fillRect(left - 3, top - 3, 18, 20);
      context.strokeRect(left, top + 7, 12, 9);
      context.beginPath();
      context.arc(left + 6, top + 6, 4, Math.PI, 0);
      context.lineTo(left + 10, top + 7);
      context.stroke();
      context.restore();
    }
  }

  /** 按最新作品坐标画控制点，避免多选组继续显示旧位置 */
  private drawMovingControlPoints(context: CanvasRenderingContext2D): void {
    if (this.movingControlPoints.length === 0) {
      return;
    }
    const zoom = this.canvas.getZoom();
    context.save();
    for (const point of this.movingControlPoints) {
      const position = this.screenPoint(point);
      const radius = Math.max(this.pointScreenRadius(point), MOVING_POINT_MIN_RADIUS);
      context.beginPath();
      context.arc(position.x, position.y, radius, 0, Math.PI * 2);
      context.fillStyle = point.fill;
      context.strokeStyle = point.stroke;
      context.lineWidth = Math.max(point.strokeWidth * zoom, 1);
      context.globalAlpha = point.opacity;
      context.fill();
      context.stroke();
      context.globalAlpha = 1;
    }
    context.restore();
  }

  /** 在图形层绘制选择、悬停和当前手势的提示 */
  private draw(event: { ctx: CanvasRenderingContext2D }): void {
    // Fabric 仅刷新交互层时也会发出事件，锁标记只和图形画在同一层
    if (event.ctx !== this.canvas.getContext()) {
      return;
    }
    this.drawLocks(event.ctx);
    this.drawMovingControlPoints(event.ctx);
    this.drawPolygon(event.ctx);
    this.drawPen(event.ctx);
    this.drawConstruction(event.ctx);
    if (this.marquee !== null) {
      const bounds = this.marquee;
      const start = new Point(bounds.x, bounds.y).transform(this.canvas.viewportTransform);
      const context = event.ctx;
      context.save();
      context.strokeStyle = HOVER_COLOR;
      context.fillStyle = "#2563eb22";
      const zoom = this.canvas.getZoom();
      context.fillRect(start.x, start.y, bounds.width * zoom, bounds.height * zoom);
      context.strokeRect(start.x, start.y, bounds.width * zoom, bounds.height * zoom);
      context.restore();
    }
    for (const member of this.canvas.getActiveObjects()) {
      if (member.visible && member.opacity > 0) {
        drawSelectionOutline(event.ctx, member, this.canvas.viewportTransform, true);
      }
    }
    const object = this.hovered;
    if (object === null || !object.visible || object.canvas !== this.canvas) {
      return;
    }
    if (this.canvas.getActiveObjects().includes(object)) {
      return;
    }
    drawSelectionOutline(event.ctx, object, this.canvas.viewportTransform, false);
  }
}
