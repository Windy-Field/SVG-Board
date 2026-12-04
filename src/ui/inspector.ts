import {
  findShape,
  isDependent,
  isLine,
  moveShape,
  resizeShape,
  SHAPE_LABELS,
  MAX_COORDINATE,
  MIN_BOARD_SIZE,
  MAX_BOARD_SIZE,
  MIN_FONT_SIZE,
  MAX_FONT_SIZE
} from "../core/model";
import { commandButton, getElement, refreshIcons } from "./ui";
import type {
  ArrowHeadKind,
  BoardDocument,
  LineCapStyle,
  LineJoinStyle,
  Shape,
  SvgAnimationKind
} from "../core/types";
import { fontOptions } from "./fonts";
import { MAX_CORNER_RADIUS, MAX_POINT_RADIUS, MIN_POINT_RADIUS, DEFAULT_FILL } from "../core/model";
import {
  MAX_NAME_LENGTH,
  MAX_ROTATION,
  MAX_STROKE_WIDTH,
  MAX_SHADOW_BLUR,
  MAX_SHADOW_OFFSET,
  MIN_ANIMATION_DURATION,
  MAX_ANIMATION_DURATION,
  DEFAULT_ANIMATION_DURATION
} from "../core/model";
import { createCleanSvg } from "../storage/svg-snippets";
import {
  isConstructionLine,
  setConstructionLength,
  MIN_CONSTRUCTION_LENGTH,
  MAX_CONSTRUCTION_LENGTH
} from "../geometry/geometry";
import { toMathPoint, toCanvasPoint, MAX_MATH_COORDINATE } from "../math/coordinates";
import { updateFunctionPath } from "../math/plots";
import { MAX_EXPRESSION_LENGTH } from "../math/expressions";
import { readDomainMaximum, readDomainMinimum } from "../math/domain";

// 滑块每次移动的透明度比例和线宽单位
const OPACITY_STEP = 0.01;
const STROKE_WIDTH_STEP = 0.1;
// 默认渐变终色与阴影颜色
const DEFAULT_GRADIENT_END = "#cbd5e1";
const DEFAULT_SHADOW_COLOR = "#0f172a";
const DEFAULT_SHADOW_BLUR = 8;
const DEFAULT_SHADOW_OFFSET = 4;

/** 校验属性控件并更新作品，返回是否需要提交修改 */
export function applyProperty(
  document: BoardDocument,
  selected: Shape[],
  control: HTMLInputElement | HTMLSelectElement
): boolean {
  const property = control.dataset.property;
  if (property === undefined) {
    return false;
  }
  if (control instanceof HTMLInputElement && !control.checkValidity()) {
    control.reportValidity();
    return false;
  }
  const value = Number(control.value);
  if (property === "background") {
    if (!/^#[0-9a-f]{6}$/i.test(control.value)) {
      return false;
    }
    document.background = control.value;
    return true;
  }
  if (property === "boardWidth" || property === "boardHeight") {
    if (!Number.isFinite(value) || value < MIN_BOARD_SIZE || value > MAX_BOARD_SIZE) {
      return false;
    }
    if (property === "boardWidth") {
      document.width = value;
    } else {
      document.height = value;
    }
    return true;
  }
  let target = selected;
  if (control.dataset.object !== undefined) {
    const shape = findShape(document, control.dataset.object);
    if (shape === undefined) {
      return false;
    }
    target = [shape];
  }
  if (target.length !== 1) {
    if (property === "opacity" && Number.isFinite(value) && value >= 0 && value <= 1) {
      for (const shape of target) {
        shape.opacity = value;
      }
      return target.length > 0;
    }
    return false;
  }
  const shape = target[0];
  if (control instanceof HTMLInputElement && control.type === "checkbox") {
    return applyCheckbox(shape, property, control.checked);
  }
  if (property === "domainMinimum" || property === "domainMaximum") {
    return applyDomainBound(shape, property, control.value);
  }
  if (
    control instanceof HTMLInputElement &&
    (control.type === "number" || control.type === "range")
  ) {
    return applyNumber(shape, property, value);
  }
  if (property === "expression" && shape.formula !== undefined) {
    const copy = structuredClone(shape);
    if (copy.formula === undefined) {
      return false;
    }
    copy.formula.expression = control.value;
    copy.formula.coefficients = [];
    copy.formula.degree = 0;
    updateFunctionPath(copy);
    copy.relation = { kind: "none", sources: [] };
    Object.assign(shape, copy);
  } else if (property === "name") {
    shape.name = control.value;
  } else if (property === "stroke") {
    shape.stroke = control.value;
  } else if (property === "fill") {
    shape.fill = control.value;
  } else if (property === "gradientKind") {
    if (
      shape.gradient !== undefined &&
      (control.value === "linear" || control.value === "radial")
    ) {
      shape.gradient.kind = control.value;
    }
  } else if (property === "gradientStart") {
    if (shape.gradient !== undefined && /^#[0-9a-f]{6}$/i.test(control.value)) {
      shape.gradient.startColor = control.value;
    }
  } else if (property === "gradientEnd") {
    if (shape.gradient !== undefined && /^#[0-9a-f]{6}$/i.test(control.value)) {
      shape.gradient.endColor = control.value;
    }
  } else if (property === "shadowColor") {
    if (shape.shadow !== undefined && /^#[0-9a-f]{6}$/i.test(control.value)) {
      shape.shadow.color = control.value;
    }
  } else if (property === "lineCap") {
    shape.lineCap = readCapValue(control.value);
  } else if (property === "lineJoin") {
    shape.lineJoin = readJoinValue(control.value);
  } else if (property === "startHead") {
    shape.startHead = readHeadValue(control.value);
  } else if (property === "endHead") {
    shape.endHead = readHeadValue(control.value);
  } else if (property === "svgAnimation") {
    shape.svgAnimation = readAnimationValue(control.value);
  } else if (property === "fontFamily") {
    shape.fontFamily = control.value;
  } else if (property === "textAlign") {
    shape.textAlign = control.value;
  } else {
    return false;
  }
  return true;
}

/** 校验并转换线帽选项 */
function readCapValue(value: string): LineCapStyle {
  if (value === "butt" || value === "square") {
    return value;
  }
  return "round";
}

/** 校验并转换拐角选项 */
function readJoinValue(value: string): LineJoinStyle {
  if (value === "miter" || value === "bevel") {
    return value;
  }
  return "round";
}

/** 校验并转换 SVG 动效选项 */
function readAnimationValue(value: string): SvgAnimationKind {
  if (value === "draw" || value === "flow") {
    return value;
  }
  return "none";
}

/** 校验并转换线条端头选项 */
function readHeadValue(value: string): ArrowHeadKind {
  if (
    value === "classic" ||
    value === "triangle" ||
    value === "hollow-triangle" ||
    value === "diamond" ||
    value === "circle"
  ) {
    return value;
  }
  return "none";
}

/** 更新一个定义域端点，计算成功后才写回原图形 */
function applyDomainBound(shape: Shape, property: string, value: string): boolean {
  const copy = structuredClone(shape);
  if (copy.formula === undefined) {
    return false;
  }
  const allowInfinite = copy.formula.degree === 0;
  if (property === "domainMinimum") {
    copy.formula.minimum = readDomainMinimum(value, allowInfinite);
  } else {
    copy.formula.maximum = readDomainMaximum(value, allowInfinite);
  }
  updateFunctionPath(copy);
  Object.assign(shape, copy);
  return true;
}

/** 更新数值属性，变形字段必须先检查锁定状态和构造约束 */
function applyNumber(shape: Shape, property: string, value: number): boolean {
  if (!Number.isFinite(value)) {
    return false;
  }
  if (property === "displayLength") {
    return setConstructionLength(shape, value);
  }
  if (
    shape.relation.kind === "point-on-outline" &&
    ["x", "y", "coordinateX", "coordinateY", "width", "height", "rotation"].includes(property)
  ) {
    return false;
  }
  if ((property === "coordinateX" || property === "coordinateY") && !shape.locked) {
    if (Math.abs(value) > MAX_MATH_COORDINATE) {
      return false;
    }
    const position = toMathPoint(shape);
    if (property === "coordinateX") {
      position.x = value;
    } else {
      position.y = value;
    }
    const canvas = toCanvasPoint(position);
    moveShape(shape, canvas.x - shape.x, canvas.y - shape.y);
    shape.relation = { kind: "none", sources: [] };
    return true;
  }
  const fixed = shape.locked || shape.kind === "function";
  if (
    !fixed &&
    isDependent(shape) &&
    ["x", "y", "width", "height", "rotation"].includes(property)
  ) {
    shape.relation = { kind: "none", sources: [] };
  }
  if (property === "x" && !fixed) {
    moveShape(shape, value - shape.x, 0);
  } else if (property === "y" && !fixed) {
    moveShape(shape, 0, value - shape.y);
  } else if ((property === "width" || property === "height") && !fixed) {
    if (!isLine(shape) && value <= 0) {
      throw new Error("图形尺寸必须大于零");
    }
    if (property === "width") {
      resizeShape(shape, value, shape.height);
    } else {
      resizeShape(shape, shape.width, value);
    }
  } else if (property === "rotation" && !fixed) {
    shape.rotation = value;
  } else if (property === "opacity") {
    shape.opacity = value;
  } else if (property === "strokeWidth") {
    shape.strokeWidth = value;
  } else if (property === "fontSize") {
    shape.fontSize = value;
  } else if (property === "cornerRadius" && shape.kind === "rect") {
    shape.cornerRadius = value;
  } else if (property === "pointRadius" && shape.kind === "point") {
    shape.pointRadius = value;
  } else if (property === "gradientAngle" && shape.gradient !== undefined) {
    shape.gradient.angle = value;
  } else if (property === "shadowBlur" && shape.shadow !== undefined) {
    shape.shadow.blur = Math.max(0, Math.min(MAX_SHADOW_BLUR, value));
  } else if (property === "shadowOffsetX" && shape.shadow !== undefined) {
    shape.shadow.offsetX = Math.max(-MAX_SHADOW_OFFSET, Math.min(MAX_SHADOW_OFFSET, value));
  } else if (property === "shadowOffsetY" && shape.shadow !== undefined) {
    shape.shadow.offsetY = Math.max(-MAX_SHADOW_OFFSET, Math.min(MAX_SHADOW_OFFSET, value));
  } else if (property === "animationDuration") {
    shape.animationDuration = Math.max(
      MIN_ANIMATION_DURATION,
      Math.min(MAX_ANIMATION_DURATION, value)
    );
  } else {
    return false;
  }
  return true;
}

/** 生成有刻度和当前数值的滑块，松手后由属性入口提交 */
function rangeField(
  label: string,
  property: string,
  value: number,
  maximum: number,
  step: number
): string {
  const displayed = Math.round(value * 100) / 100;
  return (
    '<label class="property-field range-field"><span>' +
    label +
    '</span><input type="range" data-property="' +
    property +
    '" aria-label="' +
    label +
    '" min="0" max="' +
    maximum +
    '" step="' +
    step +
    '" value="' +
    displayed +
    '" /><output>' +
    displayed +
    "</output></label>"
  );
}

/** 随滑块更新数字，不在拖动中反复重建属性面板 */
export function updateRangeValue(event: Event): void {
  const input = event.target;
  if (
    !(input instanceof HTMLInputElement) ||
    input.type !== "range" ||
    input.dataset.property === undefined
  ) {
    return;
  }
  const output = input.nextElementSibling;
  if (output instanceof HTMLOutputElement) {
    output.value = input.value;
  }
}

/** 普通函数使用文本端点以接受 inf，拟合继续使用数值输入 */
function domainField(
  label: string,
  property: string,
  value: number | string,
  fitted: boolean
): string {
  if (fitted && typeof value === "number") {
    return numberField(label, property, value, -MAX_MATH_COORDINATE, MAX_MATH_COORDINATE, false);
  }
  return (
    '<label class="property-field"><span>' +
    label +
    '</span><input type="text" data-property="' +
    property +
    '" aria-label="' +
    label +
    '" value="' +
    escapeHtml(String(value)) +
    '" /></label>'
  );
}

/** 更新二元状态，无填充使用模型中的 none 表示 */
function applyCheckbox(shape: Shape, property: string, checked: boolean): boolean {
  if (property === "dash") {
    shape.dash = checked;
  } else if (property === "auxiliary") {
    shape.auxiliary = checked;
  } else if (property === "noFill") {
    shape.fill = DEFAULT_FILL;
    if (checked) {
      shape.fill = "none";
    }
  } else if (property === "gradientEnabled") {
    if (checked) {
      let start = shape.fill;
      if (start === "none") {
        start = DEFAULT_FILL;
        shape.fill = DEFAULT_FILL;
      }
      shape.gradient = {
        kind: "linear",
        startColor: start,
        endColor: DEFAULT_GRADIENT_END,
        angle: 0
      };
    } else {
      delete shape.gradient;
    }
  } else if (property === "shadowEnabled") {
    if (checked) {
      shape.shadow = {
        color: DEFAULT_SHADOW_COLOR,
        blur: DEFAULT_SHADOW_BLUR,
        offsetX: 0,
        offsetY: DEFAULT_SHADOW_OFFSET
      };
    } else {
      delete shape.shadow;
    }
  } else {
    return false;
  }
  return true;
}

/** 将用户文字用于 HTML 属性前转义，避免作品内容变成页面结构 */
function escapeHtml(text: string): string {
  const span = document.createElement("span");
  span.textContent = text;
  const escapedQuotes = span.innerHTML.replace(/"/g, "&quot;");
  return escapedQuotes.replace(/'/g, "&#39;");
}

/** 生成数值属性输入，参数明确列出合法范围 */
function numberField(
  label: string,
  property: string,
  value: number,
  minimum: number,
  maximum: number,
  disabled: boolean
): string {
  let state = "";
  if (disabled) {
    state = " disabled";
  }
  return (
    '<label class="property-field"><span>' +
    label +
    '</span><input type="number" data-property="' +
    property +
    '" aria-label="' +
    label +
    '" value="' +
    Math.round(value * 100) / 100 +
    '" min="' +
    minimum +
    '" max="' +
    maximum +
    '" step="any"' +
    state +
    " /></label>"
  );
}

/** 生成对象状态复选框，保持原生键盘与屏幕阅读器行为 */
function checkboxField(label: string, property: string, checked: boolean): string {
  let state = "";
  if (checked) {
    state = " checked";
  }
  return (
    '<label class="checkbox-field"><input type="checkbox" data-property="' +
    property +
    '"' +
    state +
    " />" +
    label +
    "</label>"
  );
}

/** 生成一个颜色属性，透明值使用独立复选框表示 */
function colorField(label: string, property: string, value: string): string {
  let color = value;
  if (value === "none") {
    color = "#ffffff";
  }
  return (
    '<label class="color-field"><span>' +
    label +
    '</span><input type="color" data-property="' +
    property +
    '" aria-label="' +
    label +
    '" value="' +
    color +
    '" /><span class="color-code">' +
    value.toUpperCase() +
    "</span></label>"
  );
}

/** 生成当前作品或选区的 SVG 源码双向编辑区块 */
function renderSvgCodeSection(document: BoardDocument, selected: Shape[]): string {
  const selectedIds: string[] = [];
  for (const shape of selected) {
    selectedIds.push(shape.id);
  }
  let code = "";
  if (typeof DOMParser !== "undefined") {
    try {
      code = createCleanSvg(document, selectedIds);
    } catch {
      code = "";
    }
  }
  return (
    '<section class="property-section"><h2>SVG 源码</h2>' +
    '<textarea id="svg-source-editor" class="svg-source-editor" aria-label="SVG 源码" rows="5">' +
    escapeHtml(code) +
    "</textarea>" +
    '<div class="multi-actions">' +
    '<button type="button" data-action="copy-svg-selection">复制 SVG</button>' +
    '<button type="button" data-action="apply-svg-source">应用源码</button>' +
    "</div></section>"
  );
}

/** 生成多页画板管理区块，单页作品保持简洁并可按需新增页面 */
function renderPagesSection(document: BoardDocument): string {
  let listMarkup = "";
  if (document.pages !== undefined && document.pages.length > 0) {
    listMarkup = '<div class="page-list">';
    for (const page of document.pages) {
      let rowClass = "page-item";
      if (page.id === document.activePageId) {
        rowClass = "page-item active";
      }
      listMarkup =
        listMarkup +
        '<div class="' +
        rowClass +
        '"><button type="button" data-page-id="' +
        escapeHtml(page.id) +
        '">' +
        escapeHtml(page.name) +
        '</button><button type="button" class="icon-button" data-delete-page="' +
        escapeHtml(page.id) +
        '" aria-label="删除页面" title="删除页面"><i data-lucide="trash-2" aria-hidden="true"></i></button></div>';
    }
    listMarkup = listMarkup + "</div>";
  }
  return (
    '<section class="property-section"><h2>多页画板</h2>' +
    listMarkup +
    '<div class="multi-actions"><button type="button" data-action="page-add">新建页面</button><button type="button" data-action="page-duplicate">复制当前页</button></div></section>'
  );
}

/** 无选区时显示画板尺寸、多页管理和源码 */
function renderBoardProperties(document: BoardDocument): string {
  return (
    '<section class="property-section"><div class="section-title"><h2>画板</h2><span>01</span></div><div class="property-grid">' +
    numberField("画板宽度", "boardWidth", document.width, MIN_BOARD_SIZE, MAX_BOARD_SIZE, false) +
    numberField("画板高度", "boardHeight", document.height, MIN_BOARD_SIZE, MAX_BOARD_SIZE, false) +
    "</div>" +
    colorField("画布颜色", "background", document.background) +
    "</section>" +
    renderPagesSection(document) +
    renderSvgCodeSection(document, [])
  );
}

/** 用真实对象信息生成属性面板，几何约束对象禁用自由变形 */
export function renderProperties(document: BoardDocument, selected: Shape[]): void {
  const panel = getElement("properties-panel");
  if (selected.length === 0) {
    panel.innerHTML = renderBoardProperties(document);
    refreshIcons();
    return;
  }
  if (selected.length > 1) {
    let symbolSyncButton = "";
    if (selected[0].symbolId !== undefined) {
      symbolSyncButton = '<button type="button" data-action="sync-symbol">同步同名组件</button>';
    }
    panel.innerHTML =
      '<section class="property-section"><h2>已选择 ' +
      selected.length +
      " 个对象</h2>" +
      rangeField("透明度", "opacity", selected[0].opacity, 1, OPACITY_STEP) +
      '<div class="multi-actions"><button type="button" data-action="group">组合</button><button type="button" data-action="ungroup">取消组合</button><button type="button" data-action="align-left">左对齐</button><button type="button" data-action="align-top">顶对齐</button><button type="button" data-action="distribute">水平等距</button><button type="button" data-action="same-width">统一宽度</button><button type="button" data-action="flip-horizontal">水平翻转</button><button type="button" data-action="flip-vertical">垂直翻转</button><button type="button" data-action="open-array">阵列复制</button><button type="button" data-action="save-symbol">存为组件</button>' +
      symbolSyncButton +
      '<button type="button" data-action="boolean-union">布尔并集</button><button type="button" data-action="boolean-subtract">布尔减去</button><button type="button" data-action="boolean-intersect">布尔交集</button><button type="button" data-action="boolean-exclude">布尔异或</button><button type="button" data-action="arrange-on-path">沿路径排布</button><button type="button" data-action="bind-text-path">文字贴合路径</button></div></section>' +
      renderSvgCodeSection(document, selected);
    return;
  }
  const shape = selected[0];
  const fixed =
    shape.locked || shape.kind === "function" || shape.relation.kind === "point-on-outline";
  const point = shape.kind === "point";
  let markup =
    '<section class="property-section"><div class="section-title"><h2>' +
    SHAPE_LABELS[shape.kind] +
    "</h2><span>" +
    commandButton("delete", "删除对象", "trash-2") +
    "</span></div>";
  markup =
    markup +
    '<label class="property-field"><span>对象名称</span><input data-property="name" aria-label="对象名称" maxlength="' +
    MAX_NAME_LENGTH +
    '" value="' +
    escapeHtml(shape.name) +
    '" /></label><div class="property-grid">';
  markup = markup + numberField("X", "x", shape.x, -MAX_COORDINATE, MAX_COORDINATE, fixed);
  markup = markup + numberField("Y", "y", shape.y, -MAX_COORDINATE, MAX_COORDINATE, fixed);
  if (shape.coordinatePoint) {
    const position = toMathPoint(shape);
    markup =
      markup +
      numberField(
        "坐标 x",
        "coordinateX",
        position.x,
        -MAX_MATH_COORDINATE,
        MAX_MATH_COORDINATE,
        fixed
      ) +
      numberField(
        "坐标 y",
        "coordinateY",
        position.y,
        -MAX_MATH_COORDINATE,
        MAX_MATH_COORDINATE,
        fixed
      );
  }
  markup =
    markup +
    numberField("宽度", "width", shape.width, -MAX_COORDINATE, MAX_COORDINATE, fixed || point);
  markup =
    markup +
    numberField("高度", "height", shape.height, -MAX_COORDINATE, MAX_COORDINATE, fixed || point);
  markup =
    markup +
    numberField(
      "旋转角度",
      "rotation",
      shape.rotation,
      -MAX_ROTATION,
      MAX_ROTATION,
      fixed || point
    );
  if (isConstructionLine(shape)) {
    markup =
      markup +
      numberField(
        "显示长度",
        "displayLength",
        Math.hypot(shape.width, shape.height),
        MIN_CONSTRUCTION_LENGTH,
        MAX_CONSTRUCTION_LENGTH,
        false
      );
  }
  markup = markup + rangeField("透明度", "opacity", shape.opacity, 1, OPACITY_STEP);
  if (shape.kind === "svg-image") {
    panel.innerHTML =
      markup + "</div>" + checkboxField("辅助对象", "auxiliary", shape.auxiliary) + "</section>";
    refreshIcons();
    return;
  }
  markup = markup + '</div></section><section class="property-section"><h2>外观</h2>';
  markup = markup + colorField("描边 / 文字", "stroke", shape.stroke);
  if (shape.kind === "rect") {
    markup =
      markup +
      numberField("圆角", "cornerRadius", shape.cornerRadius, 0, MAX_CORNER_RADIUS, shape.locked);
  }
  if (shape.kind === "point") {
    markup =
      markup +
      numberField(
        "点半径",
        "pointRadius",
        shape.pointRadius,
        MIN_POINT_RADIUS,
        MAX_POINT_RADIUS,
        shape.locked
      );
  }
  if (
    !isLine(shape) &&
    shape.kind !== "pencil" &&
    shape.kind !== "text" &&
    shape.kind !== "function" &&
    (shape.kind !== "curve" || shape.pathClosed === true)
  ) {
    markup = markup + colorField("填充", "fill", shape.fill);
    markup = markup + checkboxField("无填充", "noFill", shape.fill === "none");
    markup = markup + checkboxField("渐变填充", "gradientEnabled", shape.gradient !== undefined);
    if (shape.gradient !== undefined) {
      markup =
        markup +
        '<label class="property-field"><span>渐变方式</span><select data-property="gradientKind" aria-label="渐变方式"><option value="linear">线性渐变</option><option value="radial">径向渐变</option></select></label>' +
        colorField("起始色", "gradientStart", shape.gradient.startColor) +
        colorField("结束色", "gradientEnd", shape.gradient.endColor) +
        numberField(
          "渐变角度",
          "gradientAngle",
          shape.gradient.angle,
          -MAX_ROTATION,
          MAX_ROTATION,
          false
        );
    }
  }
  markup =
    markup +
    '<div class="property-grid">' +
    rangeField("线宽", "strokeWidth", shape.strokeWidth, MAX_STROKE_WIDTH, STROKE_WIDTH_STEP) +
    numberField("字号", "fontSize", shape.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE, false) +
    "</div>";
  markup =
    markup +
    '<div class="property-grid">' +
    '<label class="property-field"><span>线帽</span><select data-property="lineCap" aria-label="线帽"><option value="round">圆头</option><option value="butt">平头</option><option value="square">方头</option></select></label>' +
    '<label class="property-field"><span>拐角</span><select data-property="lineJoin" aria-label="拐角"><option value="round">圆角</option><option value="miter">尖角</option><option value="bevel">斜角</option></select></label>' +
    "</div>";
  if (
    shape.kind === "arrow" ||
    shape.kind === "connector" ||
    (shape.kind === "line" && shape.lineType === "segment")
  ) {
    const headOptions =
      '<option value="none">无</option><option value="classic">开放箭头</option><option value="triangle">实心三角</option><option value="hollow-triangle">空心三角</option><option value="diamond">菱形</option><option value="circle">圆点</option>';
    markup =
      markup +
      '<div class="property-grid">' +
      '<label class="property-field"><span>起点样式</span><select data-property="startHead" aria-label="起点样式">' +
      headOptions +
      "</select></label>" +
      '<label class="property-field"><span>终点样式</span><select data-property="endHead" aria-label="终点样式">' +
      headOptions +
      "</select></label>" +
      "</div>";
  }
  markup =
    markup +
    '<div class="checkbox-row">' +
    checkboxField("虚线", "dash", shape.dash) +
    checkboxField("辅助对象", "auxiliary", shape.auxiliary) +
    checkboxField("阴影", "shadowEnabled", shape.shadow !== undefined) +
    "</div>";
  if (shape.shadow !== undefined) {
    markup =
      markup +
      colorField("阴影颜色", "shadowColor", shape.shadow.color) +
      '<div class="property-grid">' +
      numberField("模糊", "shadowBlur", shape.shadow.blur, 0, MAX_SHADOW_BLUR, false) +
      numberField(
        "水平偏移",
        "shadowOffsetX",
        shape.shadow.offsetX,
        -MAX_SHADOW_OFFSET,
        MAX_SHADOW_OFFSET,
        false
      ) +
      numberField(
        "垂直偏移",
        "shadowOffsetY",
        shape.shadow.offsetY,
        -MAX_SHADOW_OFFSET,
        MAX_SHADOW_OFFSET,
        false
      ) +
      "</div>";
  }
  let duration = DEFAULT_ANIMATION_DURATION;
  if (shape.animationDuration !== undefined) {
    duration = shape.animationDuration;
  }
  markup =
    markup +
    '<div class="property-grid">' +
    '<label class="property-field"><span>SVG 动画</span><select data-property="svgAnimation" aria-label="SVG 动画"><option value="none">无</option><option value="draw">描边绘制</option><option value="flow">虚线流动</option></select></label>' +
    numberField(
      "时长(秒)",
      "animationDuration",
      duration,
      MIN_ANIMATION_DURATION,
      MAX_ANIMATION_DURATION,
      false
    ) +
    "</div></section>";
  if (shape.formula !== undefined) {
    markup =
      markup +
      '<section class="property-section"><h2>函数</h2><label class="property-field"><span>y =</span><input class="function-expression" data-property="expression" aria-label="函数解析式" maxlength="' +
      MAX_EXPRESSION_LENGTH +
      '" value="' +
      escapeHtml(shape.formula.expression) +
      '" /></label><div class="property-grid">' +
      domainField("起始 x", "domainMinimum", shape.formula.minimum, shape.formula.degree > 0) +
      domainField("结束 x", "domainMaximum", shape.formula.maximum, shape.formula.degree > 0) +
      "</div></section>";
  }
  if (shape.kind !== "text") {
    let editButton =
      '<button type="button" class="text-button" data-action="edit-text">编辑</button>';
    if (shape.kind === "function") {
      editButton = "";
    }
    markup =
      markup +
      '<section class="property-section"><div class="section-title"><h2>文字</h2>' +
      editButton +
      '</div><label class="property-field"><span>字体</span><select data-property="fontFamily" aria-label="字体">' +
      fontOptions() +
      '</select></label><label class="property-field"><span>对齐</span><select data-property="textAlign" aria-label="文字对齐"><option value="start">左对齐</option><option value="middle">居中</option><option value="end">右对齐</option></select></label></section>';
  }
  if (
    !fixed &&
    (shape.kind === "path" ||
      shape.kind === "curve" ||
      shape.kind === "pencil" ||
      shape.kind === "polygon" ||
      shape.kind === "rect")
  ) {
    let pathButtons = "";
    if (shape.kind === "polygon" || shape.kind === "rect" || shape.kind === "pencil") {
      pathButtons =
        pathButtons + '<button type="button" data-action="convert-to-path">转为路径</button>';
    }
    if (shape.kind === "pencil" || shape.kind === "path" || shape.kind === "curve") {
      pathButtons =
        pathButtons + '<button type="button" data-action="path-smooth">平滑路径</button>';
    }
    if (shape.kind === "path" || shape.kind === "curve") {
      pathButtons =
        pathButtons +
        '<button type="button" data-action="path-add-node">插入节点</button>' +
        '<button type="button" data-action="path-remove-node">删末节点</button>' +
        '<button type="button" data-action="path-toggle-smooth">平滑/尖角</button>' +
        '<button type="button" data-action="path-toggle-closed">闭合/断开</button>';
    }
    if (pathButtons !== "") {
      markup =
        markup +
        '<section class="property-section"><h2>路径与节点</h2><div class="multi-actions">' +
        pathButtons +
        "</div></section>";
    }
  }
  let transformButtons =
    '<button type="button" data-action="open-array">阵列复制</button><button type="button" data-action="save-symbol">存为组件</button>';
  if (!fixed) {
    transformButtons =
      '<button type="button" data-action="flip-horizontal">水平翻转</button><button type="button" data-action="flip-vertical">垂直翻转</button>' +
      transformButtons;
  }
  if (shape.symbolId !== undefined) {
    transformButtons =
      transformButtons + '<button type="button" data-action="sync-symbol">同步同名组件</button>';
  }
  if (shape.kind === "text" && shape.textPathId !== undefined) {
    transformButtons =
      transformButtons +
      '<button type="button" data-action="unbind-text-path">解除路径文字</button>';
  }
  markup =
    markup +
    '<section class="property-section"><h2>变换与组件</h2><div class="multi-actions">' +
    transformButtons +
    "</div></section>";
  if (isDependent(shape)) {
    let relationship = shape.relation.kind.toString();
    if (shape.relation.kind === "point-on-outline") {
      relationship = "沿边框或曲线移动";
    } else if (shape.relation.kind === "reflect") {
      relationship = "对称构造";
    }
    const names: string[] = [];
    for (const id of shape.relation.sources) {
      const source = findShape(document, id);
      if (source !== undefined) {
        names.push(source.name);
      }
    }
    markup =
      markup +
      '<section class="property-section relationship"><h2>构造关系</h2><p>' +
      escapeHtml(relationship) +
      "</p><p>" +
      escapeHtml(names.join("、")) +
      "</p></section>";
  }
  markup = markup + renderSvgCodeSection(document, selected);
  panel.innerHTML = markup;
  for (const control of panel.querySelectorAll("[data-property]")) {
    if (control instanceof HTMLElement) {
      control.dataset.object = shape.id;
    }
  }
  const font = panel.querySelector('[data-property="fontFamily"]');
  const align = panel.querySelector('[data-property="textAlign"]');
  const gradientKind = panel.querySelector('[data-property="gradientKind"]');
  const lineCap = panel.querySelector('[data-property="lineCap"]');
  const lineJoin = panel.querySelector('[data-property="lineJoin"]');
  const startHead = panel.querySelector('[data-property="startHead"]');
  const endHead = panel.querySelector('[data-property="endHead"]');
  const svgAnimation = panel.querySelector('[data-property="svgAnimation"]');
  if (font instanceof HTMLSelectElement) {
    font.value = shape.fontFamily;
  }
  if (align instanceof HTMLSelectElement) {
    align.value = shape.textAlign;
  }
  if (gradientKind instanceof HTMLSelectElement && shape.gradient !== undefined) {
    gradientKind.value = shape.gradient.kind;
  }
  if (lineCap instanceof HTMLSelectElement) {
    lineCap.value = shape.lineCap || "round";
  }
  if (lineJoin instanceof HTMLSelectElement) {
    let joinValue = "round";
    if (shape.kind === "arrow" || shape.kind === "connector") {
      joinValue = "miter";
    }
    if (shape.lineJoin !== undefined) {
      joinValue = shape.lineJoin;
    }
    lineJoin.value = joinValue;
  }
  if (startHead instanceof HTMLSelectElement) {
    startHead.value = shape.startHead || "none";
  }
  if (endHead instanceof HTMLSelectElement) {
    let endValue = "none";
    if (shape.kind === "arrow" || shape.kind === "connector") {
      endValue = "classic";
    }
    if (shape.endHead !== undefined) {
      endValue = shape.endHead;
    }
    endHead.value = endValue;
  }
  if (svgAnimation instanceof HTMLSelectElement) {
    svgAnimation.value = shape.svgAnimation || "none";
  }
  refreshIcons();
}
