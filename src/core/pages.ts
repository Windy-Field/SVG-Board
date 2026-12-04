import { BOARD_HEIGHT, BOARD_WIDTH, DEFAULT_BACKGROUND, MAX_PAGES } from "./model";
import type { BoardDocument, BoardPage } from "./types";

/** 同步当前正在编辑的画板内容到对应页面记录，未开启多页时保持原样 */
export function syncActivePage(document: BoardDocument): void {
  if (document.pages === undefined || document.pages.length === 0) {
    return;
  }
  let target: BoardPage | undefined;
  for (const page of document.pages) {
    if (page.id === document.activePageId) {
      target = page;
      break;
    }
  }
  if (target === undefined) {
    target = document.pages[0];
    document.activePageId = target.id;
  }
  target.width = document.width;
  target.height = document.height;
  target.background = document.background;
  target.shapes = structuredClone(document.shapes);
}

/** 将指定页面内容载入顶层画板，确保画布与导出使用同一份数据 */
function loadPageIntoDocument(document: BoardDocument, page: BoardPage): void {
  document.activePageId = page.id;
  document.width = page.width;
  document.height = page.height;
  document.background = page.background;
  document.shapes = structuredClone(page.shapes);
}

/** 首次开启多页时先把当前画布收为第一页，随后新建空白页或复制当前页并切换 */
export function addBoardPage(document: BoardDocument, duplicateCurrent: boolean): BoardPage {
  if (document.pages === undefined || document.pages.length === 0) {
    const firstId = crypto.randomUUID();
    const firstPage: BoardPage = {
      id: firstId,
      name: "第 1 页",
      width: document.width,
      height: document.height,
      background: document.background,
      shapes: structuredClone(document.shapes)
    };
    document.pages = [firstPage];
    document.activePageId = firstId;
  } else {
    syncActivePage(document);
  }
  if (document.pages.length >= MAX_PAGES) {
    throw new Error("画板页数已达上限");
  }
  const nextNumber = document.pages.length + 1;
  let newPage: BoardPage = {
    id: crypto.randomUUID(),
    name: "第 " + nextNumber + " 页",
    width: BOARD_WIDTH,
    height: BOARD_HEIGHT,
    background: DEFAULT_BACKGROUND,
    shapes: []
  };
  if (duplicateCurrent) {
    const idMap = new Map<string, string>();
    const groupMap = new Map<string, string>();
    const copiedShapes = structuredClone(document.shapes);
    for (const shape of copiedShapes) {
      idMap.set(shape.id, crypto.randomUUID());
      if (shape.group !== "" && !groupMap.has(shape.group)) {
        groupMap.set(shape.group, crypto.randomUUID());
      }
    }
    for (const shape of copiedShapes) {
      shape.id = idMap.get(shape.id) || crypto.randomUUID();
      if (shape.group !== "") {
        shape.group = groupMap.get(shape.group) || shape.group;
      }
      for (let index = 0; index < shape.relation.sources.length; index = index + 1) {
        const mapped = idMap.get(shape.relation.sources[index]);
        if (mapped !== undefined) {
          shape.relation.sources[index] = mapped;
        }
      }
      if (shape.textPathId !== undefined) {
        const mappedPath = idMap.get(shape.textPathId);
        if (mappedPath !== undefined) {
          shape.textPathId = mappedPath;
        }
      }
    }
    newPage = {
      id: crypto.randomUUID(),
      name: "第 " + nextNumber + " 页",
      width: document.width,
      height: document.height,
      background: document.background,
      shapes: copiedShapes
    };
  }
  document.pages.push(newPage);
  loadPageIntoDocument(document, newPage);
  return newPage;
}

/** 切换到指定编号的画板页面，切换前保存当前页修改 */
export function switchBoardPage(document: BoardDocument, pageId: string): boolean {
  if (document.pages === undefined || document.activePageId === pageId) {
    return false;
  }
  syncActivePage(document);
  for (const page of document.pages) {
    if (page.id === pageId) {
      loadPageIntoDocument(document, page);
      return true;
    }
  }
  return false;
}

/** 删除指定画板页面；只剩一页时收起多页列表回到普通单页状态 */
export function deleteBoardPage(document: BoardDocument, pageId: string): boolean {
  if (document.pages === undefined || document.pages.length <= 1) {
    return false;
  }
  syncActivePage(document);
  const remaining: BoardPage[] = [];
  let removedIndex = -1;
  for (let index = 0; index < document.pages.length; index = index + 1) {
    if (document.pages[index].id === pageId) {
      removedIndex = index;
    } else {
      remaining.push(document.pages[index]);
    }
  }
  if (removedIndex < 0) {
    return false;
  }
  if (remaining.length === 1) {
    const only = remaining[0];
    loadPageIntoDocument(document, only);
    delete document.pages;
    delete document.activePageId;
    return true;
  }
  document.pages = remaining;
  if (document.activePageId === pageId) {
    const nextIndex = Math.min(removedIndex, remaining.length - 1);
    loadPageIntoDocument(document, remaining[nextIndex]);
  }
  return true;
}
