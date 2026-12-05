import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Circle,
  Copy,
  Diamond,
  Download,
  FolderOpen,
  Grid3x3,
  Link2,
  Magnet,
  Maximize,
  Minus,
  MousePointer2,
  Pentagon,
  Pencil,
  Plus,
  Redo2,
  Save,
  Slash,
  Square,
  Trash2,
  Type,
  Undo2,
  Ungroup,
  X,
  SunMoon,
  createIcons
} from "lucide";
import { Equal, GitCommitHorizontal, TextCursorInput, LockKeyhole } from "lucide";
import { Eye, EyeOff, LockOpen } from "lucide";
import {
  Bold,
  Italic,
  Underline,
  Dot,
  RectangleHorizontal,
  PenTool,
  Spline,
  BookOpen
} from "lucide";
import { isGroupedTool } from "./tool-definitions";
import { createTextToolbar } from "./text-toolbar";
import { setupToolGroups } from "./tool-groups";
import type { Tool } from "../core/types";
import packageInfo from "../../package.json";
import { mountBrandIcon } from "./branding";
import {
  MIN_POLYGON_SIDES,
  MAX_REGULAR_SIDES,
  DEFAULT_POLYGON_SIDES,
  DEFAULT_STROKE,
  BOARD_WIDTH,
  BOARD_HEIGHT,
  MAX_ARRAY_COUNT
} from "../core/model";
import { AlignLeft, AlignCenter, AlignRight, ChevronDown } from "lucide";
import { setupArchivePicker } from "./archive-picker";
import { setupPagePicker } from "./page-picker";
import { MAX_NAME_LENGTH, MAX_TEXT_LENGTH, MAX_DESCRIPTION_LENGTH } from "../core/model";
import { Axis3d, ChartSpline, ChartScatter } from "lucide";
import { History, Play, Pause, SkipBack, SkipForward } from "lucide";
import { Shapes, FlipHorizontal2, ListOrdered } from "lucide";
import { setupComponentPicker } from "./component-picker";

// 日期时间刷新间隔，单位为毫秒
const CLOCK_INTERVAL = 1000;
// 状态栏显示时间所用的时区
const CLOCK_TIME_ZONE = "Asia/Shanghai";
// 日期时间的显示字段与格式
const CLOCK_FORMAT = new Intl.DateTimeFormat("sv-SE", {
  timeZone: CLOCK_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23"
});

/** 工具栏按钮的配置，图标名与 Lucide 的公开名称一致 */
interface ToolDefinition {
  tool: Tool;
  label: string;
  icon: string;
}

// 左侧工具栏的顺序、名称与图标，分组后的工具只保留一个入口
const TOOLS: ToolDefinition[] = [
  { tool: "select", label: "选择", icon: "mouse-pointer-2" },
  { tool: "point", label: "几何点", icon: "dot" },
  { tool: "line", label: "线段", icon: "slash" },
  { tool: "rect", label: "矩形", icon: "rectangle-horizontal" },
  { tool: "diamond", label: "判断框", icon: "diamond" },
  { tool: "polygon", label: "正多边形", icon: "pentagon" },
  { tool: "ellipse", label: "椭圆", icon: "circle" },
  { tool: "arrow", label: "箭头", icon: "arrow-up-right" },
  { tool: "connector", label: "连接线", icon: "link-2" },
  { tool: "function", label: "函数绘制", icon: "chart-spline" },
  { tool: "fit", label: "点拟合", icon: "chart-scatter" },
  { tool: "pencil", label: "自由画笔", icon: "pencil" },
  { tool: "text", label: "文字", icon: "type" }
];

/** 更新左下角的北京时间，使用 time 元素同时保留机器可读的时间 */
function updateClock(): void {
  const element = getElement("current-time");
  const now = new Date();
  element.textContent = CLOCK_FORMAT.format(now);
  element.setAttribute("datetime", now.toISOString());
}

/** 返回工具图标，几何专用图标沿用工具栏的线宽和尺寸 */
function icon(name: string): string {
  if (name === "angle-bisector") {
    // 中间的斜线与两段等大的角弧共同表示平分夹角
    return (
      '<svg class="lucide" data-geometry-icon="bisector" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M4 4v16h16"/>' +
      '<path d="M4 20L20 4"/>' +
      '<path d="M4 12a8 8 0 0 1 5 1.75M10.25 15A8 8 0 0 1 12 20"/>' +
      "</svg>"
    );
  }
  return '<i data-lucide="' + name + '" aria-hidden="true"></i>';
}

/** 创建带无障碍名称和悬停说明的命令按钮 */
export function commandButton(action: string, label: string, iconName: string): string {
  return (
    '<button type="button" class="icon-button" data-action="' +
    action +
    '" aria-label="' +
    label +
    '" title="' +
    label +
    '">' +
    icon(iconName) +
    "</button>"
  );
}

/** 用运行时检查获取必需元素，缺失时报告具体编号 */
export function getElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (element === null) {
    throw new Error("界面缺少元素：" + id);
  }
  return element;
}

/** 按编号取得对话框，验证元素类型后再调用模态接口 */
export function getDialog(id: string): HTMLDialogElement {
  const dialog = getElement(id);
  if (!(dialog instanceof HTMLDialogElement)) {
    throw new Error("对话框类型不正确：" + id);
  }
  return dialog;
}

/** 获取输入控件，通过真实类型检查替代强制类型断言 */
export function getInput(id: string): HTMLInputElement {
  const element = getElement(id);
  if (!(element instanceof HTMLInputElement)) {
    throw new Error("界面输入控件不正确：" + id);
  }
  return element;
}

/** 替换新生成的图标标记，使用单一图标库保持线条一致 */
export function refreshIcons(): void {
  createIcons({
    icons: {
      ArrowDown: ArrowDown,
      ArrowUp: ArrowUp,
      ArrowUpRight: ArrowUpRight,
      Circle: Circle,
      Copy: Copy,
      Diamond: Diamond,
      Download: Download,
      FolderOpen: FolderOpen,
      Grid3x3: Grid3x3,
      Link2: Link2,
      Magnet: Magnet,
      Maximize: Maximize,
      Minus: Minus,
      MousePointer2: MousePointer2,
      Pentagon: Pentagon,
      Pencil: Pencil,
      Plus: Plus,
      Redo2: Redo2,
      Save: Save,
      Slash: Slash,
      Square: Square,
      Trash2: Trash2,
      Type: Type,
      Undo2: Undo2,
      Ungroup: Ungroup,
      X: X,
      SunMoon: SunMoon,
      Equal: Equal,
      GitCommitHorizontal: GitCommitHorizontal,
      TextCursorInput: TextCursorInput,
      LockKeyhole: LockKeyhole,
      LockOpen: LockOpen,
      Eye: Eye,
      EyeOff: EyeOff,
      Bold: Bold,
      Italic: Italic,
      Underline: Underline,
      Dot: Dot,
      RectangleHorizontal: RectangleHorizontal,
      PenTool: PenTool,
      Spline: Spline,
      BookOpen: BookOpen,
      AlignLeft: AlignLeft,
      AlignCenter: AlignCenter,
      AlignRight: AlignRight,
      ChevronDown: ChevronDown,
      Axis3d: Axis3d,
      ChartSpline: ChartSpline,
      ChartScatter: ChartScatter,
      History: History,
      Play: Play,
      Pause: Pause,
      SkipBack: SkipBack,
      SkipForward: SkipForward,
      Shapes: Shapes,
      FlipHorizontal2: FlipHorizontal2,
      ListOrdered: ListOrdered
    }
  });
}

/** 构建编辑器固定区域，动态对象和属性内容由各自模块更新 */
export function mountInterface(): void {
  mountBrandIcon();
  const app = getElement("app");
  let toolButtons = "";
  for (const definition of TOOLS) {
    if (definition.tool === "arrow" || definition.tool === "connector") {
      continue;
    }
    let group = "";
    let badge = "";
    if (definition.tool === "line") {
      group = ' data-tool-group="lines" aria-haspopup="true" aria-expanded="false"';
      badge = '<span class="tool-more" aria-hidden="true"></span>';
    }
    if (definition.tool === "point") {
      group = ' data-tool-group="points" aria-haspopup="true" aria-expanded="false"';
      badge = '<span class="tool-more" aria-hidden="true"></span>';
    }
    if (definition.tool === "text") {
      group = ' data-tool-group="text" aria-haspopup="true" aria-expanded="false"';
      badge = '<span class="tool-more" aria-hidden="true"></span>';
    }
    if (definition.tool === "rect") {
      group = ' data-tool-group="rectangles" aria-haspopup="true" aria-expanded="false"';
      badge = '<span class="tool-more" aria-hidden="true"></span>';
    }
    if (definition.tool === "polygon") {
      group = ' data-tool-group="polygons" aria-haspopup="true" aria-expanded="false"';
      badge = '<span class="tool-more" aria-hidden="true"></span>';
    }
    if (definition.tool === "ellipse") {
      group = ' data-tool-group="ellipses" aria-haspopup="true" aria-expanded="false"';
      badge = '<span class="tool-more" aria-hidden="true"></span>';
    }
    toolButtons =
      toolButtons +
      '<button type="button" class="tool-button" data-tool="' +
      definition.tool +
      '" aria-label="' +
      definition.label +
      '" title="' +
      definition.label +
      '" aria-pressed="false"' +
      group +
      ">" +
      icon(definition.icon) +
      badge +
      "</button>";
  }
  const constructions = [
    { action: "segment", label: "两点直线", icon: "git-commit-horizontal" },
    { action: "intersection", label: "交点", icon: "crosshair" },
    { action: "midpoint", label: "中点", icon: "git-commit-horizontal" },
    { action: "parallel", label: "平行线", icon: "equal" },
    { action: "perpendicular", label: "垂线", icon: "plus" },
    { action: "bisector", label: "角平分线", icon: "angle-bisector" },
    { action: "reflect", label: "对称轴", icon: "flip-horizontal-2" }
  ];
  let constructionButtons = "";
  for (const construction of constructions) {
    let button = commandButton(
      "construct-" + construction.action,
      construction.label,
      construction.icon
    );
    if (construction.action === "intersection") {
      button = button.replace(
        icon(construction.icon),
        '<svg class="lucide" data-geometry-icon="intersection" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3 6l18 12M6 21L18 3"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/></svg>'
      );
    }
    if (construction.action === "midpoint") {
      button = button.replace(
        icon(construction.icon),
        '<svg class="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M3 12h6m6 0h6M3 9v6m18-6v6"/><circle cx="12" cy="12" r="3"/></svg>'
      );
    }
    if (construction.action === "perpendicular") {
      button = button.replace(
        icon(construction.icon),
        '<svg class="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 19h18M12 4v15m0-5h5v5"/><circle cx="12" cy="4" r="1"/></svg>'
      );
    }
    constructionButtons = constructionButtons + button;
  }
  app.innerHTML = `
    <header class="topbar">
      <div class="header-identity">
        <div class="brand"><span class="brand-symbol">${icon("pen-tool")}</span><h1>SVG<span>Board</span></h1></div>
        <div class="document-heading"><input id="document-name" aria-label="作品名称" maxlength="${MAX_NAME_LENGTH}" /><span id="save-status" role="status"></span></div>
      </div>
      <div class="file-actions" role="group" aria-label="文件操作">
        <div class="archive-picker">
          <button type="button" id="archive-select" role="combobox" aria-label="画图存档" aria-haspopup="listbox" aria-expanded="false" aria-controls="archive-options" popovertarget="archive-options">
            <span id="archive-label"></span>${icon("chevron-down")}
          </button>
        </div>
        ${commandButton("open-archive-order", "存档排序", "list-ordered")}
        ${commandButton("new", "新建画板", "plus")}
        ${commandButton("open", "打开作品", "folder-open")}
        ${commandButton("save", "保存项目", "save")}
        ${commandButton("delete-archive", "删除当前存档", "trash-2")}
      </div>
      <div class="header-workspace" role="group" aria-label="编辑与视图">
        ${commandButton("undo", "撤销", "undo-2")}
        ${commandButton("redo", "重做", "redo-2")}
        <button type="button" class="icon-button" id="readonly-button" data-action="readonly" aria-label="只读模式" title="只读模式" aria-pressed="false">${icon("lock-keyhole")}</button>
        <button type="button" class="icon-button" id="snap-button" data-action="snap" aria-label="自动吸附" title="自动吸附" aria-pressed="true">${icon("magnet")}</button>
        <button type="button" class="icon-button" id="grid-button" data-action="grid" aria-label="显示网格" title="显示网格" aria-pressed="true">${icon("grid-3x3")}</button>
        <button type="button" class="icon-button" id="axes-button" data-action="axes" aria-label="显示坐标轴" title="显示坐标轴" aria-pressed="true">${icon("axis-3d")}</button>
        <button type="button" class="icon-button" id="theme-button" data-action="toggle-theme" aria-label="切换深色模式" title="切换深色模式" aria-pressed="true">${icon("sun-moon")}</button>
      </div>
      <button type="button" class="primary-button header-export" data-action="export" aria-label="导出" title="导出">${icon("download")}<span>导出</span></button>
    </header>
    <main class="workspace">
      <nav class="tools" aria-label="绘图工具">${toolButtons}<div class="tool-divider"></div><div class="geometry-tools" role="group" aria-label="几何构造">${constructionButtons}</div><div class="tool-divider"></div><button type="button" id="component-picker-button" class="tool-button" popovertarget="component-picker" aria-controls="component-picker" aria-expanded="false" aria-label="组件库" title="组件库">${icon("shapes")}<span class="tool-more" aria-hidden="true"></span></button><div class="tool-divider"></div><label class="toolbar-color" title="新图形描边颜色"><input id="tool-stroke" type="color" value="${DEFAULT_STROKE}" aria-label="新图形描边颜色" /></label></nav>
      <section id="canvas-host" class="canvas-host" aria-label="画布工作区">
        <span class="canvas-label">无限画布</span>
        <div id="canvas-scale" class="canvas-scale" aria-label="坐标轴比例尺"></div>
        <button type="button" id="page-picker-button" class="page-picker-button" popovertarget="page-picker" aria-controls="page-picker" title="页面管理"><span id="page-picker-label">第 1 / 1 页</span>${icon("chevron-down")}</button>
      </section>
      <button type="button" class="icon-button inspector-toggle" id="inspector-button" data-action="toggle-inspector" aria-label="说明" title="说明" aria-pressed="true" aria-expanded="true" aria-controls="inspector">${icon("book-open")}</button>
      <aside class="inspector" id="inspector" aria-label="说明">
        <div class="inspector-tabs"><button type="button" id="properties-tab" class="active" data-action="tab-properties" aria-pressed="true">属性</button><button type="button" id="objects-tab" data-action="tab-objects" aria-pressed="false">对象管理 <span id="object-manager-count">0</span></button><button type="button" id="description-tab" data-action="tab-description" aria-pressed="false">说明</button></div>
        <div id="properties-panel"></div><div id="objects-panel" hidden><section class="property-section"><div id="selected-object-management"></div></section><div id="object-list"></div></div>
        <section id="description-panel" class="description-panel" hidden><div class="section-title"><h2>项目介绍</h2><button type="button" class="text-button" data-action="description-edit">编辑</button></div><textarea id="description-editor" aria-label="项目介绍 Markdown" rows="10" maxlength="${MAX_DESCRIPTION_LENGTH}" hidden></textarea><article id="description-preview" class="markdown-preview"></article></section>
        <p id="construction-status" class="relationship-status" role="status"></p>
        <div class="inspector-foot">SVG-Board</div>
      </aside>
    </main>
    <footer class="statusbar">
      <div class="status-left">
        <span>Octorange</span>
        <div class="release-info">
          <span id="app-version" aria-label="应用版本">v${packageInfo.version}</span>
          <time id="current-time" aria-label="当前北京时间" title="北京时间（Asia/Shanghai）"></time>
        </div>
        <div class="object-status"><span class="status-dot"></span><span id="object-count">0 个对象</span><span id="selection-count"></span></div>
      </div>
      <span id="board-size" class="board-size">${BOARD_WIDTH} × ${BOARD_HEIGHT}</span>
      <div class="zoom-controls">${commandButton("replay", "编辑回放", "history")}${commandButton("zoom-out", "缩小画布", "minus")}<button type="button" id="zoom-value" data-action="reset-zoom" title="恢复 100%">100%</button>${commandButton("zoom-in", "放大画布", "plus")}${commandButton("fit", "适应画布", "maximize")}</div>
    </footer>
    <div id="message" class="message message-hidden" role="status"></div>
    <input id="file-input" type="file" accept=".json,.svg" hidden />
    <dialog id="text-dialog" aria-labelledby="text-title"><form id="text-form"><div class="dialog-heading"><h2 id="text-title">编辑文字</h2>${commandButton("close-text", "关闭文字编辑", "x")}</div><label for="text-value">文字内容</label><textarea id="text-value" rows="5" maxlength="${MAX_TEXT_LENGTH}" autofocus></textarea><p id="text-error" class="dialog-feedback" data-state="error" role="status"></p><div class="dialog-actions"><button type="button" data-action="close-text">取消</button><button type="submit" class="primary-button">保存文字</button></div></form></dialog>
    <dialog id="delete-dialog" aria-labelledby="delete-title" aria-describedby="delete-archive-name"><div class="dialog-heading"><h2 id="delete-title">删除存档</h2>${commandButton("cancel-delete", "取消删除", "x")}</div><p id="delete-archive-name"></p><p>此操作无法撤销</p><p id="delete-error" class="dialog-feedback" data-state="error" role="status"></p><div class="dialog-actions"><button type="button" data-action="cancel-delete" autofocus>取消</button><button type="button" class="danger-button" data-action="confirm-delete">删除存档</button></div></dialog>
    <div id="tool-menu" class="tool-menu" popover="manual" role="group" aria-label="工具模式"></div>
    <section id="component-picker" class="component-picker" popover="auto" aria-label="组件库"></section>
    <div id="archive-options" class="archive-options" popover="auto" role="listbox" aria-label="画图存档选项"></div>
    <section id="page-picker" class="page-picker" popover="auto" aria-label="页面管理">
      <ol id="page-picker-list" class="page-list"></ol>
      <div class="page-picker-actions">${commandButton("page-add", "新建页面", "plus")} ${commandButton("page-duplicate", "复制当前页", "copy")}</div>
    </section>
    <dialog id="archive-order-dialog" aria-labelledby="archive-order-title"><div class="dialog-heading"><h2 id="archive-order-title">存档排序</h2>${commandButton("close-archive-order", "关闭存档排序", "x")}</div><ol id="archive-order-list" class="archive-order-list"></ol></dialog>
    <dialog id="symbol-dialog" aria-labelledby="symbol-title"><form id="symbol-form"><div class="dialog-heading"><h2 id="symbol-title">存为组件</h2>${commandButton("close-symbol", "取消保存组件", "x")}</div><label for="symbol-name">组件名称</label><input id="symbol-name" maxlength="${MAX_NAME_LENGTH}" required autofocus /><p id="symbol-error" class="dialog-feedback" data-state="error" role="status"></p><div class="dialog-actions"><button type="submit" class="primary-button">保存组件</button></div></form></dialog>
    <input id="symbol-file" type="file" accept=".svg,image/svg+xml" hidden />
    <dialog id="polygon-dialog"><form id="polygon-form"><div class="dialog-heading"><h2>正多边形</h2>${commandButton("close-polygon", "关闭多边形设置", "x")}</div><label for="polygon-sides">边数</label><input id="polygon-sides" type="number" min="${MIN_POLYGON_SIDES}" max="${MAX_REGULAR_SIDES}" step="1" value="${DEFAULT_POLYGON_SIDES}" /><div class="dialog-actions"><button type="submit" class="primary-button">开始绘制</button></div></form></dialog>
    <dialog id="array-dialog" aria-labelledby="array-title"><form id="array-form"><div class="dialog-heading"><h2 id="array-title">阵列复制</h2>${commandButton("close-array", "关闭阵列设置", "x")}</div><label for="array-mode">阵列方式</label><select id="array-mode"><option value="grid">网格阵列</option><option value="polar">环形阵列</option></select><div id="array-grid-fields"><div class="property-grid"><label class="property-field"><span>行数</span><input id="array-rows" type="number" min="1" max="${MAX_ARRAY_COUNT}" step="1" value="2" /></label><label class="property-field"><span>列数</span><input id="array-columns" type="number" min="1" max="${MAX_ARRAY_COUNT}" step="1" value="3" /></label><label class="property-field"><span>水平间距</span><input id="array-gap-x" type="number" min="-2000" max="2000" step="1" value="24" /></label><label class="property-field"><span>垂直间距</span><input id="array-gap-y" type="number" min="-2000" max="2000" step="1" value="24" /></label></div></div><div id="array-polar-fields" hidden><div class="property-grid"><label class="property-field"><span>复制份数</span><input id="array-count" type="number" min="2" max="${MAX_ARRAY_COUNT}" step="1" value="6" /></label><label class="property-field"><span>环绕半径</span><input id="array-radius" type="number" min="0" max="5000" step="1" value="120" /></label></div></div><div class="dialog-actions"><button type="button" data-action="close-array">取消</button><button type="submit" class="primary-button">生成阵列</button></div></form></dialog>
    <dialog id="export-dialog" aria-labelledby="export-title"><div class="dialog-heading"><h2 id="export-title">导出作品</h2>${commandButton("close-export", "关闭导出", "x")}</div><div id="export-preview" class="export-preview"></div><p id="export-status" class="dialog-feedback" role="status"></p><div class="dialog-actions"><button type="button" data-action="export-project">导出项目</button><button type="button" data-action="copy-svg">复制 SVG</button><button type="button" data-action="export-svg">导出 SVG</button><button type="button" data-action="export-animated-svg">导出动态 SVG</button><button type="button" class="primary-button" data-action="export-png">导出 PNG</button></div></dialog>
    <dialog id="replay-dialog" aria-labelledby="replay-title"><div class="dialog-heading"><h2 id="replay-title">编辑回放</h2>${commandButton("replay-close", "关闭回放", "x")}</div><div id="replay-preview" class="export-preview"><img id="replay-image" alt="编辑步骤预览" /></div><div class="replay-controls"><div class="replay-buttons">${commandButton("replay-previous", "上一步", "skip-back")}${commandButton("replay-play", "播放回放", "play")}${commandButton("replay-pause", "暂停回放", "pause")}${commandButton("replay-next", "下一步", "skip-forward")}</div><input id="replay-position" type="range" min="0" step="1" aria-label="回放进度" /><output id="replay-step" for="replay-position"></output></div><p id="replay-error" class="dialog-feedback" data-state="error" role="status"></p></dialog>
  `;
  refreshIcons();
  createTextToolbar(getElement("canvas-host"));
  refreshIcons();
  updateClock();
  window.setInterval(updateClock, CLOCK_INTERVAL);
  setupToolGroups();
  setupArchivePicker();
  setupPagePicker();
  setupComponentPicker();
}

/** 验证工具名，仅将已知工具交给画布 */
export function isTool(value: string): value is Tool {
  if (value === "hand") {
    return true;
  }
  if (isGroupedTool(value)) {
    return true;
  }
  for (const definition of TOOLS) {
    if (definition.tool === value) {
      return true;
    }
  }
  return false;
}
