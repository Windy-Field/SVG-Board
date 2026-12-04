import { createElement, FileUp, Plus } from "lucide";
import type { BoardSymbol } from "../core/types";
import { BUILTIN_ICON_CATEGORIES } from "../objects/symbols";

// 浮层与工具按钮和窗口边缘的间距，单位为屏幕像素
const PICKER_GAP = 8;
let customListKey = "";

/** 添加可折叠的组件分类，返回用于放置选项的容器 */
function addCategory(picker: HTMLElement, label: string, open: boolean): HTMLElement {
  const category = document.createElement("details");
  category.name = "component-categories";
  category.open = open;
  const summary = document.createElement("summary");
  summary.textContent = label;
  const contents = document.createElement("div");
  category.append(summary, contents);
  picker.append(category);
  return contents;
}

/** 初始化左侧组件库，展开第一类，其他分类由原生折叠控件管理 */
export function setupComponentPicker(): void {
  const trigger = document.getElementById("component-picker-button");
  const picker = document.getElementById("component-picker");
  if (trigger === null || picker === null) {
    return;
  }
  for (const category of BUILTIN_ICON_CATEGORIES) {
    const isFirst = category === BUILTIN_ICON_CATEGORIES[0];
    const grid = addCategory(picker, category.label, isFirst);
    grid.className = "component-grid";
    for (const item of category.items) {
      const button = document.createElement("button");
      button.type = "button";
      button.dataset.insertIcon = item.key;
      button.title = item.label;
      const icon = createElement(item.node);
      icon.setAttribute("aria-hidden", "true");
      const label = document.createElement("span");
      label.textContent = item.label;
      button.append(icon, label);
      grid.append(button);
    }
  }
  const customList = addCategory(picker, "我的组件", false);
  addComponentActions(customList);
  customList.id = "custom-components";
  customList.className = "component-list";
  trigger.addEventListener("click", positionPicker);
  trigger.addEventListener("keydown", handlePickerKey);
  window.addEventListener("resize", positionPicker);
  picker.addEventListener("toggle", syncPickerState);
  picker.addEventListener("keydown", handlePickerKey);
}

/** 把创建和导入入口放在组件列表外，方便连续添加组件 */
function addComponentActions(list: HTMLElement): void {
  const category = list.parentElement;
  if (category === null) {
    return;
  }
  const actions = document.createElement("div");
  actions.className = "component-import";
  actions.append(
    createComponentAction("save-symbol", "将选区存为组件", Plus),
    createComponentAction("import-symbol", "导入 SVG 组件", FileUp)
  );
  category.insertBefore(actions, list);
}

/** 创建带名称和图标的组件命令按钮 */
function createComponentAction(
  action: string,
  label: string,
  node: typeof Plus
): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.action = action;
  const icon = createElement(node);
  icon.setAttribute("aria-hidden", "true");
  button.append(icon, label);
  return button;
}

/** 在按钮右侧定位，靠近底部时向上展开并保留窗口留白 */
function positionPicker(): void {
  const trigger = document.getElementById("component-picker-button");
  const picker = document.getElementById("component-picker");
  if (trigger === null || picker === null) {
    return;
  }
  const bounds = trigger.getBoundingClientRect();
  const left = bounds.right + PICKER_GAP;
  const bottom = Math.max(PICKER_GAP, window.innerHeight - bounds.bottom);
  picker.style.left = left + "px";
  picker.style.bottom = bottom + "px";
  picker.style.maxWidth = Math.max(0, window.innerWidth - left - PICKER_GAP) + "px";
  picker.style.maxHeight = Math.max(0, window.innerHeight - bottom - PICKER_GAP) + "px";
}

/** 把自动关闭、再次点击和键盘切换同步到按钮的展开状态 */
function syncPickerState(): void {
  const trigger = document.getElementById("component-picker-button");
  const picker = document.getElementById("component-picker");
  if (trigger !== null && picker !== null) {
    const open = picker.matches(":popover-open");
    trigger.setAttribute("aria-expanded", String(open));
  }
}

/** 在组件库内按 Escape 只收起浮层，保留画布选区 */
function handlePickerKey(event: KeyboardEvent): void {
  const picker = document.getElementById("component-picker");
  if (event.key === "Escape" && picker !== null && picker.matches(":popover-open")) {
    event.preventDefault();
    event.stopPropagation();
    closeComponentPicker(true);
  }
}

/** 收起组件库，键盘关闭或插入完成后可将焦点送回入口 */
export function closeComponentPicker(restoreFocus: boolean): void {
  const picker = document.getElementById("component-picker");
  if (picker === null || !picker.matches(":popover-open")) {
    return;
  }
  picker.hidePopover();
  const trigger = document.getElementById("component-picker-button");
  if (restoreFocus && trigger instanceof HTMLButtonElement) {
    trigger.focus();
  }
}

/** 更新自定义组件列表，选区变化时保留折叠状态和键盘焦点 */
export function renderCustomComponents(symbols: BoardSymbol[] | undefined): void {
  const list = document.getElementById("custom-components");
  if (list === null) {
    return;
  }
  const components = symbols || [];
  const labels: string[][] = [];
  for (const symbol of components) {
    labels.push([symbol.id, symbol.name]);
  }
  const key = JSON.stringify(labels);
  if (key === customListKey) {
    return;
  }
  customListKey = key;
  const restoreCategoryFocus = list.contains(document.activeElement);
  list.replaceChildren();
  if (restoreCategoryFocus) {
    const category = list.closest("details");
    if (category !== null) {
      const summary = category.querySelector("summary");
      if (summary !== null) {
        summary.focus();
      }
    }
  }
  if (components.length === 0) {
    const empty = document.createElement("p");
    empty.textContent = "暂无自定义组件";
    list.append(empty);
    return;
  }
  for (const symbol of components) {
    const row = document.createElement("div");
    row.className = "component-row";
    const insert = document.createElement("button");
    insert.type = "button";
    insert.dataset.insertSymbol = symbol.id;
    insert.textContent = symbol.name;
    insert.title = symbol.name;
    const remove = document.createElement("button");
    remove.type = "button";
    remove.className = "icon-button";
    remove.dataset.deleteSymbol = symbol.id;
    remove.title = "删除组件";
    remove.setAttribute("aria-label", "删除组件：" + symbol.name);
    const icon = document.createElement("i");
    icon.dataset.lucide = "trash-2";
    icon.setAttribute("aria-hidden", "true");
    remove.append(icon);
    row.append(insert, remove);
    list.append(row);
  }
}
