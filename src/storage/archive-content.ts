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
  // 裁剪范围随保存更新，去重比较名称、说明、画布颜色和可编辑对象
  let emptySize = "";
  if (copy.shapes.length === 0) {
    emptySize = copy.width + "x" + copy.height;
  }
  return JSON.stringify({
    name: copy.name.trim(),
    description: copy.description,
    background: copy.background,
    shapes: copy.shapes,
    symbols: copy.symbols,
    pages: copy.pages,
    activePageId: copy.activePageId,
    emptySize: emptySize
  });
}
