import { DEFAULT_ANIMATION_DURATION } from "../core/model";
import type { Shape, SvgAnimationKind } from "../core/types";
import { SVG_NAMESPACE } from "./svg-image";

// 顺序绘制动效时相邻图形的错开延时，单位为秒
const DRAW_STAGGER_DELAY = 0.25;
// 支持 pathLength 归一化的 SVG 基础图形标签
const STROKE_TAGS = new Set(["path", "rect", "circle", "ellipse", "line", "polygon", "polyline"]);

/** 判断整份作品中是否存在启用了 SVG 动效的可见对象 */
export function hasAnimatedShapes(shapes: Shape[]): boolean {
  for (const shape of shapes) {
    if (!shape.hidden && shape.svgAnimation !== undefined && shape.svgAnimation !== "none") {
      return true;
    }
  }
  return false;
}

/** 生成标准 SVG 动画样式表，同时兼容系统减少动态效果设置 */
function animationStylesheet(): string {
  return (
    "@keyframes svg-board-draw {" +
    " from { stroke-dashoffset: 1000; }" +
    " to { stroke-dashoffset: 0; }" +
    " }" +
    " @keyframes svg-board-flow {" +
    " from { stroke-dashoffset: 36; }" +
    " to { stroke-dashoffset: 0; }" +
    " }" +
    " .svg-board-anim-draw {" +
    " stroke-dasharray: 1000;" +
    " stroke-dashoffset: 1000;" +
    " animation-name: svg-board-draw;" +
    " animation-timing-function: ease-in-out;" +
    " animation-fill-mode: forwards;" +
    " }" +
    " .svg-board-anim-flow {" +
    " stroke-dasharray: 10 8;" +
    " animation-name: svg-board-flow;" +
    " animation-timing-function: linear;" +
    " animation-iteration-count: infinite;" +
    " }" +
    " @media (prefers-reduced-motion: reduce) {" +
    " .svg-board-anim-draw, .svg-board-anim-flow {" +
    " animation: none !important;" +
    " stroke-dashoffset: 0 !important;" +
    " }" +
    " }"
  );
}

/** 递归给节点及其内部图形补充 pathLength 和动画类 */
function decorateElement(
  element: Element,
  kind: SvgAnimationKind,
  duration: number,
  delay: number
): void {
  if (kind === "none") {
    return;
  }
  const className = "svg-board-anim-" + kind;
  const targets: Element[] = [];
  if (STROKE_TAGS.has(element.localName)) {
    targets.push(element);
  }
  for (const child of element.querySelectorAll(
    "path, rect, circle, ellipse, line, polygon, polyline"
  )) {
    targets.push(child);
  }
  for (const target of targets) {
    if (kind === "draw") {
      target.setAttribute("pathLength", "1000");
    }
    const existingClass = target.getAttribute("class") || "";
    if (existingClass === "") {
      target.setAttribute("class", className);
    } else {
      target.setAttribute("class", existingClass + " " + className);
    }
    const existingStyle = target.getAttribute("style") || "";
    const timing = "animation-duration: " + duration + "s; animation-delay: " + delay + "s;";
    target.setAttribute("style", existingStyle + " " + timing);
  }
}

/** 将导出 SVG 中的几何元素按顺序匹配模型并注入 CSS 动效样式 */
export function injectSvgAnimations(
  xml: Document,
  shapeSequence: (Shape | null)[],
  forceDrawAll: boolean
): boolean {
  const root = xml.documentElement;
  const visualNodes: Element[] = [];
  for (const child of root.children) {
    const tag = child.localName;
    if (tag === "defs" || tag === "metadata" || tag === "style") {
      continue;
    }
    if (
      tag === "rect" &&
      child.getAttribute("width") === "100%" &&
      child.getAttribute("height") === "100%" &&
      visualNodes.length === 0
    ) {
      continue;
    }
    visualNodes.push(child);
  }
  let animatedCount = 0;
  const count = Math.min(visualNodes.length, shapeSequence.length);
  for (let index = 0; index < count; index = index + 1) {
    const shape = shapeSequence[index];
    if (shape === null) {
      continue;
    }
    let kind: SvgAnimationKind = "none";
    if (shape.svgAnimation !== undefined && shape.svgAnimation !== "none") {
      kind = shape.svgAnimation;
    } else if (forceDrawAll) {
      kind = "draw";
    }
    if (kind === "none") {
      continue;
    }
    let duration = DEFAULT_ANIMATION_DURATION;
    if (shape.animationDuration !== undefined) {
      duration = shape.animationDuration;
    }
    let delay = 0;
    if (kind === "draw" && forceDrawAll) {
      delay = Math.round(animatedCount * DRAW_STAGGER_DELAY * 100) / 100;
    }
    decorateElement(visualNodes[index], kind, duration, delay);
    animatedCount = animatedCount + 1;
  }
  if (animatedCount === 0) {
    return false;
  }
  const styleElement = xml.createElementNS(SVG_NAMESPACE, "style");
  styleElement.textContent = animationStylesheet();
  root.prepend(styleElement);
  return true;
}
