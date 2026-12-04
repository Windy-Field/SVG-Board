import assert from "node:assert/strict";
import { test } from "node:test";
import { JSDOM } from "jsdom";
import { createBoardSettings, createDocument, createShape, MAX_ZOOM } from "../src/core/model";
import { parseDocument } from "../src/storage/document";
import {
  applySceneNodesToShape,
  convertShapeToPath,
  cornerNode,
  insertPathNode,
  removePathNode,
  togglePathClosed,
  togglePathSmooth
} from "../src/geometry/paths";
import { simplifyPoints, smoothShapePath } from "../src/geometry/path-smoothing";
import { applyBooleanOperation } from "../src/geometry/boolean-ops";
import {
  createGridArray,
  createPolarArray,
  createSymmetryCopies,
  flipShapes
} from "../src/geometry/shape-transforms";
import { updateRelations } from "../src/geometry/geometry";
import { addBoardPage, deleteBoardPage, switchBoardPage } from "../src/core/pages";
import {
  BUILTIN_ICON_CATEGORIES,
  insertBuiltinIcon,
  insertSymbolInstance,
  removeSymbol,
  saveSelectionAsSymbol,
  syncSymbolFromSelection
} from "../src/objects/symbols";
import { arrangeSelectionOnPath, bindTextToPath } from "../src/geometry/path-layout";
import { injectSvgAnimations } from "../src/storage/svg-animation";

/** 验证矢量样式和路径节点保存后能完整恢复 */
function testDocumentRoundTrip(): void {
  const board = createDocument();
  const rect = createShape("rect", { x: 40, y: 50 });
  rect.width = 120;
  rect.height = 80;
  rect.gradient = { kind: "linear", startColor: "#ff0000", endColor: "#0000ff", angle: 45 };
  rect.shadow = { color: "#0f172a", blur: 10, offsetX: 3, offsetY: 4 };
  rect.lineCap = "square";
  rect.lineJoin = "bevel";
  rect.svgAnimation = "draw";
  rect.animationDuration = 2.5;

  const line = createShape("line", { x: 100, y: 200 });
  line.width = 180;
  line.height = 0;
  line.startHead = "circle";
  line.endHead = "hollow-triangle";

  const path = createShape("path", { x: 0, y: 0 });
  applySceneNodesToShape(
    path,
    [cornerNode({ x: 20, y: 20 }), cornerNode({ x: 120, y: 80 }), cornerNode({ x: 60, y: 140 })],
    true
  );

  const label = createShape("text", { x: 20, y: 20 });
  label.text = "路径文字";
  label.textPathId = path.id;

  board.shapes.push(rect, line, path, label);

  const restored = parseDocument(JSON.stringify(board));
  assert.deepEqual(restored, board);
}
test("新增矢量属性与扩展结构往返校验", testDocumentRoundTrip);

/** 校验编辑设置可完整恢复，旧文件可以缺少设置，错误值不会进入画板 */
function testBoardSettings(): void {
  const board = createDocument();
  assert.equal(parseDocument(JSON.stringify(board)).settings, undefined);
  const settings = createBoardSettings();
  settings.snap = false;
  settings.showGrid = false;
  settings.stroke = "#123456";
  settings.fill = "none";
  settings.readOnly = true;
  settings.polygonSides = 7;
  settings.inspectorOpen = false;
  settings.viewport = { x: -430, y: 160, zoom: 1.8 };
  board.settings = settings;
  assert.deepEqual(parseDocument(JSON.stringify(board)).settings, settings);
  settings.viewport.zoom = MAX_ZOOM + 1;
  /** 尝试读取超出缩放范围的作品 */
  function readInvalidZoom(): void {
    parseDocument(JSON.stringify(board));
  }
  assert.throws(readInvalidZoom);
}
test("作品设置保存后完整恢复并兼容旧文件", testBoardSettings);

/** 旧作品不再显示辅助线，对称副本断开关联但保留已保存的几何数据 */
function testLegacyDrawingSettings(): void {
  const document = createDocument();
  const original = createShape("rect", { x: 100, y: 200 });
  const follower = createShape("rect", { x: 600, y: 200 });
  follower.rotation = 30;
  const legacyFollower = Object.assign({}, follower, {
    relation: { kind: "symmetry", sources: [original.id], symmetryIndex: 1, symmetryTotal: 2 }
  });
  const legacy = Object.assign({}, document, {
    shapes: [original, legacyFollower],
    guides: [{ id: "old-guide", axis: "vertical", position: 400 }],
    symmetry: { kind: "vertical", count: 2 }
  });
  const restored = parseDocument(JSON.stringify(legacy));
  assert.equal("guides" in restored, false);
  assert.equal("symmetry" in restored, false);
  assert.deepEqual(restored.shapes[1], follower);
  restored.shapes[0].x = 180;
  updateRelations(restored);
  assert.equal(restored.shapes[1].x, 600);
}
test("旧存档忽略参考线设置并保留对称副本", testLegacyDrawingSettings);

/** 验证钢笔路径节点插入、删除、平滑切换、闭合切换及多边形转路径 */
function testPathNodeOperations(): void {
  const path = createShape("path", { x: 0, y: 0 });
  applySceneNodesToShape(
    path,
    [cornerNode({ x: 0, y: 0 }), cornerNode({ x: 100, y: 0 }), cornerNode({ x: 100, y: 100 })],
    false
  );
  assert.ok(path.pathNodes !== undefined);
  assert.equal(path.pathNodes.length, 3);
  assert.equal(insertPathNode(path, 0), true);
  assert.equal(path.pathNodes.length, 4);
  assert.equal(togglePathSmooth(path), true);
  assert.equal(path.pathNodes[1].smooth, true);
  assert.equal(togglePathClosed(path), true);
  assert.equal(path.pathClosed, true);
  assert.equal(removePathNode(path), true);
  assert.equal(path.pathNodes.length, 3);

  const poly = createShape("polygon", { x: 10, y: 10 });
  poly.width = 80;
  poly.height = 80;
  poly.points = [
    { x: 40, y: 0 },
    { x: 80, y: 80 },
    { x: 0, y: 80 }
  ];
  assert.equal(convertShapeToPath(poly), true);
  assert.equal(poly.kind, "path");
  assert.equal(poly.pathClosed, true);
}
test("路径节点编辑与多边形转路径", testPathNodeOperations);

/** 验证自由画笔路径抽稀和平滑矢量化保留画笔类型并减少冗余点 */
function testPencilSmoothing(): void {
  const lineWithNoise = [
    { x: 0, y: 0 },
    { x: 20, y: 0.3 },
    { x: 40, y: -0.2 },
    { x: 60, y: 0.1 },
    { x: 100, y: 0 },
    { x: 100, y: 100 }
  ];
  const simplified = simplifyPoints(lineWithNoise, 2);
  assert.equal(simplified.length, 3);

  const pencil = createShape("pencil", { x: 0, y: 0 });
  pencil.width = 100;
  pencil.height = 100;
  pencil.path = "M 0 0 L 25 1 L 50 0 L 75 1 L 100 0 L 100 100";
  assert.equal(smoothShapePath(pencil, 2), true);
  assert.equal(pencil.kind, "pencil");
  assert.ok(pencil.pathNodes !== undefined && pencil.pathNodes.length <= 4);
}
test("自由画笔抽稀与平滑矢量化", testPencilSmoothing);

/** 验证布尔并集、挖孔差集、交集与异或运算及多次布尔嵌套 */
function testBooleanOperations(): void {
  const board = createDocument();
  const outer = createShape("rect", { x: 0, y: 0 });
  outer.width = 100;
  outer.height = 100;
  const inner = createShape("rect", { x: 25, y: 25 });
  inner.width = 50;
  inner.height = 50;
  board.shapes.push(outer, inner);

  const hole = applyBooleanOperation(board, [outer, inner], "subtract");
  assert.equal(hole.kind, "path");
  assert.equal(hole.pathClosed, true);
  assert.equal(board.shapes.length, 1);
  assert.ok(hole.path.includes("Z"));

  const side = createShape("rect", { x: 80, y: 0 });
  side.width = 60;
  side.height = 100;
  board.shapes.push(side);
  const unified = applyBooleanOperation(board, [hole, side], "union");
  assert.equal(unified.kind, "path");
  assert.equal(unified.width, 140);

  const boxA = createShape("rect", { x: 0, y: 0 });
  boxA.width = 100;
  boxA.height = 100;
  const boxB = createShape("rect", { x: 50, y: 0 });
  boxB.width = 100;
  boxB.height = 100;
  const board2 = createDocument();
  board2.shapes.push(boxA, boxB);
  const intersected = applyBooleanOperation(board2, [boxA, boxB], "intersect");
  assert.equal(intersected.x, 50);
  assert.equal(intersected.width, 50);

  const boxC = createShape("rect", { x: 0, y: 0 });
  boxC.width = 80;
  boxC.height = 80;
  const boxD = createShape("rect", { x: 40, y: 0 });
  boxD.width = 80;
  boxD.height = 80;
  const board3 = createDocument();
  board3.shapes.push(boxC, boxD);
  const excluded = applyBooleanOperation(board3, [boxC, boxD], "exclude");
  assert.equal(excluded.width, 120);
}
test("封闭图形布尔并减交异或与带孔洞复合运算", testBooleanOperations);

/** 验证翻转选区和生成网格、环形阵列 */
function testShapeTransforms(): void {
  const board = createDocument();
  const item = createShape("rect", { x: 50, y: 50 });
  item.width = 40;
  item.height = 20;
  item.rotation = 30;
  board.shapes.push(item);
  assert.equal(flipShapes([item], "horizontal"), 1);
  assert.equal(item.rotation, -30);

  const gridIds = createGridArray(board, [item], 2, 3, 10, 10);
  assert.equal(gridIds.length, 5);
  assert.equal(board.shapes.length, 6);

  const polarIds = createPolarArray(board, [item], 4, 100);
  assert.equal(polarIds.length, 3);
  assert.equal(board.shapes.length, 9);
}
test("翻转、网格阵列与环形阵列", testShapeTransforms);

/** 对角线镜像后保留所有子路径，移动轴线时只更新生成的副本 */
function testLinkedSymmetry(): void {
  const board = createDocument();
  const axis = createShape("line", { x: 0, y: 0 });
  axis.width = 200;
  axis.height = 200;
  const original = createShape("path", { x: 20, y: 50 });
  original.width = 50;
  original.height = 30;
  original.path = "M 0 0 L 50 0 L 50 30 L 0 30 Z M 10 10 L 20 20 L 30 10 Z";
  original.pathClosed = true;
  board.shapes.push(axis, original);
  const ids = createSymmetryCopies(board, [original, axis]);
  const restored = parseDocument(JSON.stringify(board));
  const copy = restored.shapes[2];
  assert.equal(copy.id, ids[0]);
  assert.equal((copy.path.match(/M/g) || []).length, 2);
  assert.ok(Math.abs(copy.x - 50) < 0.001);
  assert.ok(Math.abs(copy.y - 20) < 0.001);
  restored.shapes[0].x = 10;
  assert.equal(updateRelations(restored).size, 0);
  assert.ok(Math.abs(copy.x - 60) < 0.001);
  assert.ok(Math.abs(copy.y - 10) < 0.001);
  assert.equal(restored.shapes[1].x, 20);
}
test("对称构造随轴线更新并保留复合路径", testLinkedSymmetry);

/** 验证多页画板新增、删除与切换 */
function testPages(): void {
  const board = createDocument();
  const rect = createShape("rect", { x: 10, y: 10 });
  rect.width = 50;
  rect.height = 50;
  board.shapes.push(rect);

  const page2 = addBoardPage(board, false);
  assert.ok(board.pages !== undefined);
  assert.equal(board.pages.length, 2);
  assert.equal(board.activePageId, page2.id);
  assert.equal(board.shapes.length, 0);

  const page1Id = board.pages[0].id;
  assert.equal(switchBoardPage(board, page1Id), true);
  assert.equal(board.shapes.length, 1);

  assert.equal(deleteBoardPage(board, page2.id), true);
  assert.equal(board.pages, undefined);
}
test("多页画板切换与删除", testPages);

/** 验证内置矢量图标插入、组件保存、实例插入与跨实例外观同步 */
function testSymbolsAndIcons(): void {
  const board = createDocument();
  const iconShapes = insertBuiltinIcon(board, "workflow", { x: 200, y: 200 }, "#1e293b");
  assert.ok(iconShapes.length >= 2);
  const symbol = saveSelectionAsSymbol(board, iconShapes, "流程图标");
  assert.ok(board.symbols !== undefined);
  assert.equal(board.symbols.length, 1);

  const second = insertSymbolInstance(board, symbol.id, { x: 400, y: 200 });
  assert.equal(second.length, iconShapes.length);
  for (const member of iconShapes) {
    member.stroke = "#dc2626";
  }
  const updatedCount = syncSymbolFromSelection(board, iconShapes);
  assert.equal(updatedCount, 1);
  assert.equal(second[0].stroke, "#dc2626");

  assert.equal(removeSymbol(board, symbol.id), true);
  assert.equal(board.symbols, undefined);
  assert.equal(second[0].symbolId, undefined);
}
test("内置图标转换与复用组件实例同步", testSymbolsAndIcons);

/** 每个内置图标的笔画都能转换为可保存的原生图形 */
function testBuiltinIconParts(): void {
  for (const category of BUILTIN_ICON_CATEGORIES) {
    for (const item of category.items) {
      const board = createDocument();
      const shapes = insertBuiltinIcon(board, item.key, { x: 100, y: 100 }, "#1e293b");
      assert.ok(item.node[2] !== undefined, item.key);
      assert.equal(shapes.length, item.node[2].length, item.key);
      const restored = parseDocument(JSON.stringify(board));
      assert.equal(restored.shapes.length, shapes.length, item.key);
    }
  }
}
test("组件库所有图形都能逐笔插入并保存", testBuiltinIconParts);

/** 验证沿路径排布联动随载体变形自动更新，以及路径文字绑定与动画注入 */
function testPathLayoutAndAnimations(): void {
  const board = createDocument();
  const line = createShape("line", { x: 0, y: 100 });
  line.width = 200;
  line.height = 100;
  const dotA = createShape("rect", { x: 0, y: 0 });
  dotA.width = 20;
  dotA.height = 20;
  const dotB = createShape("rect", { x: 0, y: 0 });
  dotB.width = 20;
  dotB.height = 20;
  board.shapes.push(dotA, dotB, line);

  const arranged = arrangeSelectionOnPath(board, [dotA, dotB, line]);
  assert.equal(arranged, 2);
  assert.equal(board.shapes[0].id, line.id);
  assert.equal(dotA.x + dotA.width / 2, 0);
  assert.equal(dotB.x + dotB.width / 2, 200);
  assert.ok(Math.abs(dotA.rotation - Math.atan2(100, 200) * (180 / Math.PI)) < 0.01);

  line.width = 400;
  line.height = 0;
  updateRelations(board);
  assert.equal(dotB.x + dotB.width / 2, 400);
  assert.equal(dotB.rotation, 0);

  const label = createShape("text", { x: 10, y: 10 });
  label.text = "沿线排布文字";
  board.shapes.push(label);
  const bound = bindTextToPath([label, line]);
  assert.equal(bound.textPathId, line.id);

  const dom = new JSDOM(
    '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>',
    {
      contentType: "image/svg+xml"
    }
  );
  const animated = injectSvgAnimations(dom.window.document, [dotA], true);
  assert.equal(animated, true);
  assert.ok(dom.window.document.querySelector("style") !== null);
  const animRect = dom.window.document.querySelector("rect");
  assert.ok(animRect !== null);
  assert.equal(animRect.getAttribute("pathLength"), "1000");
}
test("沿路径排布联动与动态 SVG 样式注入", testPathLayoutAndAnimations);
