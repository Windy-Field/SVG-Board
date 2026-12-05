import {
  canHaveNameLabel,
  createShape,
  MAX_COORDINATE,
  MAX_NAME_LENGTH,
  MAX_SHAPES,
  nameLabelAnchor
} from "../core/model";
import type { BoardDocument, Point, Shape } from "../core/types";

// 标签相对点心或线中点的默认水平偏移，单位为画布坐标
const LABEL_OFFSET_X = 10;
// 标签相对点心或线中点的默认垂直偏移，负值表示在上方
const LABEL_OFFSET_Y = -30;
// 标签文本框的最小宽度，单位为画布坐标
const LABEL_MIN_WIDTH = 40;
// 标签行高相对字号的比例
const LABEL_LINE_HEIGHT = 1.2;
// 大写和小写共用字母顺序，用完一轮后从 1 开始加后缀
const LABEL_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** 保存对象的标注基准位置和它绕选区中心的角度 */
interface LabelTarget {
  shape: Shape;
  position: Point;
  angle: number;
}

/** 按角度排成逆时针顺序，同方向上的对象按从上到下、从左到右排列 */
function compareLabelAngles(first: LabelTarget, second: LabelTarget): number {
  const difference = first.angle - second.angle;
  if (difference !== 0) {
    return difference;
  }
  if (first.position.y !== second.position.y) {
    return first.position.y - second.position.y;
  }
  return first.position.x - second.position.x;
}

/** 把同一类对象绕自身的中心排序，从最上方的对象开始标注 */
function orderLabelTargets(shapes: Shape[]): Shape[] {
  if (shapes.length < 2) {
    return shapes;
  }
  const targets: LabelTarget[] = [];
  let totalX = 0;
  let totalY = 0;
  let start: LabelTarget | undefined;
  for (const shape of shapes) {
    const position = nameLabelAnchor(shape);
    const target = { shape: shape, position: position, angle: 0 };
    targets.push(target);
    totalX = totalX + position.x;
    totalY = totalY + position.y;
    if (
      start === undefined ||
      position.y < start.position.y ||
      (position.y === start.position.y && position.x < start.position.x)
    ) {
      start = target;
    }
  }
  const centerX = totalX / targets.length;
  const centerY = totalY / targets.length;
  // 画布的纵坐标向下增大，取反后角度才会沿视觉上的逆时针增大
  for (const target of targets) {
    const horizontal = target.position.x - centerX;
    const vertical = centerY - target.position.y;
    target.angle = Math.atan2(vertical, horizontal);
  }
  targets.sort(compareLabelAngles);
  const ordered: Shape[] = [];
  if (start === undefined) {
    return ordered;
  }
  const startIndex = targets.indexOf(start);
  for (let offset = 0; offset < targets.length; offset = offset + 1) {
    const index = (startIndex + offset) % targets.length;
    ordered.push(targets[index].shape);
  }
  return ordered;
}

/** 添加同一类对象的标注，跳过作品中已经用过的字母 */
function labelInOrder(
  document: BoardDocument,
  shapes: Shape[],
  alphabet: string,
  used: Set<string>
): void {
  let index = 0;
  for (const shape of shapes) {
    let name = "";
    while (true) {
      name = alphabet[index % alphabet.length];
      const round = Math.floor(index / alphabet.length);
      if (round > 0) {
        name = name + round;
      }
      index = index + 1;
      if (!used.has(name)) {
        break;
      }
    }
    addNameLabel(document, shape, name);
    used.add(name);
  }
}

/** 给未标注的点和线批量分配字母，画板放不下整批时保留原作品 */
export function addOrderedNameLabels(document: BoardDocument, selection: Shape[]): number {
  const labeled = new Set<string>();
  const used = new Set<string>();
  for (const shape of document.shapes) {
    if (shape.kind === "text" && shape.relation.kind === "label") {
      labeled.add(shape.relation.sources[0]);
      used.add(shape.text);
    }
  }
  const points: Shape[] = [];
  const lines: Shape[] = [];
  for (const shape of selection) {
    if (!canHaveNameLabel(shape) || shape.hidden || labeled.has(shape.id)) {
      continue;
    }
    if (shape.kind === "point") {
      points.push(shape);
    } else {
      lines.push(shape);
    }
    labeled.add(shape.id);
  }
  const count = points.length + lines.length;
  if (document.shapes.length + count > MAX_SHAPES) {
    throw new Error("对象数量已达上限，无法添加整批标注");
  }
  labelInOrder(document, orderLabelTargets(points), LABEL_ALPHABET, used);
  labelInOrder(document, orderLabelTargets(lines), LABEL_ALPHABET.toLowerCase(), used);
  return count;
}

/** 查找目标已有的名称标注，供文字编辑使用 */
export function findNameLabel(document: BoardDocument, id: string): Shape | undefined {
  for (const shape of document.shapes) {
    if (
      shape.kind === "text" &&
      shape.relation.kind === "label" &&
      shape.relation.sources[0] === id
    ) {
      return shape;
    }
  }
  return undefined;
}

/** 将点名建成独立文本框，默认跟随点移动，也可单独调整与隐藏 */
export function addPointLabel(document: BoardDocument, point: Shape): Shape | null {
  if (point.kind !== "point") {
    return null;
  }
  const label = addNameLabel(document, point, point.text);
  if (label !== null) {
    point.text = "";
  }
  return label;
}

/** 为点或线建立跟随标签，无法添加时返回空值 */
function addNameLabel(document: BoardDocument, owner: Shape, text: string): Shape | null {
  if (!canHaveNameLabel(owner) || text === "" || document.shapes.length >= MAX_SHAPES) {
    return null;
  }
  const anchor = nameLabelAnchor(owner);
  // 靠近画布坐标上限时缩小偏移，保证标注能写进存档
  const x = Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, anchor.x + LABEL_OFFSET_X));
  const y = Math.max(-MAX_COORDINATE, Math.min(MAX_COORDINATE, anchor.y + LABEL_OFFSET_Y));
  const label = createShape("text", { x: x, y: y });
  label.name = text.slice(0, MAX_NAME_LENGTH);
  label.text = text;
  label.width = Math.max(LABEL_MIN_WIDTH, text.length * owner.fontSize);
  label.height = owner.fontSize * LABEL_LINE_HEIGHT;
  label.fontSize = owner.fontSize;
  label.fontFamily = owner.fontFamily;
  label.stroke = owner.stroke;
  label.opacity = owner.opacity;
  label.hidden = owner.hidden;
  label.textAlign = "start";
  label.layer = document.shapes.length;
  label.relation = {
    kind: "label",
    sources: [owner.id],
    offsetX: x - anchor.x,
    offsetY: y - anchor.y
  };
  document.shapes.push(label);
  return label;
}

/** 把旧作品中写在点对象里的文字迁移成独立标签 */
export function convertPointLabels(document: BoardDocument): void {
  const shapes = document.shapes.slice();
  for (const shape of shapes) {
    addPointLabel(document, shape);
  }
}
