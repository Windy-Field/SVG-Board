import { Path, util } from "fabric";
import { getBounds, isDependent, isLine } from "../core/model";
import type { BoardDocument, Point, Shape } from "../core/types";
import { regularPoints } from "../objects/shapes";
import { getLinePoints } from "./geometry";
import { outlinePoints } from "./outlines";
import { canAttachPoint } from "./point-attachment";

/** 提取连续有效的轮廓点序列，跳过函数断点和无穷值 */
function validOutlinePoints(shape: Shape): Point[] {
  const raw = outlinePoints(shape);
  const points: Point[] = [];
  for (const point of raw) {
    if (Number.isFinite(point.x) && Number.isFinite(point.y)) {
      points.push(point);
    }
  }
  return points;
}

/** 计算轮廓在指定比例（0 到 1）处的画布坐标与切线角度（单位为度） */
export function pointAndAngleOnShape(
  source: Shape,
  ratio: number
): { x: number; y: number; angle: number } | null {
  const points = validOutlinePoints(source);
  if (points.length < 2) {
    return null;
  }
  const clamped = Math.max(0, Math.min(1, ratio));
  const lengths: number[] = [];
  let total = 0;
  for (let index = 1; index < points.length; index = index + 1) {
    const length = Math.hypot(
      points[index].x - points[index - 1].x,
      points[index].y - points[index - 1].y
    );
    lengths.push(length);
    total = total + length;
  }
  if (total <= 0) {
    return { x: points[0].x, y: points[0].y, angle: 0 };
  }
  const target = clamped * total;
  let walked = 0;
  for (let index = 0; index < lengths.length; index = index + 1) {
    const segLength = lengths[index];
    if (walked + segLength >= target || index === lengths.length - 1) {
      const start = points[index];
      const end = points[index + 1];
      let localRatio = 0;
      if (segLength > 0) {
        localRatio = (target - walked) / segLength;
      }
      const x = start.x + (end.x - start.x) * localRatio;
      const y = start.y + (end.y - start.y) * localRatio;
      const angle = (Math.atan2(end.y - start.y, end.x - start.x) * 180) / Math.PI;
      return { x: x, y: y, angle: angle };
    }
    walked = walked + segLength;
  }
  return null;
}

/** 根据载体图形当前路径更新沿路径排布对象的位置和切线旋转角 */
export function updatePathFollowRelation(shape: Shape, source: Shape): boolean {
  let ratio = 0;
  if (shape.relation.outlinePosition !== undefined) {
    ratio = shape.relation.outlinePosition;
  }
  const sample = pointAndAngleOnShape(source, ratio);
  if (sample === null) {
    return false;
  }
  if (shape.kind === "point") {
    shape.x = sample.x;
    shape.y = sample.y;
    return true;
  }
  shape.x = sample.x - shape.width / 2;
  shape.y = sample.y - shape.height / 2;
  if (shape.relation.followTangent === true) {
    shape.rotation = sample.angle;
  }
  return true;
}

/** 判断图形是否为封闭曲线或封闭外框，用于确定等距排布是否留出首尾间距 */
function isClosedCarrier(shape: Shape): boolean {
  if (
    shape.kind === "rect" ||
    shape.kind === "ellipse" ||
    shape.kind === "diamond" ||
    shape.kind === "polygon"
  ) {
    return true;
  }
  return shape.pathClosed === true;
}

/** 从多选图形中挑出一条作为载体路径，将其余自由图形沿路径等距排列并建立联动 */
export function arrangeSelectionOnPath(document: BoardDocument, selected: Shape[]): number {
  if (selected.length < 2) {
    throw new Error("请同时选择一条路径或轮廓和至少一个要排布的图形");
  }
  let carrier: Shape | undefined;
  for (let index = selected.length - 1; index >= 0; index = index - 1) {
    const candidate = selected[index];
    if (
      candidate.kind === "path" ||
      candidate.kind === "curve" ||
      candidate.kind === "pencil" ||
      candidate.kind === "function" ||
      candidate.kind === "line"
    ) {
      carrier = candidate;
      break;
    }
  }
  if (carrier === undefined) {
    for (let index = selected.length - 1; index >= 0; index = index - 1) {
      if (canAttachPoint(selected[index])) {
        carrier = selected[index];
        break;
      }
    }
  }
  if (carrier === undefined) {
    throw new Error("所选对象中没有可作为排布载体的路径或边框");
  }
  const followers: Shape[] = [];
  for (const item of selected) {
    if (item.id === carrier.id) {
      continue;
    }
    if (item.locked || isDependent(item) || item.kind === "function") {
      throw new Error("待排布的图形不能处于锁定或已有构造关联状态");
    }
    followers.push(item);
  }
  if (followers.length === 0) {
    throw new Error("请除路径外至少再选择一个待排布图形");
  }
  // 确保载体在作品数组中位于跟随对象之前，满足拓扑顺序校验
  const followerIds = new Set<string>();
  for (const item of followers) {
    followerIds.add(item.id);
  }
  const reordered: Shape[] = [];
  let carrierInserted = false;
  for (const item of document.shapes) {
    if (item.id === carrier.id) {
      continue;
    }
    if (followerIds.has(item.id) && !carrierInserted) {
      reordered.push(carrier);
      carrierInserted = true;
    }
    reordered.push(item);
  }
  if (!carrierInserted) {
    reordered.push(carrier);
  }
  document.shapes = reordered;
  const closed = isClosedCarrier(carrier);
  for (let index = 0; index < followers.length; index = index + 1) {
    let ratio = 0.5;
    if (closed) {
      ratio = index / followers.length;
    } else if (followers.length > 1) {
      ratio = index / (followers.length - 1);
    }
    followers[index].relation = {
      kind: "path-follow",
      sources: [carrier.id],
      outlinePosition: ratio,
      followTangent: true
    };
    followers[index].locked = true;
    updatePathFollowRelation(followers[index], carrier);
  }
  return followers.length;
}

/** 将选中文本框绑定到选中路径上，使其沿路径弯曲排布并支持随时解除 */
export function bindTextToPath(selected: Shape[]): Shape {
  if (selected.length !== 2) {
    throw new Error("请同时选择一个文本框和一条路径或线条");
  }
  let textShape: Shape | undefined;
  let carrier: Shape | undefined;
  for (const item of selected) {
    if (item.kind === "text" && textShape === undefined) {
      textShape = item;
    } else if (canAttachPoint(item) && carrier === undefined) {
      carrier = item;
    }
  }
  if (textShape === undefined || carrier === undefined) {
    throw new Error("需要选择一个文本框和一条可用作路径的图形");
  }
  if (textShape.locked) {
    throw new Error("请先解锁文本框");
  }
  const carrierBounds = getBounds(carrier);
  textShape.textPathId = carrier.id;
  textShape.textDirection = "horizontal";
  textShape.x = carrierBounds.x;
  textShape.y = carrierBounds.y;
  textShape.width = Math.max(40, carrierBounds.width);
  textShape.height = Math.max(24, carrierBounds.height);
  textShape.rotation = 0;
  return textShape;
}

/** 将载体图形转换为以自身中心为原点的 SVG 路径文本，供路径文字渲染使用 */
export function shapeToCenteredSvgPath(shape: Shape): string {
  const bounds = getBounds(shape);
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  if (isLine(shape)) {
    const ends = getLinePoints(shape);
    return (
      "M " +
      (ends[0].x - centerX) +
      " " +
      (ends[0].y - centerY) +
      " L " +
      (ends[1].x - centerX) +
      " " +
      (ends[1].y - centerY)
    );
  }
  if (
    (shape.kind === "path" || shape.kind === "curve" || shape.kind === "pencil") &&
    shape.path !== ""
  ) {
    const parsed = util.makePathSimpler(util.parsePath(shape.path));
    const dummy = new Path(shape.path);
    const rawW = Math.max(1, dummy.width);
    const rawH = Math.max(1, dummy.height);
    const scaleX = bounds.width / rawW;
    const scaleY = bounds.height / rawH;
    const offsetX = dummy.pathOffset.x;
    const offsetY = dummy.pathOffset.y;
    dummy.dispose();
    const parts: string[] = [];
    for (const command of parsed) {
      const code = command[0];
      if (code === "M" || code === "L") {
        parts.push(
          code + " " + (command[1] - offsetX) * scaleX + " " + (command[2] - offsetY) * scaleY
        );
      } else if (code === "Q") {
        parts.push(
          "Q " +
            (command[1] - offsetX) * scaleX +
            " " +
            (command[2] - offsetY) * scaleY +
            " " +
            (command[3] - offsetX) * scaleX +
            " " +
            (command[4] - offsetY) * scaleY
        );
      } else if (code === "C") {
        parts.push(
          "C " +
            (command[1] - offsetX) * scaleX +
            " " +
            (command[2] - offsetY) * scaleY +
            " " +
            (command[3] - offsetX) * scaleX +
            " " +
            (command[4] - offsetY) * scaleY +
            " " +
            (command[5] - offsetX) * scaleX +
            " " +
            (command[6] - offsetY) * scaleY
        );
      } else if (code === "Z") {
        parts.push("Z");
      }
    }
    return parts.join(" ");
  }
  if (shape.kind === "polygon") {
    let pts = shape.points;
    if (pts.length < 3) {
      pts = regularPoints(bounds.width, bounds.height, shape.sides);
    }
    const cmds: string[] = [];
    for (let index = 0; index < pts.length; index = index + 1) {
      const px = pts[index].x - bounds.width / 2;
      const py = pts[index].y - bounds.height / 2;
      if (index === 0) {
        cmds.push("M " + px + " " + py);
      } else {
        cmds.push("L " + px + " " + py);
      }
    }
    cmds.push("Z");
    return cmds.join(" ");
  }
  const points = validOutlinePoints(shape);
  if (points.length < 2) {
    return "";
  }
  const cmds: string[] = [];
  for (let index = 0; index < points.length; index = index + 1) {
    const px = points[index].x - centerX;
    const py = points[index].y - centerY;
    if (index === 0) {
      cmds.push("M " + px + " " + py);
    } else {
      cmds.push("L " + px + " " + py);
    }
  }
  return cmds.join(" ");
}
