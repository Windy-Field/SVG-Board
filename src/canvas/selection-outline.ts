import { Circle, Ellipse, Line, Path, Polygon, Rect, util } from "fabric";
import type { FabricObject, TMat2D } from "fabric";
import { SELECTION_COLOR } from "./fabric-shapes";

// 选中描边更粗，方便在复杂图形上辨认当前对象
const SELECTED_OUTLINE_WIDTH = 3.5;
// 悬停描边比选中描边细，单位为屏幕像素
const HOVER_OUTLINE_WIDTH = 1.5;
// 点环与点本身之间的间距，单位为屏幕像素
const POINT_GAP = 3;
// 悬停比选中更浅，便于区分指针位置和已经选中的对象
const HOVER_OPACITY = 0.55;

/** 使用 Fabric 已绘制的局部路径，保留贝塞尔曲线、箭头和旋转圆角 */
function objectPath(object: FabricObject): Path2D {
  const path = new Path2D();
  if (object instanceof Path) {
    const commands = util.joinPath(object.path);
    const original = new Path2D(commands);
    const offset = new DOMMatrix();
    offset.e = -object.pathOffset.x;
    offset.f = -object.pathOffset.y;
    path.addPath(original, offset);
  } else if (object instanceof Line) {
    const ends = object.calcLinePoints();
    path.moveTo(ends.x1, ends.y1);
    path.lineTo(ends.x2, ends.y2);
  } else if (object instanceof Polygon) {
    for (let index = 0; index < object.points.length; index = index + 1) {
      const point = object.points[index];
      const horizontal = point.x - object.pathOffset.x;
      const vertical = point.y - object.pathOffset.y;
      if (index === 0) {
        path.moveTo(horizontal, vertical);
      } else {
        path.lineTo(horizontal, vertical);
      }
    }
    path.closePath();
  } else if (object instanceof Ellipse) {
    path.ellipse(0, 0, object.width / 2, object.height / 2, 0, 0, Math.PI * 2);
  } else if (object instanceof Rect && (object.rx > 0 || object.ry > 0)) {
    const radius = new DOMPoint(object.rx, object.ry);
    path.roundRect(-object.width / 2, -object.height / 2, object.width, object.height, radius);
  } else {
    path.rect(-object.width / 2, -object.height / 2, object.width, object.height);
  }
  return path;
}

/** 沿屏幕上的对象轮廓描边，选中和悬停共用路径 */
export function drawSelectionOutline(
  context: CanvasRenderingContext2D,
  object: FabricObject,
  viewport: TMat2D,
  selected: boolean
): void {
  const objectTransform = object.calcTransformMatrix();
  const matrix = util.multiplyTransformMatrices(viewport, objectTransform);
  const screenPath = new Path2D();
  if (object instanceof Circle) {
    const scale = Math.hypot(matrix[0], matrix[1]);
    const radius = (object.radius + object.strokeWidth / 2) * scale + POINT_GAP;
    screenPath.arc(matrix[4], matrix[5], radius, 0, Math.PI * 2);
  } else {
    const path = objectPath(object);
    screenPath.addPath(path, new DOMMatrix(matrix));
  }

  // 先变换路径再描边，缩放画布时标记线宽不变
  context.save();
  context.strokeStyle = SELECTION_COLOR;
  context.lineWidth = SELECTED_OUTLINE_WIDTH;
  context.lineJoin = "round";
  context.lineCap = "round";
  if (!selected) {
    context.lineWidth = HOVER_OUTLINE_WIDTH;
    context.globalAlpha = HOVER_OPACITY;
  }
  context.stroke(screenPath);
  context.restore();
}
