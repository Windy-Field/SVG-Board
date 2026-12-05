import "../styles/styles.css";
import "../styles/workspace.css";
import "../styles/motion.css";
import "../styles/selects.css";
import "../styles/text-toolbar.css";
import "../styles/archive-picker.css";
import "../styles/component-picker.css";
import "../styles/math-tools.css";
import { BoardCanvas } from "../canvas/canvas";
import { arrangeShapes, changeLayers, deleteShapes, pasteShapes } from "../core/commands";
import { constructSelection, expandConstructionSelection } from "../core/construction-batch";
import { parseDocument, STORAGE_KEY } from "../storage/document";
import { openProject } from "../storage/files";
import { cancelledFilePicker, chooseProjectFile, writeProjectFile } from "../storage/project-file";
import microprogramSvg from "../../examples/microprogram-control.svg?raw";
import {
  copyTextToClipboard,
  createCleanSvg,
  parseSvgSnippetToShapes
} from "../storage/svg-snippets";
import { updateRelations } from "../geometry/geometry";
import { isPointConstructionTool, pointConstructionCount } from "../geometry/point-construction";
import { TOOL_MODES } from "../ui/tool-definitions";
import { slideAttachedPoint } from "../geometry/point-attachment";
import { applyProperty, renderProperties, updateRangeValue } from "../ui/inspector";
import { renderObjects } from "../ui/object-manager";
import {
  createDocument,
  findShape,
  getRotatedBounds,
  History,
  isDependent,
  MAX_SHAPES,
  moveShape
} from "../core/model";
import { getDialog, getElement, getInput, isTool, mountInterface } from "../ui/ui";
import type {
  BoardDocument,
  ConstructionTool,
  PointConstructionTool,
  Shape,
  Tool
} from "../core/types";
import { Archives } from "../storage/archives";
import { updateTextToolbar } from "../ui/text-toolbar";
import { updateDescription } from "../ui/description";
import { setSidebar } from "../ui/motion";
import { prepareDocument } from "../storage/content";
import { createFabricShape } from "../canvas/fabric-shapes";
import { addOrderedNameLabels, addPointLabel, findNameLabel } from "../objects/point-labels";
import { detachLabel } from "../objects/shape-labels";
import { syncLiveEntry } from "./live-entry";
import { renderArchiveOrder, renderArchivePicker } from "../ui/archive-picker";
import { closePagePicker, renderPagePicker } from "../ui/page-picker";
import { closeComponentPicker, renderCustomComponents } from "../ui/component-picker";
import { validConstructionSources } from "../geometry/construction-tools";
import { openMathDialog, setupMathDialogs } from "../ui/math-dialogs";
import { axisStep } from "../canvas/axes";
import { COORDINATE_UNIT } from "../math/coordinates";
import { refreshIcons } from "../ui/ui";
import { initializeTheme, toggleTheme } from "../ui/theme";
import { handleExportAction, setupExportDialog } from "../ui/export-dialog";
import { handleReplayAction, openReplay, setupReplay } from "../ui/replay";
import { hideMessage, notify, notifyConstruction } from "../ui/feedback";
import { applyBooleanOperation } from "../geometry/boolean-ops";
import {
  convertShapeToPath,
  insertPathNode,
  removePathNode,
  togglePathClosed,
  togglePathSmooth
} from "../geometry/paths";
import { smoothShapePath } from "../geometry/path-smoothing";
import {
  insertBuiltinIcon,
  insertSymbolInstance,
  removeSymbol,
  saveSelectionAsSymbol,
  syncSymbolFromSelection
} from "../objects/symbols";
import { addBoardPage, deleteBoardPage, switchBoardPage } from "../core/pages";
import {
  createGridArray,
  createPolarArray,
  createSymmetryCopies,
  flipShapes,
  isSymmetryReference
} from "../geometry/shape-transforms";
import { arrangeSelectionOnPath, bindTextToPath } from "../geometry/path-layout";

// 自动保存等待时间，单位为毫秒
const AUTOSAVE_DELAY = 300;
// 方向键配合 Shift 时的单次移动距离
const LARGE_MOVE_DISTANCE = 10;
// 点击缩放按钮时的倍率，大于 1，缩小时使用它的倒数
const ZOOM_BUTTON_FACTOR = 1.2;
// 窄屏上由用户主动打开属性面板，避免点选时遮住正在编辑的画布
const NARROW_WORKSPACE = window.matchMedia("(max-width: 45rem)");
let board: BoardCanvas;
const history = new History();
let clipboard: Shape[] = [];
let textTarget = "";
let initialDialogText = "";
let saveTimer = 0;
let needsSave = false;
let archives: Archives;
let deleteArchiveId = "";
let previousSelection = "";
const localProjectFiles = new Map<string, FileSystemFileHandle>();
let writingProject = false;
let choosingSymmetry = false;

/** 将未知异常转换为可显示的错误文字 */
function errorMessage(error: unknown): string {
  if (error instanceof SyntaxError) {
    return "文件格式错误";
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "操作失败，请重试";
}

/** 从本地自动恢复作品，损坏数据不覆盖原记录 */
function loadInitialDocument(): BoardDocument {
  try {
    if (archives.find(archives.active) !== undefined) {
      return archives.open(archives.active);
    }
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved !== null) {
      return parseDocument(saved);
    }
  } catch (error) {
    notify("无法恢复作品：" + errorMessage(error));
  }
  return createDocument();
}

/** 延迟自动保存，避免拖动过程反复写入浏览器存储 */
function scheduleSave(): void {
  needsSave = true;
  syncLeaveWarning();
  getElement("save-status").textContent = "正在保存";
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(runAutosave, AUTOSAVE_DELAY);
}

/** 自动保存只在失败时显示浮动提示 */
function runAutosave(): void {
  saveLocal();
}

/** 校验并保存作品，返回是否可以离开当前存档 */
function saveLocal(): boolean {
  window.clearTimeout(saveTimer);
  saveTimer = 0;
  try {
    const saved = prepareDocument(board.document);
    const text = JSON.stringify(saved);
    parseDocument(text);
    archives.save(saved, new Set(localProjectFiles.keys()));
    needsSave = false;
    syncLeaveWarning();
    // 旧版恢复键仍供兼容使用，写入失败不影响已经保存的存档
    try {
      localStorage.setItem(STORAGE_KEY, text);
    } catch {
      // 启动时优先读取当前存档
    }
    renderArchives();
    getElement("save-status").textContent = "已保存到此浏览器";
    return true;
  } catch (error) {
    needsSave = true;
    syncLeaveWarning();
    getElement("save-status").textContent = "保存失败";
    notify("保存失败，请导出项目备份");
    return false;
  }
}

/** 有未保存的修改时先保存，失败则保留当前作品 */
function saveBeforeLeaving(): boolean {
  if (needsSave) {
    return saveLocal();
  }
  return true;
}

/** 更新状态栏、属性和对象管理列表 */
function refreshPanels(): void {
  const selected = board.getSelectedShapes();
  getElement("axes-button").setAttribute("aria-pressed", String(board.settings.showAxes));
  getElement("grid-button").setAttribute("aria-pressed", String(board.settings.showGrid));
  getElement("snap-button").setAttribute("aria-pressed", String(board.settings.snap));
  getElement("readonly-button").setAttribute("aria-pressed", String(board.settings.readOnly));
  getInput("tool-stroke").value = board.settings.stroke;
  renderPagePicker(board.document, board.settings.readOnly);
  getInput("document-name").value = board.document.name;
  getElement("object-count").textContent = board.document.shapes.length + " 个对象";
  getElement("object-manager-count").textContent = String(board.document.shapes.length);
  getElement("board-size").textContent = board.document.width + " × " + board.document.height;
  getElement("selection-count").textContent = "";
  if (selected.length > 0) {
    getElement("selection-count").textContent = "已选择 " + selected.length;
  }
  renderCustomComponents(board.document.symbols);
  renderProperties(board.document, selected, board.playingPointId());
  updateDescription(board.document.description, board.settings.readOnly);
  refreshTextToolbar();
  const selection = board.selectedIds.join(",");
  if (selected.length > 0 && selection !== previousSelection && board.tool === "select") {
    if (!NARROW_WORKSPACE.matches) {
      setSidebar(true);
      if (board.settings.inspectorOpen === false) {
        board.settings.inspectorOpen = true;
        scheduleSave();
      }
    }
    if (getElement("objects-panel").hidden) {
      getElement("description-panel").hidden = true;
      getElement("properties-panel").hidden = false;
      syncTabs("properties");
    }
  }
  previousSelection = selection;
  renderObjects(board.document, board.selectedIds);
  renderArchives();
  applyReadOnlyControls();
  const undo = document.querySelector('[data-action="undo"]');
  const redo = document.querySelector('[data-action="redo"]');
  if (undo instanceof HTMLButtonElement) {
    undo.disabled = board.settings.readOnly || !history.canUndo();
  }
  if (redo instanceof HTMLButtonElement) {
    redo.disabled = board.settings.readOnly || !history.canRedo();
  }
  const invalid = updateRelations(board.document);
  const status = getElement("construction-status");
  status.textContent = "";
  if (invalid.size > 0) {
    status.textContent = invalid.size + " 个构造当前无有效结果";
  }
}

/** 完成一次作品修改后更新关系、历史和自动保存 */
function commit(): void {
  updateRelations(board.document);
  if (history.push(board.document)) {
    scheduleSave();
  }
  refreshPanels();
}

/** 更新比例尺，手动平移或缩放时也记住视角 */
function refreshViewport(save = false): void {
  if (board !== undefined) {
    getElement("zoom-value").textContent = Math.round(board.viewport.zoom * 100) + "%";
    const host = getElement("canvas-host");
    host.dataset.viewX = String(board.viewport.x);
    host.dataset.viewY = String(board.viewport.y);
    host.dataset.zoom = String(board.viewport.zoom);
    const scale = getElement("canvas-scale");
    const step = axisStep(board.viewport.zoom, host.clientWidth);
    scale.textContent = step + " 单位";
    scale.style.width = step * COORDINATE_UNIT * board.viewport.zoom + "px";
    scale.dataset.step = String(step);
    refreshTextToolbar();
    if (save) {
      board.settings.viewport = Object.assign({}, board.viewport);
      scheduleSave();
    }
  }
}

/** 替换作品时保留历史，使新建和切换模板也能撤销 */
function replaceDocument(document: BoardDocument): void {
  showDocument(document);
  commit();
}

/** 打开作品时先恢复面板，再用画布的最终尺寸恢复视角 */
function showDocument(document: BoardDocument): void {
  closePagePicker();
  const savedInspector = document.settings && document.settings.inspectorOpen;
  let inspectorOpen = !NARROW_WORKSPACE.matches;
  if (savedInspector !== undefined) {
    inspectorOpen = savedInspector;
  }
  setSidebar(inspectorOpen);
  board.setDocument(document);
  board.restoreView();
}

/** 更新工具按钮与当前工具，让选中状态同时可见且可被读屏识别 */
function chooseTool(tool: string): void {
  if (!isTool(tool)) {
    return;
  }
  choosingSymmetry = false;
  board.setSymmetryReferenceSelection(false);
  refreshSymmetryButton();
  if (tool === "polygon") {
    getInput("polygon-sides").value = String(board.settings.polygonSides);
    getDialog("polygon-dialog").showModal();
    return;
  }
  if (tool === "function" || tool === "fit" || tool === "coordinate-point") {
    if (!board.settings.readOnly) {
      openMathDialog(tool);
    }
    return;
  }
  if (tool === "name-label") {
    chooseNameLabelTool();
    return;
  }
  if (isPointConstructionTool(tool) && board.tool === "select") {
    const selected = board.getSelectedShapes();
    if (selected.length > 0) {
      startPointConstructionFromSelection(tool, selected);
      return;
    }
  }
  board.setTool(tool);
}

/** 工具按钮统一从画布同步，放置对象后继续保留当前模式 */
function refreshToolButtons(tool: Tool): void {
  for (const button of document.querySelectorAll("[data-tool]")) {
    button.setAttribute("aria-pressed", String(button.getAttribute("data-tool") === tool));
  }
  for (const mode of TOOL_MODES) {
    if (mode.tool !== tool || mode.group === "") {
      continue;
    }
    const group = document.querySelector('[data-tool-group="' + mode.group + '"]');
    if (group !== null) {
      group.setAttribute("aria-pressed", "true");
    }
  }
  for (const button of document.querySelectorAll('[data-action^="construct-"]')) {
    const method = (button.getAttribute("data-action") || "").replace("construct-", "");
    button.setAttribute("aria-pressed", String(method === tool));
  }
  refreshSymmetryButton();
}

/** 单独标记等候多选的对称工具，其他工具仍用画布模式表示状态 */
function refreshSymmetryButton(): void {
  const button = document.querySelector('[data-action="construct-reflect"]');
  if (button !== null) {
    button.setAttribute("aria-pressed", String(choosingSymmetry));
  }
}

/** 切换一个参考对象的选中位置，使刚点的轴线或中心排在末尾 */
function handleSymmetryReferenceClick(id: string): void {
  const shape = findShape(board.document, id);
  if (shape === undefined || shape.hidden) {
    return;
  }
  if (!isSymmetryReference(shape)) {
    notify("对称轴请选择直线或几何点");
    return;
  }
  const selectedIds: string[] = [];
  for (const selectedId of board.selectedIds) {
    if (selectedId !== id) {
      selectedIds.push(selectedId);
    }
  }
  selectedIds.push(id);
  board.selectedIds = selectedIds;
  choosingSymmetry = false;
  board.setSymmetryReferenceSelection(false);
  refreshSymmetryButton();
  board.render();
  refreshPanels();
  completeSymmetrySelection();
}

/** 参考对象点选完成后创建对称副本 */
function completeSymmetrySelection(): void {
  const selected = board.getSelectedShapes();
  try {
    board.selectedIds = createSymmetryCopies(board.document, selected);
    board.render();
    commit();
    notify("已生成 " + board.selectedIds.length + " 个对称对象");
  } catch (error) {
    notify(errorMessage(error));
  }
}

/** 只读取要编辑的文字，确认保存后才创建独立标签 */
function editText(id: string): void {
  if (board.settings.readOnly) {
    return;
  }
  const shape = findShape(board.document, id);
  if (
    shape === undefined ||
    shape.locked ||
    shape.kind === "function" ||
    shape.kind === "svg-image"
  ) {
    return;
  }
  let text = shape.text;
  if (shape.kind === "point") {
    const label = findNameLabel(board.document, id);
    if (label !== undefined) {
      if (label.locked) {
        return;
      }
      id = label.id;
      text = label.text;
    }
  }
  const input = getElement("text-value");
  textTarget = id;
  initialDialogText = text;
  if (input instanceof HTMLTextAreaElement) {
    input.value = text;
  }
  getElement("text-error").textContent = "";
  getDialog("text-dialog").showModal();
}

/** 有选区时直接标注整批对象，否则进入逐个点击的模式 */
function chooseNameLabelTool(): void {
  if (board.settings.readOnly) {
    return;
  }
  const wasSelecting = board.tool === "select";
  const selection = board.getSelectedShapes();
  board.setTool("name-label");
  if (wasSelecting && selection.length > 0) {
    labelShapes(selection);
    return;
  }
  notify("点击点或线添加标注");
}

/** 从画布接收单个命中的点或线，共用批量标注的字母规则 */
function labelShape(shape: Shape): void {
  labelShapes([shape]);
}

/** 把本次标注作为一次操作保存，整批撤销时也只需一步 */
function labelShapes(shapes: Shape[]): void {
  if (board.settings.readOnly) {
    return;
  }
  try {
    const count = addOrderedNameLabels(board.document, shapes);
    if (count > 0) {
      board.render();
      commit();
      notify("已添加 " + count + " 个名称标注");
    } else {
      notify("没有可添加标注的点或线");
    }
  } catch (error) {
    notify(errorMessage(error));
  }
}

/** 提交文字后保留原来的对象关系，按一次操作写入历史 */
function handleTextSubmit(event: SubmitEvent): void {
  event.preventDefault();
  const shape = findShape(board.document, textTarget);
  const input = getElement("text-value");
  const dialog = getDialog("text-dialog");
  if (board.settings.readOnly || shape === undefined || !(input instanceof HTMLTextAreaElement)) {
    dialog.close();
    return;
  }
  if (shape.locked) {
    dialog.close();
    return;
  }
  let edited = shape;
  const needsPointLabel = shape.kind === "point" && input.value !== "";
  const needsOtherLabel = shape.kind !== "point" && shape.kind !== "text" && shape.text !== "";
  if (needsPointLabel || needsOtherLabel) {
    if (board.document.shapes.length >= MAX_SHAPES) {
      getElement("text-error").textContent = "对象数量已达上限，无法创建独立标签";
      return;
    }
    let label: Shape | null;
    if (shape.kind === "point") {
      shape.text = input.value;
      label = addPointLabel(board.document, shape);
    } else {
      label = detachLabel(board.document, shape);
    }
    if (label !== null) {
      edited = label;
    }
  }
  edited.text = input.value;
  if (edited.kind === "text") {
    const object = createFabricShape(edited);
    edited.height = object.height;
    object.dispose();
  }
  dialog.close();
  board.render();
  commit();
  notify("已更新文字");
}

/** 从文件选择器读取作品，失败时保持当前画板不变 */
async function handleFileChange(): Promise<void> {
  const input = getInput("file-input");
  if (input.files === null || input.files.length === 0) {
    return;
  }
  try {
    const document = await openProject(input.files[0]);
    if (board.settings.readOnly || !saveBeforeLeaving()) {
      return;
    }
    if (localProjectFiles.has(archives.active)) {
      archiveOpenedProject(document);
    } else {
      replaceDocument(document);
    }
    if (document.shapes.length === 1 && document.shapes[0].kind === "svg-image") {
      notify("已作为整图导入 SVG");
      return;
    }
    notify("已打开「" + document.name + "」");
  } catch (error) {
    notify("打开失败：" + errorMessage(error));
  } finally {
    input.value = "";
  }
}

/** 通过系统选择器打开项目；SVG 作为导入素材，不覆盖原文件 */
async function openLocalProject(): Promise<void> {
  try {
    const handle = await chooseProjectFile();
    if (handle === undefined) {
      getInput("file-input").click();
      return;
    }
    const file = await handle.getFile();
    const project = await openProject(file);
    if (board.settings.readOnly || !saveBeforeLeaving()) {
      return;
    }
    let existingId = "";
    if (!file.name.toLowerCase().endsWith(".svg")) {
      existingId = await findOpenFileId(handle);
    }
    archiveOpenedProject(project, existingId);
    if (!file.name.toLowerCase().endsWith(".svg")) {
      localProjectFiles.set(archives.active, handle);
    }
    notify("已打开「" + project.name + "」");
  } catch (error) {
    if (error instanceof DOMException && error.name === "SecurityError") {
      getInput("file-input").click();
      return;
    }
    if (!cancelledFilePicker(error)) {
      notify("打开失败：" + errorMessage(error));
    }
  }
}

/** 用文件句柄辨认已打开的项目，不靠文件名或画板内容猜测 */
async function findOpenFileId(handle: FileSystemFileHandle): Promise<string> {
  for (const entry of localProjectFiles) {
    if (await handle.isSameEntry(entry[1])) {
      return entry[0];
    }
  }
  return "";
}

/** 打开文件时另建或复用内容相同的存档，避免覆盖原先打开的作品 */
function archiveOpenedProject(project: BoardDocument, existingId = ""): void {
  const fileIds = new Set(localProjectFiles.keys());
  if (existingId === "") {
    archives.create(project, fileIds);
  } else {
    archives.open(existingId);
  }
  // 即使图形与存档相同，也以刚打开的文件为准，恢复其中保存的视角
  archives.save(project, fileIds);
  showDocument(project);
  history.reset(project);
  refreshPanels();
}

/** 显式保存写入磁盘，浏览器存档仍负责自动恢复 */
async function saveLocalProjectFile(): Promise<void> {
  if (writingProject) {
    return;
  }
  board.finishTextEditing();
  writingProject = true;
  const active = archives.active;
  const project = board.document;
  board.settings.viewport = Object.assign({}, board.viewport);
  try {
    const handle = await writeProjectFile(project, localProjectFiles.get(active));
    if (handle !== undefined) {
      if (archives.find(active) !== undefined) {
        localProjectFiles.set(active, handle);
      }
      notify("已保存到本地文件");
    } else {
      notify("已下载项目文件");
    }
    if (board.document === project) {
      saveLocal();
    }
  } catch (error) {
    if (!cancelledFilePicker(error)) {
      notify("文件保存失败：" + errorMessage(error));
    }
  } finally {
    writingProject = false;
  }
}

/** 处理统一入口的工具和命令，异步失败统一报告 */
async function handleClick(event: MouseEvent): Promise<void> {
  if (!(event.target instanceof Element)) {
    return;
  }
  const toolButton = event.target.closest("[data-tool]");
  if (toolButton !== null) {
    chooseTool(toolButton.getAttribute("data-tool") || "");
    return;
  }
  const textToggle = event.target.closest("[data-text-toggle]");
  if (textToggle instanceof HTMLButtonElement && !board.settings.readOnly) {
    const selected = board.getSelectedShapes();
    if (selected.length === 1) {
      const property = textToggle.dataset.textToggle;
      if (property === "bold") {
        selected[0].bold = !selected[0].bold;
      }
      if (property === "italic") {
        selected[0].italic = !selected[0].italic;
      }
      if (property === "underline") {
        selected[0].underline = !selected[0].underline;
      }
      board.render();
      commit();
    }
    return;
  }
  const layer = event.target.closest("[data-object-select]");
  const archive = event.target.closest("[data-archive-value]");
  const moveArchive = event.target.closest("[data-move-archive]");
  if (moveArchive instanceof HTMLButtonElement && !moveArchive.disabled) {
    moveArchiveItem(moveArchive);
    return;
  }
  if (archive instanceof HTMLButtonElement) {
    const id = archive.dataset.archiveValue || "";
    const menu = getElement("archive-options");
    menu.hidePopover();
    getElement("archive-select").focus();
    switchArchive(id);
    return;
  }
  if (layer !== null) {
    board.selectObject(
      layer.getAttribute("data-object-select") || "",
      event.shiftKey || event.ctrlKey || event.metaKey
    );
    return;
  }
  const lock = event.target.closest("[data-object-lock]");
  if (lock !== null) {
    if (board.settings.readOnly) {
      return;
    }
    const shape = findShape(board.document, lock.getAttribute("data-object-lock") || "");
    if (shape !== undefined) {
      shape.locked = !shape.locked;
      board.render();
      commit();
      if (shape.locked) {
        notify("已锁定「" + shape.name + "」");
      } else {
        notify("已解锁「" + shape.name + "」");
      }
    }
    return;
  }
  const visibility = event.target.closest("[data-visibility]");
  if (visibility !== null) {
    if (board.settings.readOnly) {
      return;
    }
    const shape = findShape(board.document, visibility.getAttribute("data-visibility") || "");
    if (shape !== undefined) {
      shape.hidden = !shape.hidden;
      board.render();
      commit();
      if (shape.hidden) {
        notify("已隐藏「" + shape.name + "」");
      } else {
        notify("已显示「" + shape.name + "」");
      }
    }
    return;
  }
  const insertIcon = event.target.closest("[data-insert-icon]");
  if (insertIcon instanceof HTMLButtonElement) {
    if (board.settings.readOnly) {
      return;
    }
    try {
      const view = board.viewBounds();
      const center = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
      const created = insertBuiltinIcon(
        board.document,
        insertIcon.dataset.insertIcon || "",
        center,
        board.settings.stroke
      );
      closeComponentPicker(true);
      board.selectedIds = [];
      for (const shape of created) {
        board.selectedIds.push(shape.id);
      }
      board.render();
      commit();
      notify("已插入组件");
    } catch (error) {
      notify(errorMessage(error));
    }
    return;
  }
  const insertSymbol = event.target.closest("[data-insert-symbol]");
  if (insertSymbol instanceof HTMLButtonElement) {
    if (board.settings.readOnly) {
      return;
    }
    try {
      const view = board.viewBounds();
      const center = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
      const inserted = insertSymbolInstance(
        board.document,
        insertSymbol.dataset.insertSymbol || "",
        center
      );
      closeComponentPicker(true);
      board.selectedIds = [];
      for (const shape of inserted) {
        board.selectedIds.push(shape.id);
      }
      board.render();
      commit();
      notify("已插入组件");
    } catch (error) {
      notify(errorMessage(error));
    }
    return;
  }
  const deleteSymbol = event.target.closest("[data-delete-symbol]");
  if (deleteSymbol instanceof HTMLButtonElement) {
    if (board.settings.readOnly) {
      return;
    }
    if (removeSymbol(board.document, deleteSymbol.dataset.deleteSymbol || "")) {
      board.render();
      commit();
      notify("已删除组件");
    }
    return;
  }
  const pageButton = event.target.closest("[data-page-id]");
  if (pageButton instanceof HTMLButtonElement) {
    closePagePicker(true);
    if (switchBoardPage(board.document, pageButton.dataset.pageId || "")) {
      board.setDocument(board.document);
      board.fit(true);
      if (!board.settings.readOnly) {
        commit();
      } else {
        refreshPanels();
      }
      notify("已切换画板页面");
    }
    return;
  }
  const deletePageButton = event.target.closest("[data-delete-page]");
  if (deletePageButton instanceof HTMLButtonElement) {
    if (board.settings.readOnly) {
      return;
    }
    if (deleteBoardPage(board.document, deletePageButton.dataset.deletePage || "")) {
      closePagePicker(true);
      board.setDocument(board.document);
      board.fit(true);
      commit();
      notify("已删除画板页面");
    }
    return;
  }
  const button = event.target.closest("[data-action]");
  if (button === null || (button instanceof HTMLButtonElement && button.disabled)) {
    return;
  }
  try {
    await executeAction(button.getAttribute("data-action") || "");
  } catch (error) {
    notify(errorMessage(error));
  }
}

/** 执行文件与视图命令，作品对象操作交给单独函数 */
async function executeAction(action: string): Promise<void> {
  if (board.settings.readOnly && !isViewAction(action)) {
    notify("当前为只读模式");
    return;
  }
  if (action === "new") {
    if (!saveBeforeLeaving()) {
      return;
    }
    showDocument(archives.create(createDocument(), new Set(localProjectFiles.keys())));
    history.reset(board.document);
    commit();
    notify("已打开空白画板");
  } else if (action === "open") {
    await openLocalProject();
  } else if (action === "save") {
    await saveLocalProjectFile();
  } else if (action === "delete-archive") {
    requestDeleteArchive(archives.active);
  } else if (action === "cancel-delete") {
    getDialog("delete-dialog").close();
  } else if (action === "confirm-delete") {
    const dialog = getDialog("delete-dialog");
    let next: BoardDocument | null;
    try {
      next = archives.remove(deleteArchiveId);
    } catch {
      getElement("delete-error").textContent = "删除失败，存档未更改";
      return;
    }
    dialog.close();
    localProjectFiles.delete(deleteArchiveId);
    if (next !== null) {
      showDocument(next);
      history.reset(next);
      scheduleSave();
    }
    refreshPanels();
    notify("已删除存档");
  } else if (action === "readonly") {
    if (!board.settings.readOnly && !saveBeforeLeaving()) {
      return;
    }
    board.setReadOnly(!board.settings.readOnly);
    scheduleSave();
    refreshPanels();
    if (board.settings.readOnly) {
      notify("已进入只读模式");
    } else {
      notify("已恢复编辑");
    }
  } else if (action === "toggle-theme") {
    toggleTheme();
  } else if (action === "open-archive-order") {
    renderArchiveOrder(archives.items, "");
    getDialog("archive-order-dialog").showModal();
  } else if (action === "close-archive-order") {
    getDialog("archive-order-dialog").close();
  } else if (action === "import-symbol") {
    getInput("symbol-file").click();
  } else if (action === "close-symbol") {
    getDialog("symbol-dialog").close();
  } else if (action === "undo" || action === "redo") {
    let snapshot: string | null = null;
    if (action === "redo") {
      snapshot = history.redo();
    } else {
      snapshot = history.undo();
    }
    if (snapshot !== null) {
      const document = parseDocument(snapshot);
      document.settings = board.settings;
      board.setDocument(document);
      scheduleSave();
      refreshPanels();
      hideMessage();
    }
  } else if (action === "zoom-in") {
    board.zoomTo(board.viewport.zoom * ZOOM_BUTTON_FACTOR);
  } else if (action === "zoom-out") {
    board.zoomTo(board.viewport.zoom / ZOOM_BUTTON_FACTOR);
  } else if (action === "reset-zoom") {
    board.zoomTo(1);
  } else if (action === "fit") {
    board.fit(true);
  } else if (action === "axes") {
    board.settings.showAxes = !board.settings.showAxes;
    getElement("axes-button").setAttribute("aria-pressed", String(board.settings.showAxes));
    board.render();
    scheduleSave();
  } else if (action === "grid" || action === "snap") {
    if (action === "grid") {
      board.settings.showGrid = !board.settings.showGrid;
      getElement("grid-button").setAttribute("aria-pressed", String(board.settings.showGrid));
    } else {
      board.settings.snap = !board.settings.snap;
      getElement("snap-button").setAttribute("aria-pressed", String(board.settings.snap));
    }
    board.render();
    scheduleSave();
  } else if (action === "toggle-inspector") {
    const workspace = document.querySelector(".workspace");
    if (workspace !== null) {
      const open = workspace.classList.contains("inspector-hidden");
      setSidebar(open);
      board.settings.inspectorOpen = open;
      scheduleSave();
    }
  } else if (action === "tab-description") {
    getElement("properties-panel").hidden = true;
    getElement("objects-panel").hidden = true;
    getElement("description-panel").hidden = false;
    syncTabs("description");
  } else if (action === "description-edit") {
    const editor = getElement("description-editor");
    editor.hidden = !editor.hidden;
    getElement("description-preview").hidden = !editor.hidden;
  } else if (action === "close-polygon") {
    getDialog("polygon-dialog").close();
  } else if (action === "open-array") {
    if (board.getSelectedShapes().length === 0) {
      notify("请先选择要阵列复制的对象");
      return;
    }
    getDialog("array-dialog").showModal();
  } else if (action === "close-array") {
    getDialog("array-dialog").close();
  } else if (action === "page-add" || action === "page-duplicate") {
    addBoardPage(board.document, action === "page-duplicate");
    closePagePicker(true);
    board.setDocument(board.document);
    board.fit(true);
    commit();
    notify("已添加页面");
  } else if (action === "tab-objects" || action === "tab-properties") {
    const objects = action === "tab-objects";
    getElement("description-panel").hidden = true;
    getElement("properties-panel").hidden = objects;
    getElement("objects-panel").hidden = !objects;
    syncTabs(action.replace("tab-", ""));
  } else if (action === "close-text") {
    getDialog("text-dialog").close();
  } else if (action === "replay") {
    const frames = history.replayFrames();
    if (frames.length < 2) {
      notify("暂无编辑记录");
      return;
    }
    openReplay(frames, board.viewBounds());
  } else if (action.startsWith("replay-")) {
    handleReplayAction(action);
  } else if (
    action === "export" ||
    action === "close-export" ||
    action === "copy-svg" ||
    action.startsWith("export-")
  ) {
    await handleExportAction(action, board.document);
  } else if (action === "point-playback") {
    const selected = board.getSelectedShapes();
    if (selected.length === 1) {
      board.togglePointPlayback(selected[0].id);
      const button = document.querySelector('[data-action="point-playback"]');
      if (button instanceof HTMLButtonElement) {
        button.setAttribute("aria-pressed", String(board.playingPointId() === selected[0].id));
      }
    }
  } else if (action === "copy-svg-selection") {
    await copyTextToClipboard(createCleanSvg(board.document, board.selectedIds));
    notify("已复制 SVG 源码");
  } else if (action === "apply-svg-source") {
    await applySvgSourceFromInspector();
  } else {
    executeObjectAction(action);
  }
}

/** 保存新的存档顺序，不改变当前作品和撤销记录 */
function moveArchiveItem(button: HTMLButtonElement): void {
  const id = button.dataset.moveArchive || "";
  const direction = button.dataset.direction;
  let offset: -1 | 1 = -1;
  if (direction === "down") {
    offset = 1;
  }
  try {
    if (archives.move(id, offset)) {
      renderArchives();
      renderArchiveOrder(archives.items, id, direction);
    }
  } catch {
    notify("存档排序保存失败");
  }
}

/** 读取源码编辑框中的 SVG 代码，替换选区或整幅画板并保留撤销历史 */
async function applySvgSourceFromInspector(): Promise<void> {
  const editor = document.getElementById("svg-source-editor");
  if (!(editor instanceof HTMLTextAreaElement)) {
    return;
  }
  const selected = board.getSelectedShapes();
  let center: { x: number; y: number } | undefined;
  if (selected.length > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const shape of selected) {
      const box = getRotatedBounds(shape);
      minX = Math.min(minX, box.x);
      minY = Math.min(minY, box.y);
      maxX = Math.max(maxX, box.x + box.width);
      maxY = Math.max(maxY, box.y + box.height);
    }
    if (Number.isFinite(minX)) {
      center = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    }
  }
  const parsed = await parseSvgSnippetToShapes(editor.value, center);
  if (selected.length > 0) {
    const remainingCount = board.document.shapes.length - selected.length;
    if (remainingCount + parsed.length > MAX_SHAPES) {
      throw new Error("对象数量超过上限");
    }
    deleteShapes(board.document, board.selectedIds);
    const createdIds: string[] = [];
    for (const shape of parsed) {
      shape.layer = board.document.shapes.length;
      board.document.shapes.push(shape);
      createdIds.push(shape.id);
    }
    board.selectedIds = createdIds;
  } else {
    if (parsed.length > MAX_SHAPES) {
      throw new Error("对象数量超过上限");
    }
    board.document.shapes = parsed;
    board.selectedIds = [];
  }
  board.render();
  commit();
  notify("已从 SVG 源码更新画板");
}

/** 从构造按钮名称得到支持的关系类型，不把任意字符串当作类型 */
function getRelationKind(action: string): ConstructionTool {
  if (action === "construct-segment") {
    return "segment";
  }
  if (action === "construct-midpoint") {
    return "midpoint";
  }
  if (action === "construct-intersection") {
    return "intersection";
  }
  if (action === "construct-parallel") {
    return "parallel";
  }
  if (action === "construct-perpendicular") {
    return "perpendicular";
  }
  if (action === "construct-bisector") {
    return "bisector";
  }
  throw new Error("不支持的构造命令");
}

/** 选中一组几何点后启动相应构造，已有来源点不会丢失 */
function startPointConstructionFromSelection(tool: PointConstructionTool, selected: Shape[]): void {
  const points: Shape[] = [];
  for (const shape of selected) {
    if (shape.kind === "point") {
      points.push(shape);
    }
  }
  board.startPointConstruction(tool, points);
  if (points.length < pointConstructionCount(tool)) {
    notify("再选 " + (pointConstructionCount(tool) - points.length) + " 个点");
  }
}

/** 执行作用于选区的命令，复制保持原始依赖顺序以便粘贴后通过校验 */
function executeObjectAction(action: string): void {
  const selected = board.getSelectedShapes();
  if (action === "copy") {
    if (selected.length === 0) {
      notify("请先选择要复制的对象");
      return;
    }
    clipboard = [];
    for (const shape of board.document.shapes) {
      if (board.selectedIds.includes(shape.id)) {
        clipboard.push(structuredClone(shape));
      }
    }
    notify("已复制 " + clipboard.length + " 个对象");
    return;
  }
  let feedback = "";
  if (action === "hide") {
    for (const shape of selected) {
      shape.hidden = true;
    }
    board.selectedIds = [];
    if (selected.length > 0) {
      feedback = "已隐藏 " + selected.length + " 个对象";
    }
  } else if (action === "paste") {
    if (clipboard.length === 0) {
      notify("暂无可粘贴的对象");
      return;
    }
    board.selectedIds = pasteShapes(board.document, clipboard);
    feedback = "已粘贴 " + board.selectedIds.length + " 个对象";
  } else if (action === "delete") {
    const count = deleteShapes(board.document, board.selectedIds);
    if (count === 1) {
      feedback = "已删除一个对象";
    } else if (count > 0) {
      feedback = "已删除 " + count + " 个对象";
    }
    board.selectedIds = [];
  } else if (action === "edit-text") {
    if (selected.length === 1) {
      editText(selected[0].id);
    }
    return;
  } else if (action === "construct-reflect") {
    const lastSelected = selected[selected.length - 1];
    if (selected.length < 2 || !isSymmetryReference(lastSelected)) {
      board.setTool("select");
      choosingSymmetry = true;
      board.setSymmetryReferenceSelection(true);
      refreshSymmetryButton();
      const canvas = document.querySelector(".upper-canvas");
      if (canvas instanceof HTMLElement) {
        canvas.focus();
      }
      notify("选好图形后，点击轴线或中心点");
      return;
    }
    board.selectedIds = createSymmetryCopies(board.document, selected);
    choosingSymmetry = false;
    board.setSymmetryReferenceSelection(false);
    refreshSymmetryButton();
    feedback = "已生成 " + board.selectedIds.length + " 个对称对象";
  } else if (action.startsWith("construct-")) {
    constructFromSelection(action, selected);
    return;
  } else if (
    action === "align-left" ||
    action === "align-top" ||
    action === "distribute" ||
    action === "same-width"
  ) {
    arrangeShapes(selected, action);
  } else if (action === "group") {
    if (selected.length < 2) {
      notify("请至少选择两个对象再组合");
      return;
    }
    const group = crypto.randomUUID();
    for (const shape of selected) {
      shape.group = group;
    }
    feedback = "已组合 " + selected.length + " 个对象";
  } else if (action === "ungroup") {
    for (const shape of selected) {
      if (shape.group !== "") {
        feedback = "已取消组合";
      }
      shape.group = "";
    }
  } else if (action === "raise" || action === "lower") {
    changeLayers(board.document, board.selectedIds, action === "raise");
  } else if (
    action === "boolean-union" ||
    action === "boolean-subtract" ||
    action === "boolean-intersect" ||
    action === "boolean-exclude"
  ) {
    let op: "union" | "subtract" | "intersect" | "exclude" = "union";
    if (action === "boolean-subtract") {
      op = "subtract";
    } else if (action === "boolean-intersect") {
      op = "intersect";
    } else if (action === "boolean-exclude") {
      op = "exclude";
    }
    const created = applyBooleanOperation(board.document, selected, op);
    board.selectedIds = [created.id];
    feedback = "已完成布尔运算";
  } else if (
    action === "convert-to-path" ||
    action === "path-smooth" ||
    action === "path-add-node" ||
    action === "path-remove-node" ||
    action === "path-toggle-smooth" ||
    action === "path-toggle-closed"
  ) {
    if (selected.length !== 1 || selected[0].locked) {
      return;
    }
    const target = selected[0];
    let ok = false;
    if (action === "convert-to-path") {
      ok = convertShapeToPath(target);
      feedback = "已转为可编辑路径";
    } else if (action === "path-smooth") {
      ok = smoothShapePath(target);
      feedback = "已平滑矢量化路径";
    } else if (action === "path-add-node") {
      ok = insertPathNode(target);
      feedback = "已插入路径锚点";
    } else if (action === "path-remove-node") {
      ok = removePathNode(target);
      feedback = "已删除末尾锚点";
    } else if (action === "path-toggle-smooth") {
      ok = togglePathSmooth(target);
      feedback = "已切换路径平滑与尖角";
    } else if (action === "path-toggle-closed") {
      ok = togglePathClosed(target);
      feedback = "已切换路径闭合状态";
    }
    if (!ok) {
      notify("当前图形无法执行该路径操作");
      return;
    }
  } else if (action === "flip-horizontal" || action === "flip-vertical") {
    let axis: "horizontal" | "vertical" = "horizontal";
    if (action === "flip-vertical") {
      axis = "vertical";
    }
    flipShapes(selected, axis);
    feedback = "已翻转选中对象";
  } else if (action === "save-symbol") {
    if (selected.length === 0) {
      notify("请先在画布选择图形");
      return;
    }
    closeComponentPicker(true);
    getInput("symbol-name").value = "";
    getElement("symbol-error").textContent = "";
    getDialog("symbol-dialog").showModal();
    return;
  } else if (action === "sync-symbol") {
    const count = syncSymbolFromSelection(board.document, selected);
    feedback = "已同步 " + count + " 个组件实例";
  } else if (action === "arrange-on-path") {
    const count = arrangeSelectionOnPath(board.document, selected);
    feedback = "已沿路径排布 " + count + " 个对象";
  } else if (action === "bind-text-path") {
    const textShape = bindTextToPath(selected);
    board.selectedIds = [textShape.id];
    feedback = "已绑定路径文字";
  } else if (action === "unbind-text-path") {
    if (selected.length === 1 && selected[0].textPathId !== undefined) {
      delete selected[0].textPathId;
      feedback = "已解除路径文字";
    }
  } else {
    return;
  }
  board.render();
  commit();
  if (feedback !== "") {
    notify(feedback);
  }
}

/** 多选时批量构造，选区不足时仍可先开工具再点选来源 */
function constructFromSelection(action: string, selected: Shape[]): void {
  const kind = getRelationKind(action);
  const selection = expandConstructionSelection(selected, kind);
  if (!validConstructionSources(kind, selection.sources, selection.edges.size > 0)) {
    // 不够构造时保留明确的来源，避免把上一个工具的结果自动带入下一个工具
    const isPointAndLine = kind === "parallel" || kind === "perpendicular";
    const canKeepSelection = isPointAndLine || selection.sources.length === 1;
    if (board.tool !== "select" || !canKeepSelection || selection.sources.length === 0) {
      board.setTool(kind);
      return;
    }
    board.startConstruction(kind, selection.sources, selection.edges);
    if (kind === "segment") {
      notify("再选一个点");
    } else if (isPointAndLine) {
      if (selection.sources[0].kind === "point") {
        notify("再选一条线或直边");
      } else {
        notify("再选一个点");
      }
    } else {
      notify("再选一条线或直边");
    }
    return;
  }
  const result = constructSelection(board.document, selection.sources, kind, selection.edges);
  if (result.created.length > 0) {
    board.selectedIds = [];
    for (const shape of result.created) {
      board.selectedIds.push(shape.id);
    }
    board.render();
    commit();
  }
  notifyConstruction(result);
}

/** 修改单个属性，先验证控件范围，再写入模型 */
function updateProperty(control: HTMLInputElement | HTMLSelectElement): void {
  if (board.settings.readOnly) {
    return;
  }
  try {
    let focusedRange = "";
    if (
      control instanceof HTMLInputElement &&
      control.type === "range" &&
      control === document.activeElement
    ) {
      focusedRange = control.dataset.property || "";
    }
    const changed = applyProperty(board.document, board.getSelectedShapes(), control);
    if (!changed) {
      return;
    }
    board.render();
    commit();
    // 属性面板重绘后把焦点还给滑块，方向键可以连续调整
    if (focusedRange !== "") {
      const next = document.querySelector(
        'input[type="range"][data-property="' + focusedRange + '"]'
      );
      if (next instanceof HTMLInputElement) {
        next.focus();
      }
    }
  } catch (error) {
    notify("无法更新属性：" + errorMessage(error));
    refreshPanels();
  }
}

/** 处理存档切换、作品名称和对象属性变化 */
function handleChange(event: Event): void {
  const control = event.target;
  if (
    control instanceof HTMLTextAreaElement &&
    control.id === "description-editor" &&
    !board.settings.readOnly
  ) {
    board.document.description = control.value;
    commit();
    return;
  }
  if (!(control instanceof HTMLInputElement) && !(control instanceof HTMLSelectElement)) {
    return;
  }
  if (board.settings.readOnly) {
    return;
  }
  if (control.dataset.textProperty !== undefined) {
    control.dataset.property = control.dataset.textProperty;
    updateProperty(control);
    return;
  }
  if (control.id === "document-name") {
    board.document.name = control.value;
    commit();
  } else if (control.id === "tool-stroke") {
    board.settings.stroke = control.value;
    board.render();
    scheduleSave();
  } else if (control.dataset.property !== undefined) {
    updateProperty(control);
  }
}

/** 在文字控件处理按键前接管保存快捷键，始终阻止浏览器保存网页 */
async function handleSaveShortcut(event: KeyboardEvent): Promise<void> {
  if ((!event.ctrlKey && !event.metaKey) || event.key.toLowerCase() !== "s") {
    return;
  }
  event.preventDefault();
  const activeDialog = document.querySelector("dialog[open]");
  if (activeDialog !== null) {
    const textDialog = getDialog("text-dialog");
    if (activeDialog !== textDialog) {
      return;
    }
    const form = getElement("text-form");
    if (form instanceof HTMLFormElement) {
      form.requestSubmit();
    }
    // 校验失败时留在文字对话框，等用户改完再保存
    if (textDialog.open) {
      return;
    }
  } else if (event.target instanceof HTMLElement) {
    event.target.blur();
  }
  await executeAction("save");
}

/** 键盘操作不干扰输入框、原生文本编辑或打开的对话框 */
async function handleKeyDown(event: KeyboardEvent): Promise<void> {
  if (event.defaultPrevented) {
    return;
  }
  const key = event.key.toLowerCase();
  const activeDialog = document.querySelector("dialog[open]");
  if (
    event.target instanceof HTMLInputElement ||
    event.target instanceof HTMLTextAreaElement ||
    event.target instanceof HTMLSelectElement ||
    activeDialog !== null
  ) {
    return;
  }
  if (choosingSymmetry && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "a") {
    return;
  }
  let action = "";
  if (event.ctrlKey || event.metaKey) {
    if (key === "z") {
      action = "undo";
      if (event.shiftKey) {
        action = "redo";
      }
    } else if (key === "y") {
      action = "redo";
    } else if (key === "c") {
      action = "copy";
    } else if (key === "v") {
      action = "paste";
    } else if (key === "h") {
      action = "hide";
    } else if (key === "a") {
      event.preventDefault();
      board.selectedIds = [];
      for (const shape of board.document.shapes) {
        if (!shape.hidden) {
          board.selectedIds.push(shape.id);
        }
      }
      board.render();
      refreshPanels();
      return;
    }
  } else if (key === "delete" || key === "backspace") {
    action = "delete";
  } else if (key === "enter" && choosingSymmetry) {
    if (event.target instanceof HTMLButtonElement) {
      return;
    }
    event.preventDefault();
    if (board.selectedIds.length < 2) {
      choosingSymmetry = false;
      board.setSymmetryReferenceSelection(false);
      refreshSymmetryButton();
      return;
    }
    action = "construct-reflect";
  } else if (key === "enter" && board.tool === "pen" && !board.settings.readOnly) {
    if (board.finishActivePen()) {
      event.preventDefault();
    }
    return;
  } else if (key === "escape") {
    if (choosingSymmetry) {
      choosingSymmetry = false;
      board.setSymmetryReferenceSelection(false);
      refreshSymmetryButton();
      refreshPanels();
      hideMessage();
      return;
    }
    board.cancelGesture();
    board.selectedIds = [];
    chooseTool("select");
    refreshPanels();
    hideMessage();
    return;
  } else if (key.startsWith("arrow")) {
    if (board.settings.readOnly) {
      return;
    }
    event.preventDefault();
    let distance = 1;
    if (event.shiftKey) {
      distance = LARGE_MOVE_DISTANCE;
    }
    const offset = { x: 0, y: 0 };
    if (key === "arrowleft") {
      offset.x = -distance;
    } else if (key === "arrowright") {
      offset.x = distance;
    } else if (key === "arrowup") {
      offset.y = -distance;
    } else if (key === "arrowdown") {
      offset.y = distance;
    } else {
      return;
    }
    for (const shape of board.getSelectedShapes()) {
      if (shape.locked) {
        continue;
      }
      if (shape.relation.kind === "point-on-outline") {
        const target = { x: shape.x + offset.x, y: shape.y + offset.y };
        slideAttachedPoint(board.document, shape, target, board.viewBounds());
        continue;
      }
      if (
        shape.relation.kind === "label" &&
        board.selectedIds.includes(shape.relation.sources[0])
      ) {
        continue;
      }
      if (isDependent(shape) && shape.relation.kind !== "label") {
        shape.relation = { kind: "none", sources: [] };
      }
      moveShape(shape, offset.x, offset.y);
    }
    board.render();
    commit();
    return;
  } else if (key === "v") {
    chooseTool("select");
  } else if (key === "h") {
    chooseTool("hand");
  } else if (key === "r") {
    chooseTool("rect");
  } else if (key === "o") {
    chooseTool("ellipse");
  } else if (key === "t") {
    chooseTool("text");
  }
  if (action !== "") {
    event.preventDefault();
    try {
      await executeAction(action);
    } catch (error) {
      notify(errorMessage(error));
    }
  }
}

/** 判断名称、说明或文字对象是否有尚未提交的输入 */
function hasTextDraft(): boolean {
  const title = getInput("document-name");
  const description = getElement("description-editor");
  if (title.value !== board.document.name) {
    return true;
  }
  if (
    description instanceof HTMLTextAreaElement &&
    description.value !== board.document.description
  ) {
    return true;
  }
  const textDialog = getDialog("text-dialog");
  const textInput = getElement("text-value");
  if (
    textDialog.open &&
    textInput instanceof HTMLTextAreaElement &&
    textInput.value !== initialDialogText
  ) {
    return true;
  }
  return board.hasTextDraft();
}

/** 仅在有未保存内容时监听退出，保存成功后解除监听 */
function syncLeaveWarning(): void {
  if (needsSave || hasTextDraft()) {
    window.addEventListener("beforeunload", confirmLeave);
  } else {
    window.removeEventListener("beforeunload", confirmLeave);
  }
}

/** 请求浏览器显示原生离开确认，是否弹出由浏览器决定 */
function confirmLeave(event: BeforeUnloadEvent): void {
  if (needsSave || hasTextDraft()) {
    event.preventDefault();
    event.returnValue = " ";
  }
}

/** 页面确认离开后再尝试保存已经提交的修改 */
function handlePageHide(): void {
  if (needsSave) {
    saveLocal();
  }
}

mountInterface();
initializeTheme();
archives = new Archives();
const initial = loadInitialDocument();
if (initial.settings !== undefined && initial.settings.inspectorOpen !== undefined) {
  setSidebar(initial.settings.inspectorOpen);
} else if (NARROW_WORKSPACE.matches) {
  setSidebar(false);
}
if (archives.find(archives.active) === undefined) {
  archives.create(initial);
}
archives.seedBuiltins();
board = new BoardCanvas(getElement("canvas-host"), initial, {
  changed: commit,
  draftChanged: syncLeaveWarning,
  constructed: notifyConstruction,
  selected: refreshPanels,
  viewChanged: refreshViewport,
  editText: editText,
  labelShape: labelShape,
  notify: notify,
  toolChanged: refreshToolButtons,
  symmetryClick: handleSymmetryReferenceClick
});
setupMathDialogs(board, commit);
setupExportDialog();
setupReplay();
refreshIcons();
history.push(initial);
chooseTool("select");
refreshPanels();
document.addEventListener("click", handleClick);
document.addEventListener("change", handleChange);
document.addEventListener("input", updateRangeValue);
getInput("document-name").addEventListener("input", syncLeaveWarning);
getElement("description-editor").addEventListener("input", syncLeaveWarning);
getElement("text-value").addEventListener("input", syncLeaveWarning);
getDialog("text-dialog").addEventListener("close", syncLeaveWarning);
document.addEventListener("keydown", handleSaveShortcut, { capture: true });
document.addEventListener("keydown", handleKeyDown);
document.addEventListener("paste", handleSvgPaste);
getInput("file-input").addEventListener("change", handleFileChange);
getInput("symbol-file").addEventListener("change", handleSymbolImport);
getElement("symbol-form").addEventListener("submit", handleSymbolSave);
getElement("text-form").addEventListener("submit", handleTextSubmit);
getElement("polygon-form").addEventListener("submit", handlePolygonSubmit);
getElement("array-form").addEventListener("submit", handleArraySubmit);
getElement("array-mode").addEventListener("change", handleArrayModeChange);
window.addEventListener("pagehide", handlePageHide);
syncLiveEntry();
void addMicroprogramArchive();

/** 将画布上选中的图形保存为一个命名组件 */
function handleSymbolSave(event: SubmitEvent): void {
  event.preventDefault();
  if (board.settings.readOnly) {
    return;
  }
  const input = getInput("symbol-name");
  const name = input.value.trim();
  if (name === "") {
    getElement("symbol-error").textContent = "请输入组件名称";
    input.focus();
    return;
  }
  try {
    saveSelectionAsSymbol(board.document, board.getSelectedShapes(), name);
    getDialog("symbol-dialog").close();
    board.render();
    commit();
    notify("已保存组件「" + name + "」");
  } catch (error) {
    const status = getElement("symbol-error");
    status.textContent = errorMessage(error);
  }
}

/** 复用作品导入，把 SVG 加入组件库但不替换当前画布 */
async function handleSymbolImport(): Promise<void> {
  const input = getInput("symbol-file");
  const file = input.files && input.files[0];
  input.value = "";
  if (!file || board.settings.readOnly) {
    return;
  }
  const current = board.document;
  try {
    if (!file.name.toLowerCase().endsWith(".svg")) {
      throw new Error("请选择 SVG 文件");
    }
    const imported = await openProject(file);
    if (board.settings.readOnly || board.document !== current) {
      return;
    }
    const shapes: Shape[] = [];
    for (const shape of imported.shapes) {
      if (!shape.hidden && !shape.auxiliary) {
        shapes.push(shape);
      }
    }
    saveSelectionAsSymbol(current, shapes, imported.name, false);
    commit();
    notify("已导入组件「" + imported.name + "」");
  } catch (error) {
    notify("组件导入失败：" + errorMessage(error));
  }
}

/** 用普通 SVG 导入流程创建内置存档，直接复用文档截图的源文件 */
async function loadMicroprogramArchive(): Promise<BoardDocument> {
  const file = new File([microprogramSvg], "微程序控制器工作流程.svg", { type: "image/svg+xml" });
  return openProject(file);
}

/** 补入示例后只刷新存档列表，保留当前画布和选区 */
async function addMicroprogramArchive(): Promise<void> {
  try {
    if (await archives.seedMicroprogram(loadMicroprogramArchive)) {
      renderArchives();
    }
  } catch (error) {
    notify("无法添加流程图存档：" + errorMessage(error));
  }
}

/** 从系统剪贴板读取 SVG 代码并直接粘贴为可编辑画布图元 */
async function handleSvgPaste(event: ClipboardEvent): Promise<void> {
  if (board.settings.readOnly) {
    return;
  }
  const target = event.target;
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    document.querySelector("dialog[open]") !== null
  ) {
    return;
  }
  if (target instanceof HTMLElement && target.isContentEditable) {
    return;
  }
  if (event.clipboardData === null) {
    return;
  }
  const text = event.clipboardData.getData("text/plain");
  if (!text.includes("<svg")) {
    return;
  }
  event.preventDefault();
  try {
    const view = board.viewBounds();
    const center = { x: view.x + view.width / 2, y: view.y + view.height / 2 };
    const imported = await parseSvgSnippetToShapes(text, center);
    if (board.document.shapes.length + imported.length > MAX_SHAPES) {
      notify("粘贴后对象数量超过上限");
      return;
    }
    const createdIds: string[] = [];
    for (const shape of imported) {
      shape.layer = board.document.shapes.length;
      board.document.shapes.push(shape);
      createdIds.push(shape.id);
    }
    board.selectedIds = createdIds;
    board.render();
    commit();
    notify("已粘贴 " + imported.length + " 个 SVG 对象");
  } catch (error) {
    notify("粘贴 SVG 失败：" + errorMessage(error));
  }
}

/** 只读模式允许浏览、切换视图和导出，不允许改变作品或存档 */
function isViewAction(action: string): boolean {
  if (action === "replay" || action.startsWith("replay-")) {
    return true;
  }
  return [
    "readonly",
    "toggle-theme",
    "save",
    "copy",
    "copy-svg",
    "copy-svg-selection",
    "point-playback",
    "export",
    "close-export",
    "export-svg",
    "export-animated-svg",
    "export-png",
    "export-project",
    "zoom-in",
    "zoom-out",
    "reset-zoom",
    "fit",
    "grid",
    "axes",
    "snap",
    "toggle-inspector",
    "tab-objects",
    "tab-properties",
    "tab-description",
    "open-archive-order",
    "close-archive-order",
    "cancel-delete"
  ].includes(action);
}

/** 按当前作品状态禁用修改入口，快捷键另由命令入口统一校验 */
function applyReadOnlyControls(): void {
  const readonly = board.settings.readOnly;
  getInput("document-name").disabled = readonly;
  for (const button of document.querySelectorAll(
    "[data-visibility], [data-object-lock], #component-picker-button, [data-insert-icon], [data-insert-symbol], [data-delete-symbol]"
  )) {
    if (button instanceof HTMLButtonElement) {
      button.disabled = readonly;
    }
  }
  for (const control of document.querySelectorAll("[data-property]")) {
    if (control instanceof HTMLInputElement || control instanceof HTMLSelectElement) {
      if (readonly) {
        control.disabled = true;
      }
    }
  }
  const sourceEditor = document.getElementById("svg-source-editor");
  if (sourceEditor instanceof HTMLTextAreaElement) {
    sourceEditor.disabled = readonly;
  }
  for (const button of document.querySelectorAll(
    "button[data-action], button[data-tool], input#tool-stroke"
  )) {
    if (!(button instanceof HTMLButtonElement) && !(button instanceof HTMLInputElement)) {
      continue;
    }
    if (button instanceof HTMLInputElement) {
      button.disabled = readonly;
      continue;
    }
    const action = button.dataset.action;
    if (action !== undefined && !["undo", "redo", "page-add", "page-duplicate"].includes(action)) {
      button.disabled = readonly && !isViewAction(action);
    }
    if (button.dataset.tool !== undefined) {
      button.disabled =
        readonly && button.dataset.tool !== "select" && button.dataset.tool !== "hand";
    }
  }
}

/** 同步标题栏存档选择，选项值使用存档编号 */
function renderArchives(): void {
  renderArchivePicker(archives.items, archives.active);
}

/** 切换存档后重置撤销记录，避免修改跨存档混在一起 */
function openArchive(id: string): void {
  const document = archives.open(id);
  showDocument(document);
  history.reset(document);
  refreshPanels();
  if (!board.settings.readOnly) {
    scheduleSave();
  }
}

/** 保存当前作品后切换存档，重复选择当前项时保留撤销记录 */
function switchArchive(id: string): void {
  if (id === archives.active || !saveBeforeLeaving()) {
    return;
  }
  // 保存时可能合并重复作品，合并后不必再打开同一份存档
  if (id === archives.active) {
    return;
  }
  try {
    openArchive(id);
    notify("已切换到「" + board.document.name + "」");
  } catch (error) {
    notify("切换失败：" + errorMessage(error));
  }
}

/** 删除前展示存档名称，只有明确确认后才移除本地数据 */
function requestDeleteArchive(id: string): void {
  if (board.settings.readOnly) {
    return;
  }
  if (archives.find(id) === undefined) {
    archives.save(board.document);
    id = archives.active;
  }
  const item = archives.find(id);
  if (item === undefined) {
    return;
  }
  deleteArchiveId = id;
  getElement("delete-archive-name").textContent = "删除「" + item.document.name + "」？";
  getElement("delete-error").textContent = "";
  getDialog("delete-dialog").showModal();
}

/** 更新选区上方的文字配置，不重建正在输入的控件 */
function refreshTextToolbar(): void {
  if (board === undefined) {
    return;
  }
  const shapes = board.getSelectedShapes();
  let selected: Shape | undefined;
  if (shapes.length === 1) {
    selected = shapes[0];
  }
  updateTextToolbar(selected, board.getSelectionBounds(), board.settings.readOnly);
}

/** 面板标签使用统一选中状态 */
function syncTabs(active: string): void {
  for (const name of ["properties", "objects", "description"]) {
    const button = getElement(name + "-tab");
    button.classList.toggle("active", name === active);
    button.setAttribute("aria-pressed", String(name === active));
  }
}

/** 切换阵列方式时只展示对应的输入字段 */
function handleArrayModeChange(): void {
  const modeSelect = getElement("array-mode");
  if (!(modeSelect instanceof HTMLSelectElement)) {
    return;
  }
  const polar = modeSelect.value === "polar";
  getElement("array-grid-fields").hidden = polar;
  getElement("array-polar-fields").hidden = !polar;
}

/** 读取阵列参数并生成网格或环形阵列副本 */
function handleArraySubmit(event: SubmitEvent): void {
  event.preventDefault();
  if (board.settings.readOnly) {
    return;
  }
  const modeSelect = getElement("array-mode");
  if (!(modeSelect instanceof HTMLSelectElement)) {
    return;
  }
  const selected = board.getSelectedShapes();
  try {
    let createdIds: string[] = [];
    if (modeSelect.value === "polar") {
      const count = Number(getInput("array-count").value);
      const radius = Number(getInput("array-radius").value);
      createdIds = createPolarArray(board.document, selected, count, radius);
    } else {
      const rows = Number(getInput("array-rows").value);
      const columns = Number(getInput("array-columns").value);
      const gapX = Number(getInput("array-gap-x").value);
      const gapY = Number(getInput("array-gap-y").value);
      createdIds = createGridArray(board.document, selected, rows, columns, gapX, gapY);
    }
    getDialog("array-dialog").close();
    if (createdIds.length > 0) {
      board.selectedIds = createdIds;
      board.render();
      commit();
      notify("已生成 " + createdIds.length + " 个阵列对象");
    }
  } catch (error) {
    notify(errorMessage(error));
  }
}

/** 检查边数后进入正多边形工具，实际大小由拖动决定 */
function handlePolygonSubmit(event: SubmitEvent): void {
  event.preventDefault();
  const input = getInput("polygon-sides");
  if (!input.reportValidity() || board.settings.readOnly) {
    return;
  }
  board.settings.polygonSides = Number(input.value);
  scheduleSave();
  board.setTool("polygon");
  getDialog("polygon-dialog").close();
}
