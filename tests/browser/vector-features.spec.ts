import { chromium, expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";
import { createDocument, createShape } from "../../src/core/model";
import { parseDocument } from "../../src/storage/document";
import type { BoardDocument, Point } from "../../src/core/types";
import { testArtifact } from "./helpers";

// 浏览器通道由运行环境指定
const CHANNEL = process.env.PLAYWRIGHT_CHANNEL;

/** 启动独立浏览器并在结束时关闭，同时捕获页面运行异常 */
async function runBrowser(check: (page: Page) => Promise<void>): Promise<void> {
  const browser = await chromium.launch({ channel: CHANNEL });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors: string[] = [];
    /** 收集页面未捕获异常 */
    function capture(error: Error): void {
      errors.push(error.message);
    }
    page.on("pageerror", capture);
    await check(page);
    expect(errors).toEqual([]);
  } finally {
    await browser.close();
  }
}

/** 载入指定初始作品并关闭自动吸附，保证点击坐标精确可控 */
async function openBoard(page: Page, board: BoardDocument): Promise<void> {
  /** 在页面首次加载前写入初始作品 */
  function seed(text: string): void {
    if (sessionStorage.getItem("test-seeded") === null) {
      localStorage.setItem("svg-board-document-v1", text);
      sessionStorage.setItem("test-seeded", "true");
    }
  }
  await page.addInitScript(seed, JSON.stringify(board));
  await page.goto("http://127.0.0.1:5173/");
  await expect(page.locator(".upper-canvas")).toBeVisible();
  await page.getByRole("button", { name: "自动吸附", exact: true }).click();
  await page.getByRole("button", { name: "适应画布", exact: true }).click();
}

/** 将作品坐标换算为当前窗口中的屏幕像素坐标 */
async function screen(page: Page, point: Point): Promise<Point> {
  const host = await page.locator("#canvas-host").boundingBox();
  if (host === null) {
    throw new Error("画布未显示");
  }
  const canvas = page.locator("#canvas-host");
  const zoom = Number(await canvas.getAttribute("data-zoom"));
  const left = Number(await canvas.getAttribute("data-view-x"));
  const top = Number(await canvas.getAttribute("data-view-y"));
  return {
    x: host.x + left + point.x * zoom,
    y: host.y + top + point.y * zoom
  };
}

/** 等待自动保存完成并解析当前浏览器存储中的作品 */
async function saved(page: Page): Promise<BoardDocument> {
  await expect(page.locator("#save-status")).toHaveText("已保存到此浏览器");
  /** 从本地存储读取当前作品文本 */
  function read(): string {
    return localStorage.getItem("svg-board-document-v1") || "";
  }
  return parseDocument(await page.evaluate(read));
}

/** 通过长按线条工具菜单切换到钢笔路径模式 */
async function selectPenTool(page: Page): Promise<void> {
  const button = page.locator('[data-tool-group="lines"]');
  const bounds = await button.boundingBox();
  if (bounds === null) {
    throw new Error("线条工具按钮未显示");
  }
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
  await page.mouse.down();
  const option = page.locator("#tool-menu").getByRole("button", { name: "钢笔路径", exact: true });
  await expect(option).toBeVisible();
  const target = await option.boundingBox();
  if (target === null) {
    throw new Error("钢笔工具菜单项未显示");
  }
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2);
  await page.mouse.up();
  await expect(button).toHaveAttribute("aria-label", "钢笔路径");
}

/** 验证钢笔工具点击拖动闭合绘制以及多选图形布尔减去运算 */
async function checkPenAndBoolean(page: Page): Promise<void> {
  await openBoard(page, createDocument());
  await selectPenTool(page);
  const p1 = await screen(page, { x: 200, y: 200 });
  const p2 = await screen(page, { x: 360, y: 200 });
  const p3 = await screen(page, { x: 280, y: 340 });
  await page.mouse.click(p1.x, p1.y);
  await page.mouse.move(p2.x, p2.y);
  await page.mouse.down();
  await page.mouse.move(p2.x + 30, p2.y + 40, { steps: 5 });
  await page.mouse.up();
  await page.mouse.click(p3.x, p3.y);
  await page.mouse.click(p1.x, p1.y);

  let board = await saved(page);
  expect(board.shapes.length).toBe(1);
  expect(board.shapes[0].kind).toBe("path");
  expect(board.shapes[0].pathClosed).toBe(true);
  expect(board.shapes[0].path).toContain("C");

  // 新建两个重叠矩形执行布尔减去生成带空腔的路径
  const board2 = createDocument();
  const r1 = createShape("rect", { x: 100, y: 100 });
  r1.width = 160;
  r1.height = 160;
  const r2 = createShape("rect", { x: 140, y: 140 });
  r2.width = 80;
  r2.height = 80;
  board2.shapes.push(r1, r2);
  /** 将临时测试作品写入本地存储 */
  function writeDoc(text: string): void {
    localStorage.clear();
    localStorage.setItem("svg-board-document-v1", text);
  }
  await page.evaluate(writeDoc, JSON.stringify(board2));
  await page.reload();
  await expect(page.locator(".upper-canvas")).toBeVisible();
  await expect(page.locator("#object-count")).toHaveText("2 个对象");
  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "布尔减去", exact: true }).click();
  board = await saved(page);
  expect(board.shapes.length).toBe(1);
  expect(board.shapes[0].kind).toBe("path");
  expect(board.shapes[0].pathClosed).toBe(true);
}

/** 验证带分组、半透明、渐变和文字的外部 SVG 可无损拆解编辑并导出动态 SVG */
async function checkRichSvgImportAndAnimation(page: Page): Promise<void> {
  await openBoard(page, createDocument());
  const richSvg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 160">' +
    '<defs><linearGradient id="g1" x1="0" y1="0" x2="100" y2="0"><stop offset="0" stop-color="#2563eb"/><stop offset="1" stop-color="#10b981"/></linearGradient></defs>' +
    '<g><rect x="20" y="20" width="100" height="60" fill="url(#g1)" stroke="rgba(15,23,42,0.5)" stroke-width="2"/><text x="40" y="55" font-size="16" fill="#ffffff">标题</text></g>' +
    '<polyline points="140,20 200,80 140,140" fill="none" stroke="#ef4444" stroke-width="3"/>' +
    "</svg>";
  await page
    .locator("#file-input")
    .setInputFiles({ name: "rich.svg", mimeType: "image/svg+xml", buffer: Buffer.from(richSvg) });
  const board = await saved(page);
  expect(board.shapes.length).toBe(3);
  expect(board.shapes[0].kind).toBe("rect");
  expect(board.shapes[0].gradient).toBeDefined();
  if (board.shapes[0].gradient !== undefined) {
    expect(board.shapes[0].gradient.kind).toBe("linear");
  }
  expect(board.shapes[0].group).not.toBe("");
  expect(board.shapes[1].kind).toBe("text");
  expect(board.shapes[2].kind).toBe("path");

  // 源码面板写入一段新矩形源码并点击应用源码
  const editor = page.locator("#svg-source-editor");
  await editor.fill(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 120"><circle cx="60" cy="60" r="30" fill="#f59e0b"/></svg>'
  );
  await page.getByRole("button", { name: "应用源码", exact: true }).click();
  const replaced = await saved(page);
  expect(replaced.shapes.length).toBe(1);
  expect(replaced.shapes[0].kind).toBe("ellipse");

  // 验证导出动态 SVG 包含关键帧样式
  await page.getByRole("button", { name: "导出", exact: true }).click();
  const animDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "导出动态 SVG", exact: true }).click();
  const animFile = await animDownload;
  const animPath = testArtifact("animated-export.svg");
  await animFile.saveAs(animPath);
  const fs = await import("node:fs");
  const svgContent = fs.readFileSync(animPath, "utf8");
  expect(svgContent).toContain("@keyframes svg-board-draw");
}

/** 验证多页画板与路径文字 */
async function checkProductivityAndPathText(page: Page): Promise<void> {
  await openBoard(page, createDocument());
  const pages = page.locator("#page-picker-button");
  await expect(pages).toHaveText("第 1 / 1 页");
  await expect(page.locator("#inspector [data-action='page-add']")).toHaveCount(0);
  await pages.click();
  await page.getByRole("button", { name: "新建页面", exact: true }).click();
  await expect(pages).toHaveText("第 2 / 2 页");
  const board = await saved(page);
  expect(board.pages).toBeDefined();
  if (board.pages !== undefined) {
    expect(board.pages.length).toBe(2);
  }
  expect(board.shapes.length).toBe(0);

  await pages.click();
  await page.getByRole("button", { name: "复制当前页", exact: true }).click();
  await expect(pages).toHaveText("第 3 / 3 页");
  await pages.click();
  await page.getByRole("button", { name: "第 1 页", exact: true }).click();
  await expect(pages).toHaveText("第 1 / 3 页");
  await pages.click();
  await page.getByRole("button", { name: "删除「第 3 页」", exact: true }).click();
  await expect(pages).toHaveText("第 1 / 2 页");
  await pages.click();
  await page.getByRole("button", { name: "第 2 页", exact: true }).click();
  await expect(pages).toHaveText("第 2 / 2 页");
  await saved(page);
  await page.reload();
  await expect(pages).toHaveText("第 2 / 2 页");
  await expect(page.locator("#snap-button")).toHaveAttribute("aria-pressed", "false");
  await page.setViewportSize({ width: 390, height: 660 });
  await pages.focus();
  await page.keyboard.press("Space");
  const menu = page.locator("#page-picker");
  await expect(menu).toBeVisible();
  await expect(menu.locator('[aria-current="page"]')).toHaveText("第 2 页");
  const bounds = await menu.boundingBox();
  if (bounds === null) {
    throw new Error("分页菜单未显示");
  }
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  await page.getByRole("button", { name: "第 1 页", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 900 });

  await expect(page.getByRole("heading", { name: "参考线与对称" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "显示网格" })).toBeVisible();
  await expect(page.getByRole("button", { name: "显示坐标轴" })).toBeVisible();

  const pathBoard = createDocument();
  const line = createShape("line", { x: 100, y: 200 });
  line.width = 300;
  line.height = 0;
  const label = createShape("text", { x: 120, y: 120 });
  label.text = "路径绑定";
  label.stroke = "#a00020";
  pathBoard.shapes.push(line, label);
  /** 将路径文字测试作品写入本地存储 */
  function writePathBoard(text: string): void {
    localStorage.clear();
    localStorage.setItem("svg-board-document-v1", text);
  }
  await page.evaluate(writePathBoard, JSON.stringify(pathBoard));
  await page.reload();
  await expect(page.locator(".upper-canvas")).toBeVisible();
  await expect(page.locator("#object-count")).toHaveText("2 个对象");
  await page.keyboard.press("Control+a");
  await page.getByRole("button", { name: "文字贴合路径", exact: true }).click();
  const bound = await saved(page);
  expect(bound.shapes[1].textPathId).toBe(line.id);
  const position = await page.locator(".lower-canvas").evaluate(findPathTextPixel);
  if (position === null) {
    throw new Error("画布未显示路径文字");
  }
  await page.mouse.dblclick(position.x, position.y);
  const input = page.locator("#text-value");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("路径绑定");
  await input.fill("沿路径的文字");
  await page.getByRole("button", { name: "保存文字", exact: true }).click();
  const edited = await saved(page);
  expect(edited.shapes[1].text).toBe("沿路径的文字");
  expect(edited.shapes[1].textPathId).toBe(line.id);
}

/** 从画布中找出路径文字的实际笔画位置，避开同位置的载体线 */
function findPathTextPixel(element: Element): Point | null {
  if (!(element instanceof HTMLCanvasElement)) {
    return null;
  }
  const context = element.getContext("2d");
  if (context === null) {
    return null;
  }
  const bounds = element.getBoundingClientRect();
  const pixels = context.getImageData(0, 0, element.width, element.height).data;
  for (let index = 0; index < pixels.length; index = index + 4) {
    const red = pixels[index];
    const green = pixels[index + 1];
    const blue = pixels[index + 2];
    if (red < 150 || green > 20 || blue > 55) {
      continue;
    }
    const pixel = index / 4;
    const column = pixel % element.width;
    const row = Math.floor(pixel / element.width);
    return {
      x: bounds.x + (column * bounds.width) / element.width,
      y: bounds.y + (row * bounds.height) / element.height
    };
  }
  return null;
}

/** 内置图形与自定义组件从左侧分类库插入，保存和删除仍写入作品 */
async function checkComponentPicker(page: Page): Promise<void> {
  await openBoard(page, createDocument());
  const trigger = page.getByRole("navigation", { name: "绘图工具" }).getByRole("button", {
    name: "组件库"
  });
  const picker = page.locator("#component-picker");
  await expect(picker).toBeHidden();
  await expect(page.locator("#properties-panel [data-insert-icon]")).toHaveCount(0);
  await trigger.click();
  await expect(trigger).toHaveAttribute("aria-expanded", "true");
  await expect(picker.locator("details")).toHaveCount(5);
  await expect(picker.locator("[data-insert-icon]")).toHaveCount(25);
  await expect(
    picker.locator(
      '[data-insert-icon="user"], [data-insert-icon="database"], [data-insert-icon="cloud"], [data-insert-icon="server"]'
    )
  ).toHaveCount(0);

  const workflow = picker.getByRole("button", { name: "流程", exact: true });
  await expect(workflow).toBeVisible();
  await picker.getByText("文档与协作", { exact: true }).click();
  await expect(picker.getByRole("button", { name: "文档", exact: true })).toBeVisible();
  await expect(workflow).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(picker).toBeHidden();
  await page.keyboard.press("Enter");
  await picker.getByText("流程与路线", { exact: true }).click();
  await workflow.click();
  await expect(picker).toBeHidden();
  const inserted = await saved(page);
  expect(inserted.shapes.length).toBeGreaterThanOrEqual(2);

  await trigger.click();
  await picker.getByText("我的组件", { exact: true }).click();
  await picker.getByRole("button", { name: "将选区存为组件", exact: true }).click();
  await page.getByRole("textbox", { name: "组件名称" }).fill("我的流程节点");
  await page.getByRole("button", { name: "保存组件", exact: true }).click();
  await trigger.click();
  await picker.getByRole("button", { name: "我的流程节点", exact: true }).click();
  const withCopy = await saved(page);
  expect(withCopy.shapes.length).toBe(inserted.shapes.length * 2);
  await trigger.click();
  await picker.getByRole("button", { name: "删除组件：我的流程节点" }).click();
  await expect(picker.getByText("暂无自定义组件")).toBeVisible();
  const withoutTemplate = await saved(page);
  expect(withoutTemplate.symbols).toBeUndefined();
  expect(withoutTemplate.shapes.length).toBe(withCopy.shapes.length);

  const chooserPromise = page.waitForEvent("filechooser");
  await picker.getByRole("button", { name: "导入 SVG 组件" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({
    name: "信号.svg",
    mimeType: "image/svg+xml",
    buffer: Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="70" height="50" fill="#447766"/></svg>'
    )
  });
  await expect(picker.getByRole("button", { name: "信号", exact: true })).toBeVisible();
  expect((await saved(page)).shapes.length).toBe(withCopy.shapes.length);
  await picker.getByRole("button", { name: "信号", exact: true }).click();
  const withImportedShape = await saved(page);
  expect(withImportedShape.shapes.length).toBe(withCopy.shapes.length + 1);
  expect(withImportedShape.shapes[withCopy.shapes.length].kind).toBe("rect");

  await trigger.click();
  await picker.getByText("设备与工具", { exact: true }).click();
  await page.screenshot({
    path: testArtifact("component-picker-desktop.png"),
    animations: "disabled"
  });
  await page.setViewportSize({ width: 390, height: 660 });
  const bounds = await picker.boundingBox();
  if (bounds === null) {
    throw new Error("组件库未显示");
  }
  expect(bounds.x + bounds.width).toBeLessThanOrEqual(390);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(660);
  await trigger.click();
  await expect(picker).toBeHidden();
  await page.getByRole("button", { name: "只读模式" }).click();
  await expect(trigger).toBeDisabled();
}

/** 运行钢笔与布尔运算浏览器测试 */
async function testPenAndBoolean(): Promise<void> {
  await runBrowser(checkPenAndBoolean);
}

/** 运行增强 SVG 导入、源码编辑与动画导出浏览器测试 */
async function testRichSvgAndAnimation(): Promise<void> {
  await runBrowser(checkRichSvgImportAndAnimation);
}

/** 运行多页画板与路径文字浏览器测试 */
async function testProductivityAndPathText(): Promise<void> {
  await runBrowser(checkProductivityAndPathText);
}

/** 运行左侧组件库的浏览器测试 */
async function testComponentPicker(): Promise<void> {
  await runBrowser(checkComponentPicker);
}

test("钢笔工具与布尔减法造型", testPenAndBoolean);
test("增强 SVG 无损拆解源码联动与动态导出", testRichSvgAndAnimation);
test("多页画板与路径文字", testProductivityAndPathText);
test("左侧组件库按类折叠并管理自定义组件", testComponentPicker);

/** 按不同于图层的顺序多选，最后点的线或点决定对称方式 */
async function checkSymmetry(page: Page): Promise<void> {
  const board = createDocument();
  const axis = createShape("line", { x: 500, y: 100 });
  axis.width = 0;
  axis.height = 500;
  const center = createShape("point", { x: 660, y: 390 });
  const first = createShape("rect", { x: 200, y: 200 });
  first.width = 100;
  first.height = 60;
  const second = createShape("ellipse", { x: 310, y: 340 });
  second.width = 80;
  second.height = 60;
  board.shapes.push(axis, center, first, second);
  await openBoard(page, board);
  const firstCenter = await screen(page, { x: 250, y: 230 });
  const secondCenter = await screen(page, { x: 350, y: 370 });
  const axisCenter = await screen(page, { x: 500, y: 300 });
  const tool = page.getByRole("button", { name: "对称轴", exact: true });

  // 先选图形，点一次工具后再点轴线，最后一次点击会立即生成
  await page.mouse.click(firstCenter.x, firstCenter.y);
  await page.keyboard.down("Control");
  await page.mouse.click(secondCenter.x, secondCenter.y);
  await page.keyboard.up("Control");
  await tool.click();
  await expect(tool).toHaveAttribute("aria-pressed", "true");
  await page.mouse.click(axisCenter.x, axisCenter.y);
  await expect(page.locator("#message")).toHaveText("已生成 2 个对称对象");
  const mirrored = await saved(page);
  expect(mirrored.shapes).toHaveLength(6);
  expect(mirrored.shapes[4].relation.sources).toEqual([first.id, axis.id]);
  expect(mirrored.shapes[4].x).toBeCloseTo(700);
  expect(mirrored.shapes[5].x).toBeCloseTo(610);
  expect(mirrored.shapes[4].locked).toBe(true);

  // 点选原图和中心点后，一次点击工具即可生成点对称副本
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await expect(page.locator("#message")).toBeHidden();
  await expect(page.locator("#object-count")).toHaveText("4 个对象");
  const pointCenter = await screen(page, center);
  await page.mouse.click(firstCenter.x, firstCenter.y);
  await page.keyboard.down("Control");
  await page.mouse.click(pointCenter.x, pointCenter.y);
  await page.keyboard.up("Control");
  await tool.click();
  await expect(page.locator("#message")).toHaveText("已生成 1 个对称对象");
  const rotated = await saved(page);
  expect(rotated.shapes[4].relation.sources).toEqual([first.id, center.id]);
  expect(rotated.shapes[4].x).toBeCloseTo(1020);
  expect(rotated.shapes[4].y).toBeCloseTo(520);
}

/** 验证点选对称工具和选中参考对象均可单击完成 */
async function testSymmetry(): Promise<void> {
  await runBrowser(checkSymmetry);
}
test("点选一次对称工具并选择最后一个参考对象即可完成", testSymmetry);

/** 验证 Ctrl 多选结束后，仍可点选参考轴并完成对称 */
async function checkSymmetryAfterCtrlSelection(page: Page): Promise<void> {
  const board = createDocument();
  const first = createShape("rect", { x: 200, y: 200 });
  first.width = 80;
  first.height = 60;
  const second = createShape("ellipse", { x: 300, y: 320 });
  second.width = 70;
  second.height = 50;
  const axis = createShape("line", { x: 500, y: 100 });
  axis.width = 0;
  axis.height = 500;
  board.shapes.push(first, second, axis);
  await openBoard(page, board);
  const firstCenter = await screen(page, { x: 240, y: 230 });
  const secondCenter = await screen(page, { x: 335, y: 345 });
  const axisCenter = await screen(page, { x: 500, y: 280 });

  await page.mouse.click(firstCenter.x, firstCenter.y);
  await page.keyboard.down("Control");
  await page.mouse.click(secondCenter.x, secondCenter.y);
  await page.keyboard.up("Control");
  await expect(page.locator("#selection-count")).toHaveText("已选择 2");

  const symmetry = page.getByRole("button", { name: "对称轴", exact: true });
  await symmetry.click();
  await expect(symmetry).toHaveAttribute("aria-pressed", "true");
  await page.mouse.click(axisCenter.x, axisCenter.y);
  await expect(page.locator("#message")).toHaveText("已生成 2 个对称对象");
  const result = await saved(page);
  expect(result.shapes).toHaveLength(5);
  expect(result.shapes[3].relation.sources).toEqual([first.id, axis.id]);
  expect(result.shapes[4].relation.sources).toEqual([second.id, axis.id]);
}

/** 验证 Ctrl 多选后仍能继续点击对称轴 */
async function testSymmetryAfterCtrlSelection(): Promise<void> {
  await runBrowser(checkSymmetryAfterCtrlSelection);
}
test("Ctrl 多选后点击对称轴仍可构造", testSymmetryAfterCtrlSelection);
