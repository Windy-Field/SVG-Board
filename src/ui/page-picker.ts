import { createElement, Trash2 } from "lucide";
import { MAX_PAGES } from "../core/model";
import type { BoardDocument, BoardPage } from "../core/types";

// 菜单与页码按钮、窗口边缘的间距，单位为屏幕像素
const MENU_GAP = 8;

/** 页码菜单由浏览器管理关闭和焦点，打开时靠近画布右下角 */
export function setupPagePicker(): void {
  const trigger = document.getElementById("page-picker-button");
  const menu = document.getElementById("page-picker");
  const host = document.getElementById("canvas-host");
  if (trigger === null || menu === null || host === null) {
    return;
  }
  trigger.addEventListener("click", positionPagePicker);
  menu.addEventListener("keydown", handlePagePickerKey);
  const observer = new ResizeObserver(positionPagePicker);
  observer.observe(host);
}

/** 菜单向上展开，并限制宽高，避免窄屏裁掉操作按钮 */
function positionPagePicker(): void {
  const trigger = document.getElementById("page-picker-button");
  const menu = document.getElementById("page-picker");
  if (trigger === null || menu === null) {
    return;
  }
  const bounds = trigger.getBoundingClientRect();
  menu.style.right = Math.max(MENU_GAP, window.innerWidth - bounds.right) + "px";
  menu.style.bottom = window.innerHeight - bounds.top + MENU_GAP + "px";
  menu.style.maxWidth = Math.max(0, bounds.right - MENU_GAP) + "px";
  menu.style.maxHeight = Math.max(0, bounds.top - MENU_GAP * 2) + "px";
}

/** 按 Esc 只关闭分页菜单，不清空画布选区 */
function handlePagePickerKey(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    event.stopPropagation();
    closePagePicker(true);
  }
}

/** 分页操作后关闭菜单，按需把焦点还给页码按钮 */
export function closePagePicker(restoreFocus = false): void {
  const menu = document.getElementById("page-picker");
  if (menu === null || !menu.matches(":popover-open")) {
    return;
  }
  menu.hidePopover();
  const trigger = document.getElementById("page-picker-button");
  if (restoreFocus && trigger !== null) {
    trigger.focus();
  }
}

/** 同步页码和操作权限，选区变化时不重建已打开的菜单 */
export function renderPagePicker(board: BoardDocument, readOnly: boolean): void {
  const pages = board.pages || [];
  let activeIndex = 0;
  const entries: string[][] = [];
  for (let index = 0; index < pages.length; index = index + 1) {
    const page = pages[index];
    if (page.id === board.activePageId) {
      activeIndex = index;
    }
    entries.push([page.id, page.name]);
  }
  const label = document.getElementById("page-picker-label");
  const list = document.getElementById("page-picker-list");
  if (label === null || list === null) {
    return;
  }
  const total = Math.max(1, pages.length);
  label.textContent = "第 " + (activeIndex + 1) + " / " + total + " 页";
  for (const button of document.querySelectorAll(
    '[data-action="page-add"], [data-action="page-duplicate"]'
  )) {
    if (button instanceof HTMLButtonElement) {
      button.disabled = readOnly || total >= MAX_PAGES;
    }
  }
  const key = JSON.stringify([entries, activeIndex, readOnly]);
  if (list.dataset.pages === key) {
    return;
  }
  list.dataset.pages = key;
  list.replaceChildren();
  if (pages.length === 0) {
    const row = document.createElement("li");
    row.className = "page-item";
    const current = document.createElement("span");
    current.textContent = "第 1 页";
    current.setAttribute("aria-current", "page");
    row.append(current);
    list.append(row);
    return;
  }
  for (let index = 0; index < pages.length; index = index + 1) {
    const row = createPageRow(pages[index], index === activeIndex, readOnly || total === 1);
    list.append(row);
  }
}

/** 使用独立的文字和删除按钮，页名按普通文字显示 */
function createPageRow(page: BoardPage, active: boolean, cannotDelete: boolean): HTMLElement {
  const row = document.createElement("li");
  row.className = "page-item";
  const select = document.createElement("button");
  select.type = "button";
  select.dataset.pageId = page.id;
  select.textContent = page.name;
  select.title = page.name;
  if (active) {
    select.setAttribute("aria-current", "page");
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "icon-button";
  remove.dataset.deletePage = page.id;
  remove.setAttribute("aria-label", "删除「" + page.name + "」");
  remove.title = "删除页面";
  remove.disabled = cannotDelete;
  const icon = createElement(Trash2);
  icon.setAttribute("aria-hidden", "true");
  remove.append(icon);
  row.append(select, remove);
  return row;
}
