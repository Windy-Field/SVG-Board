import { createBoardSettings } from "../core/model";
import type { BoardDocument, Shape } from "../core/types";

/** 统一作品中一组对象的编号与依赖引用，供主画板和分页内容共用 */
function normalizeShapes(shapes: Shape[]): void {
  const ids = new Map<string, string>();
  for (let index = 0; index < shapes.length; index = index + 1) {
    ids.set(shapes[index].id, String(index));
  }
  const groups = new Map<string, string>();
  for (const shape of shapes) {
    shape.id = ids.get(shape.id) || "";
    for (let index = 0; index < shape.relation.sources.length; index = index + 1) {
      const source = shape.relation.sources[index];
      shape.relation.sources[index] = ids.get(source) || source;
    }
    if (shape.textPathId !== undefined && shape.textPathId !== "") {
      shape.textPathId = ids.get(shape.textPathId) || shape.textPathId;
    }
    if (shape.group !== "") {
      if (!groups.has(shape.group)) {
        groups.set(shape.group, String(groups.size));
      }
      shape.group = groups.get(shape.group) || "";
    }
  }
}

/** 比较作品内容时将随机编号转换为顺序编号，重复导入同一作品只保留一份 */
export function archiveContent(document: BoardDocument): string {
  const copy = structuredClone(document);
  const settings = copy.settings || createBoardSettings();
  // 视角和侧栏开合不改变作品内容，不能因此新增重复空白存档
  delete settings.viewport;
  delete settings.inspectorOpen;
  normalizeShapes(copy.shapes);
  if (copy.pages !== undefined) {
    for (let index = 0; index < copy.pages.length; index = index + 1) {
      const page = copy.pages[index];
      if (copy.activePageId === page.id) {
        copy.activePageId = String(index);
      }
      page.id = String(index);
      normalizeShapes(page.shapes);
    }
  }
  // 裁剪范围自动计算，画板尺寸则是用户设置的一部分
  return JSON.stringify({
    name: copy.name.trim(),
    description: copy.description,
    background: copy.background,
    width: copy.width,
    height: copy.height,
    settings: settings,
    shapes: copy.shapes,
    symbols: copy.symbols,
    pages: copy.pages,
    activePageId: copy.activePageId
  });
}
