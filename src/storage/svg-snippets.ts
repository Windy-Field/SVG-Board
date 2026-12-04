import { findShape } from "../core/model";
import type { BoardDocument, Point, Shape } from "../core/types";
import { createSvg } from "./files";
import { importSvg } from "./svg-import";
import { SVG_NAMESPACE } from "./svg-image";

// 精简 SVG 代码时保留的数字小数位数
const SVG_NUMBER_SCALE = 100;

/** 精简 SVG 属性中的冗长小数，让导出的源码便于阅读和粘贴复用 */
function compactSvgDecimals(svgMarkup: string): string {
  const xml = new DOMParser().parseFromString(svgMarkup, "image/svg+xml");
  const targetAttributes = [
    "d",
    "points",
    "viewBox",
    "transform",
    "x",
    "y",
    "width",
    "height",
    "x1",
    "y1",
    "x2",
    "y2",
    "cx",
    "cy",
    "r",
    "rx",
    "ry"
  ];
  /** 把匹配到的超长小数保留两位小数 */
  function roundDecimal(match: string): string {
    const parsed = Number(match);
    if (!Number.isFinite(parsed)) {
      return match;
    }
    return String(Math.round(parsed * SVG_NUMBER_SCALE) / SVG_NUMBER_SCALE);
  }
  const elements: Element[] = [xml.documentElement];
  for (const child of xml.documentElement.querySelectorAll("*")) {
    elements.push(child);
  }
  for (const element of elements) {
    for (const name of targetAttributes) {
      const value = element.getAttribute(name);
      if (value !== null) {
        element.setAttribute(name, value.replace(/-?\d+\.\d{3,}/g, roundDecimal));
      }
    }
  }
  return new XMLSerializer().serializeToString(xml.documentElement);
}

/** 生成不含项目私有元数据的精简 SVG 源码，选区非空时只导出所选对象 */
export function createCleanSvg(document: BoardDocument, selectedIds: string[]): string {
  let targetDocument = document;
  if (selectedIds.length > 0) {
    const subset: Shape[] = [];
    for (const id of selectedIds) {
      const shape = findShape(document, id);
      if (shape !== undefined && !shape.hidden) {
        subset.push(structuredClone(shape));
      }
    }
    if (subset.length > 0) {
      targetDocument = {
        format: document.format,
        version: document.version,
        name: document.name,
        width: document.width,
        height: document.height,
        shapes: subset,
        description: "",
        background: document.background
      };
    }
  }
  const raw = createSvg(targetDocument, {
    crop: true,
    transparent: true,
    hideAuxiliary: true,
    includeProject: false
  });
  return compactSvgDecimals(raw);
}

/** 将 SVG 文本解析为画布对象，并按目标中心位置平移对齐 */
export async function parseSvgSnippetToShapes(svgText: string, center?: Point): Promise<Shape[]> {
  const trimmed = svgText.trim();
  if (!trimmed.includes("<svg")) {
    throw new Error("请提供包含 <svg> 标签的矢量代码");
  }
  const xml = new DOMParser().parseFromString(trimmed, "image/svg+xml");
  const root = xml.documentElement;
  if (
    root.localName !== "svg" ||
    (root.namespaceURI !== SVG_NAMESPACE && root.namespaceURI !== null)
  ) {
    throw new Error("SVG 代码格式无效");
  }
  if (root.namespaceURI === null) {
    root.setAttribute("xmlns", SVG_NAMESPACE);
  }
  const imported = await importSvg(root, "snippet.svg");
  if (imported.shapes.length === 0) {
    throw new Error("未能从 SVG 代码解析出图形");
  }
  const groupIds = new Map<string, string>();
  for (const shape of imported.shapes) {
    shape.id = crypto.randomUUID();
    if (shape.group !== "") {
      if (!groupIds.has(shape.group)) {
        groupIds.set(shape.group, crypto.randomUUID());
      }
      shape.group = groupIds.get(shape.group) || "";
    }
  }
  if (center !== undefined) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const shape of imported.shapes) {
      minX = Math.min(minX, shape.x, shape.x + shape.width);
      minY = Math.min(minY, shape.y, shape.y + shape.height);
      maxX = Math.max(maxX, shape.x, shape.x + shape.width);
      maxY = Math.max(maxY, shape.y, shape.y + shape.height);
    }
    if (Number.isFinite(minX)) {
      const offsetX = center.x - (minX + maxX) / 2;
      const offsetY = center.y - (minY + maxY) / 2;
      for (const shape of imported.shapes) {
        shape.x = shape.x + offsetX;
        shape.y = shape.y + offsetY;
      }
    }
  }
  return imported.shapes;
}

/** 将文本复制到系统剪贴板，优先使用现代剪贴板接口并保留回退方案 */
export async function copyTextToClipboard(text: string): Promise<void> {
  if (navigator.clipboard !== undefined && typeof navigator.clipboard.writeText === "function") {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // 权限受限或非安全上下文时回退到隐藏输入框复制
    }
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.append(textarea);
  textarea.select();
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) {
    throw new Error("浏览器未允许写入剪贴板，请手动复制");
  }
}
