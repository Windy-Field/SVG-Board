# 项目结构

[返回 README](../README.md)

SVG-Board 把界面控制、画布渲染、几何和数学计算以及存储校验分别放在各自独立的目录里，各个模块分工明确，彼此通过清晰的函数和数据接口协作。初次阅读源码时，你可以从 [main.ts](../src/app/main.ts) 开始，顺着「操作入口 → 模型更新 → 几何/数学计算 → 画布同步与存档」这条路线逐步展开。

---

## 目录总览

下面的目录树展示了仓库里的主要目录与根目录文件，后面几节会按目录顺序说明每个文件的具体职责。

```text
SVG-Board/
|-- config/                 # 开发、构建、测试和格式化配置
|-- docs/                   # 项目文档与界面截图
|   `-- images/             # README 使用的工作台截图
|-- examples/               # 可直接打开编辑的示例作品
|-- scripts/                # 开发服务、代码风格校验与打包脚本
|-- src/                    # 编辑器源码
|   |-- app/                # 应用入口与全局调度
|   |-- canvas/             # 画布显示、指针交互与手柄控制
|   |-- core/               # 作品数据模型、类型与通用命令
|   |-- geometry/           # 几何关系、路径布尔运算与吸附计算
|   |-- math/               # 数学坐标转换、表达式求值与曲线拟合
|   |-- objects/            # 图形模板、标签与矢量图标组件
|   |-- storage/            # 多存档管理、严格校验与导入导出
|   |-- styles/             # 全局设计参数、工作区排版与动效样式
|   `-- ui/                 # 工具栏、属性检查器与各类弹窗
|-- tests/                  # 单元测试与代码风格测试
|   `-- browser/            # 基于 Playwright 的浏览器端到端测试
|-- artifacts/              # 本地生成的构建产物、测试快照与发布压缩包
|-- node_modules/           # npm 安装的第三方依赖
|-- .gitignore              # Git 忽略规则
|-- AGENTS.md               # 仓库开发约定与编码规范
|-- editor.html             # 编辑器的开发与构建入口页面
|-- index.html              # 双击打开时自动检测环境并跳转的入口页
|-- LICENSE                 # MIT 开源许可证
|-- package.cmd             # Windows 本地一键打包脚本入口
|-- package.json            # 应用版本、依赖清单与 npm 脚本
|-- package-lock.json       # 依赖精确安装版本锁定文件
|-- README.md               # 项目说明、功能介绍、使用指南与工程文档
|-- start.cmd               # Windows 本地一键快捷启动入口
`-- tsconfig.json           # TypeScript 严格类型检查配置
```

其中 `artifacts/` 与 `node_modules/` 会在本地运行开发、构建或安装依赖时自动生成，版本库只追踪源码与配置；格式化和代码检查的扫描边界由 `config/` 和 `scripts/` 统一约定。

---

## 应用入口

应用启动、事件总控以及开发服务探活放在 `src/app/` 目录中，负责把界面操作、画布实例与浏览器存档串成一条完整链路。根目录下的 `index.html` 在打开时会判断走开发页还是离线页，而实际的编辑器页面则由 `editor.html` 加载 `main.ts` 运行。

| 文件                                      | 职责                                                                                     |
| :---------------------------------------- | :--------------------------------------------------------------------------------------- |
| [main.ts](../src/app/main.ts)             | 初始化界面、画布与存档，接收按钮和快捷键操作，串联属性编辑、几何联动、撤销重做与自动保存 |
| [live-entry.ts](../src/app/live-entry.ts) | 在离线页面周期性探测本地开发服务，检测到服务恢复上线后自动跳回开发页面                   |

---

## 作品模型

`src/core/` 定义了编辑器在内存中保存和流转作品的数据结构与基础命令。画布渲染、多页管理、历史快照以及文件导入导出都围绕这份作品模型展开，让所有模块读取和修改同一份单一数据源。

| 文件                                                       | 职责                                                             |
| :--------------------------------------------------------- | :--------------------------------------------------------------- |
| [types.ts](../src/core/types.ts)                           | 定义作品、图形、工具模式、几何关系、多页画板与复用组件等类型     |
| [model.ts](../src/core/model.ts)                           | 集中维护数值限制常量，提供对象创建、边界计算、缩放与撤销历史栈   |
| [pages.ts](../src/core/pages.ts)                           | 管理多页画板的新建、切换、删除与活动页同步                       |
| [commands.ts](../src/core/commands.ts)                     | 执行删除、复制粘贴、对齐分布、层级调整、编组解组与单次几何构造   |
| [construction-batch.ts](../src/core/construction-batch.ts) | 处理多选对象的批量几何构造配对，跳过无效或重复交点后一次提交     |
| [validation.ts](../src/core/validation.ts)                 | 校验未知 JSON 值是否为合法记录对象，供文件解析与存档恢复模块复用 |

项目本身的应用版本号从 `package.json` 统一读取并展示在界面左下角，而作品文件格式版本则单独保存在作品模型里，两者各管各的。

---

## 画布与交互

`src/canvas/` 把作品模型映射到 Fabric.js 场景中，处理鼠标与触控手势、框选、同位置点击切换、端点与控制柄拖拽，以及网格、坐标轴和锁定图标等只显示在屏幕上的视觉辅助层。

| 文件                                                       | 职责                                                                   |
| :--------------------------------------------------------- | :--------------------------------------------------------------------- |
| [canvas.ts](../src/canvas/canvas.ts)                       | 管理画布视口、绘制手势、选区切换、组合钻取以及模型与显示对象的双向同步 |
| [editor-canvas.ts](../src/canvas/editor-canvas.ts)         | 扩展 Fabric 的命中判断，保护已选对象并让文字命中优先于同位置线条       |
| [fabric-shapes.ts](../src/canvas/fabric-shapes.ts)         | 将模型图形转换成 Fabric 对象，渲染渐变、投影、多种箭头和沿路径文字     |
| [line-controls.ts](../src/canvas/line-controls.ts)         | 管理线段、箭头和连接线的端点与折点手柄，沿原方向限制构造线伸缩         |
| [path-controls.ts](../src/canvas/path-controls.ts)         | 统一处理贝塞尔曲线和 SVG 路径节点的锚点吸附、对称控制柄与闭合同步      |
| [overlap-selection.ts](../src/canvas/overlap-selection.ts) | 记录连续点击位置，用来轮换重叠对象以及在组合整体与内部成员之间切换     |
| [canvas-feedback.ts](../src/canvas/canvas-feedback.ts)     | 绘制选中提示、框选和构造预览，以及锁定标记                             |
| [selection-outline.ts](../src/canvas/selection-outline.ts) | 沿实际图形路径描边，并在几何点外绘制圆环                               |
| [axes.ts](../src/canvas/axes.ts)                           | 绘制固定原点的数学坐标轴，计算随缩放自适应调整的刻度和比例尺分度       |

---

## 几何计算

拿到用户在画布或面板里的操作后，纯几何关系联动与路径运算都在 `src/geometry/` 中完成。这部分代码不接触浏览器 DOM，既能直接响应界面事件，也能放进单元测试里独立验证。

| 文件                                                             | 职责                                                                     |
| :--------------------------------------------------------------- | :----------------------------------------------------------------------- |
| [geometry.ts](../src/geometry/geometry.ts)                       | 调度全量动态关系更新，计算中点、交点、平行线、垂线与角平分线             |
| [construction-tools.ts](../src/geometry/construction-tools.ts)   | 判断几何构造工具需要的来源数量和类型，同时支持先选来源和先选工具两种顺序 |
| [extended-lines.ts](../src/geometry/extended-lines.ts)           | 根据当前可视范围或导出范围裁剪直线和射线的显示端点                       |
| [outlines.ts](../src/geometry/outlines.ts)                       | 提取矩形、多边形、椭圆与路径的边框点集和直边，供吸附及批量构造使用       |
| [point-attachment.ts](../src/geometry/point-attachment.ts)       | 计算几何点附着在边框或曲线上的位置，来源变形后同步更新关联点坐标         |
| [point-construction.ts](../src/geometry/point-construction.ts)   | 根据来源点计算动态线段、射线、向量、圆、中点与垂直平分线                 |
| [point-motion.ts](../src/geometry/point-motion.ts)               | 按来源轮廓和播放时间计算动点在轮廓上的位置                               |
| [figure-controls.ts](../src/geometry/figure-controls.ts)         | 为手工绘制的线条、基础图形和多边形准备控制点位置                         |
| [figures-from-points.ts](../src/geometry/figures-from-points.ts) | 根据控制点更新矩形、椭圆和多边形，并校验坐标范围                         |
| [snapping.ts](../src/geometry/snapping.ts)                       | 按交点、端点与顶点、图形边框、坐标轴与网格的顺序寻找吸附位置             |
| [marquee.ts](../src/geometry/marquee.ts)                         | 判断右键或 Shift 框选矩形是否实际穿过线条、曲线和函数曲线的笔画          |
| [paths.ts](../src/geometry/paths.ts)                             | 维护路径节点结构，执行节点增删、平滑切换、闭合切换与基础图形转路径       |
| [path-smoothing.ts](../src/geometry/path-smoothing.ts)           | 对自由画笔笔画做抽稀去噪，并拟合为平滑的三次贝塞尔路径                   |
| [boolean-ops.ts](../src/geometry/boolean-ops.ts)                 | 基于 `@flatten-js/core` 对封闭图形做并集、减去、交集和异或运算           |
| [shape-transforms.ts](../src/geometry/shape-transforms.ts)       | 处理对称构造、选区翻转、网格阵列与环形阵列                               |
| [path-layout.ts](../src/geometry/path-layout.ts)                 | 计算图形沿路径等距排布与切线转角，生成弯曲路径文字使用的居中路径         |

---

## 数学绘图

函数计算与曲线拟合相关逻辑单独收拢在 `src/math/` 目录里，由 `coordinates.ts` 把数学坐标系和画布像素坐标系连接起来。

| 文件                                         | 职责                                                       |
| :------------------------------------------- | :--------------------------------------------------------- |
| [coordinates.ts](../src/math/coordinates.ts) | 互转数学坐标与画布像素坐标，解析多行批量输入并校验坐标范围 |
| [domain.ts](../src/math/domain.ts)           | 校验函数与拟合区间的左右端点，兼容有限端点与 `-inf`/`inf`  |
| [expressions.ts](../src/math/expressions.ts) | 编译并校验单变量 `mathjs` 表达式，计算给定横坐标处的函数值 |
| [plots.ts](../src/math/plots.ts)             | 采样生成函数曲线与 1–8 阶拟合曲线路径，并更新旁注解析式    |

---

## 图形与标签

默认图形模板、几何点自动命名、独立文本标签、内置示例作品与内置组件库集中在 `src/objects/` 中管理。

| 文件                                              | 职责                                                         |
| :------------------------------------------------ | :----------------------------------------------------------- |
| [shapes.ts](../src/objects/shapes.ts)             | 生成正多边形顶点和默认贝塞尔路径，并收紧不规则多边形外框     |
| [point-labels.ts](../src/objects/point-labels.ts) | 创建跟随点或线的名称标注，并迁移旧作品中的点内文字 |
| [shape-labels.ts](../src/objects/shape-labels.ts) | 把图形与线条上的内嵌文字转为可单独拖动编辑的独立文本对象     |
| [templates.ts](../src/objects/templates.ts)       | 构建流程图与三角形中线两份可编辑示例项目                     |
| [symbols.ts](../src/objects/symbols.ts)           | 定义内置图形的分类，负责插入图形和同步组件                   |

---

## 界面组件

所有界面 DOM 生成、交互状态、键盘导航与无障碍属性更新都集中在 `src/ui/` 目录里；这一层只负责展示与把用户输入交给业务逻辑，外观细节和几何计算分别交给 `src/styles/` 与计算模块完成。

| 文件                                                 | 职责                                                                |
| :--------------------------------------------------- | :------------------------------------------------------------------ |
| [ui.ts](../src/ui/ui.ts)                             | 挂载编辑器主框架、绘图工具栏与状态栏时钟                            |
| [component-picker.ts](../src/ui/component-picker.ts) | 管理左侧组件库的折叠分类、浮层和自定义组件列表                      |
| [page-picker.ts](../src/ui/page-picker.ts)           | 更新画布右下角的页码和分页菜单                                      |
| [tool-definitions.ts](../src/ui/tool-definitions.ts) | 集中定义分组工具的模式名称、图标及所属分组                          |
| [tool-groups.ts](../src/ui/tool-groups.ts)           | 处理工具按钮的长按展开、模式切换与弹出菜单收起                      |
| [inspector.ts](../src/ui/inspector.ts)               | 显示画板或选区属性与 SVG 源码，校验后更新作品                       |
| [object-manager.ts](../src/ui/object-manager.ts)     | 渲染「对象管理」列表，提供单体选中、图层调整、锁定与隐藏切换        |
| [text-toolbar.ts](../src/ui/text-toolbar.ts)         | 在文字选区上方显示浮动文字工具栏，管理字体、字号和对齐方式          |
| [fonts.ts](../src/ui/fonts.ts)                       | 维护可用的中英文字体列表，供属性栏和浮动文字栏共用                  |
| [archive-picker.ts](../src/ui/archive-picker.ts)     | 渲染顶栏存档下拉按钮与弹出存档列表菜单                              |
| [menu-keyboard.ts](../src/ui/menu-keyboard.ts)       | 为弹出菜单提供上下方向键、Home 与 End 键的焦点导航                  |
| [math-dialogs.ts](../src/ui/math-dialogs.ts)         | 管理坐标点、函数和拟合对话框，输入通过校验后一次加入画布            |
| [description.ts](../src/ui/description.ts)           | 更新作品的 Markdown 说明，用 `marked` 解析并经 `DOMPurify` 安全过滤 |
| [export-dialog.ts](../src/ui/export-dialog.ts)       | 展示导出预览图，控制导出按钮忙碌状态与窗内反馈信息                  |
| [feedback.ts](../src/ui/feedback.ts)                 | 控制底部操作轻提示的显示内容与自动隐藏计时                          |
| [replay.ts](../src/ui/replay.ts)                     | 在独立弹窗中逐帧回放最近 80 步撤销历史，支持自动播放与进度拖动      |
| [motion.ts](../src/ui/motion.ts)                     | 同步右侧检查器开合状态、无障碍属性与对话框退出动画完成后的清理      |
| [branding.ts](../src/ui/branding.ts)                 | 挂载顶栏钢笔品牌图标并生成页面标签页图标                            |
| [theme.ts](../src/ui/theme.ts)                       | 恢复和保存界面主题偏好，不改动画板背景                              |

---

## 文件与存档

日常编辑时的浏览器本地保存，以及下载/打开项目文件的流程都在 `src/storage/` 中实现。自动保存会把作品写进浏览器的 `localStorage`，导出项目时则把完整模型写入 `.svgboard.json` 或标准 SVG 元数据，确保后续随时能无损打开继续画。

| 文件                                                    | 职责                                                                       |
| :------------------------------------------------------ | :------------------------------------------------------------------------- |
| [document.ts](../src/storage/document.ts)               | 对项目文件和 SVG 元数据逐字段校验类型、数值范围及几何引用，过滤异常输入    |
| [archives.ts](../src/storage/archives.ts)               | 管理浏览器本地存档及其顺序                                                 |
| [archive-content.ts](../src/storage/archive-content.ts) | 比较存档内容时归一化随机编号，用来识别内容重复的存档                       |
| [content.ts](../src/storage/content.ts)                 | 同步多页活动内容并计算视觉边界，导出时按实际内容范围外加统一留白           |
| [files.ts](../src/storage/files.ts)                     | 打开本地项目或 SVG 文件，并发起项目 JSON、静态 SVG、动态 SVG 与 PNG 下载   |
| [project-file.ts](../src/storage/project-file.ts)       | 调用系统文件选择器，写入本地项目文件；不支持时改用下载                     |
| [svg-animation.ts](../src/storage/svg-animation.ts)     | 按图层顺序向导出 SVG 注入 CSS 描边绘制与虚线流动动画关键帧                 |
| [svg-snippets.ts](../src/storage/svg-snippets.ts)       | 生成精简 SVG 代码用于剪贴板复制，也支持解析 `<svg>` 代码直接在画布创建对象 |
| [svg-import.ts](../src/storage/svg-import.ts)           | 将常见 SVG 图元拆解为可编辑对象；遇到脚本或暂不支持的特效则保留为整图模式  |
| [svg-image.ts](../src/storage/svg-image.ts)             | 把整图模式的 SVG 源码编码成安全的图片地址供画布显示                        |

---

## 样式文件

样式代码放在 `src/styles/` 中，全局设计变量全部提在 `tokens.css` 开头，各专题控件的专属参数也分别放在各自文件顶部维护。

| 文件                                                       | 职责                                                       |
| :--------------------------------------------------------- | :--------------------------------------------------------- |
| [tokens.css](../src/styles/tokens.css)                     | 集中维护配色、字号阶梯、统一片段间距、圆角、阴影与动效参数 |
| [styles.css](../src/styles/styles.css)                     | 设置基础排版、置顶标题栏、底部状态栏、按钮体系与吸顶弹窗   |
| [workspace.css](../src/styles/workspace.css)               | 管理三栏工作区布局、自适应工具轨、置顶属性页签与响应式断点 |
| [component-picker.css](../src/styles/component-picker.css) | 设置组件库浮层、分类和图形预览网格                         |
| [motion.css](../src/styles/motion.css)                     | 定义控件过渡、菜单弹窗进退场和环境光晕，适配减弱动态效果   |
| [selects.css](../src/styles/selects.css)                   | 统一设置下拉选择框的外观与悬停反馈                         |
| [text-toolbar.css](../src/styles/text-toolbar.css)         | 控制画布浮动文字工具栏与字体选择菜单布局                   |
| [archive-picker.css](../src/styles/archive-picker.css)     | 控制顶栏存档选择器与弹出选项菜单的居中对齐与滚动高度       |
| [math-tools.css](../src/styles/math-tools.css)             | 控制画布右上角比例尺与数学对话框输入区样式                 |

---

## 配置与脚本

工程配置文件和构建校验脚本存放在 `config/` 与 `scripts/` 目录中，由 `package.json` 中的 npm 命令统一调用。

| 文件                                                   | 职责                                                     |
| :----------------------------------------------------- | :------------------------------------------------------- |
| [paths.ts](../config/paths.ts)                         | 集中维护构建输出目录、发布目录、测试输出目录与 Vite 配置 |
| [vite.config.ts](../config/vite.config.ts)             | 指定应用打包入口及 `vite-plugin-singlefile` 单文件输出   |
| [playwright.config.ts](../config/playwright.config.ts) | 配置端到端测试目录、产物输出目录与开发服务器启动命令     |
| [prettier.json](../config/prettier.json)               | 设置缩进、行宽和代码格式化规则                           |
| [prettierignore](../config/prettierignore)             | 排除构建产物、依赖目录与本地说明文件等免格式化目标       |
| [start.ts](../scripts/start.ts)                        | 自动拉起本地开发服务并在就绪后打开浏览器，支持端口复用   |
| [dev.ts](../scripts/dev.ts)                            | 启动本地开发服务器并监听源码变化同步更新离线 HTML        |
| [copy-notices.ts](../scripts/copy-notices.ts)          | 构建时把第三方许可原文和声明复制到构建输出目录           |
| [package.ts](../scripts/package.ts)                    | 把离线构建、内置示例和许可证打成带版本号的 ZIP 发布包    |
| [build-examples.ts](../scripts/build-examples.ts)      | 由内置模板重新生成并通过格式校验写出 `examples/` 示例    |
| [check-style.ts](../scripts/check-style.ts)            | 自动检查语法禁忌、函数中文注释以及禁止句号结尾的风格规则 |

---

## 测试与文档

项目通过 `tests/*.test.ts` 验证核心算法与数据校验，并在 `tests/browser/*.spec.ts` 中借助 Playwright 验证真实的浏览器点击拖拽、响应式尺寸与离线运行闭环。

| 文件                                                                       | 职责                                                             |
| :------------------------------------------------------------------------- | :--------------------------------------------------------------- |
| [model.test.ts](../tests/model.test.ts)                                    | 验证数据模型、编辑命令、关系联动、校验与存档内容对比逻辑         |
| [math.test.ts](../tests/math.test.ts)                                      | 验证坐标换算、表达式求值、曲线拟合与数学几何构造                 |
| [snapping.test.ts](../tests/snapping.test.ts)                              | 验证多级优先吸附顺序与图形边界点提取                             |
| [vector-features.test.ts](../tests/vector-features.test.ts)                | 验证路径节点编辑、布尔运算、翻转与阵列、多页、组件与路径动画注入 |
| [style.test.ts](../tests/style.test.ts)                                    | 验证代码风格检查器能准确检出禁用写法与注释问题                   |
| [editor.spec.ts](../tests/browser/editor.spec.ts)                          | 验证基础绘图、保存导出闭环、响应布局及动态关联更新               |
| [interaction.spec.ts](../tests/browser/interaction.spec.ts)                | 验证选择、精细命中、组合切换、拖动缩放旋转与平滑画布交互         |
| [workspace.spec.ts](../tests/browser/workspace.spec.ts)                    | 验证工具栏对齐、标题与侧栏稳定性、存档流程、几何构造及回放弹窗   |
| [math.spec.ts](../tests/browser/math.spec.ts)                              | 验证坐标点批量录入、函数曲线、无穷区间、拟合与比例尺显示         |
| [import-replay.spec.ts](../tests/browser/import-replay.spec.ts)            | 验证普通与复杂 SVG 导入导出，以及回放过程不改动原作品            |
| [vector-features.spec.ts](../tests/browser/vector-features.spec.ts)        | 验证钢笔绘图、布尔造型、SVG 源码同步、动态导出、组件与路径文字   |
| [offline.spec.ts](../tests/browser/offline.spec.ts)                        | 验证双击根入口的连接探测、离线回退绘图与服务恢复切换             |
| [helpers.ts](../tests/browser/helpers.ts)                                  | 封装浏览器测试共用的存档切换与产物输出路径函数                   |
| [CHANGELOG.md](CHANGELOG.md)                                               | 按版本号记录各阶段的功能新增与问题修复                           |
| [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)                           | 汇总第三方开源依赖的版本、地址和原始许可原文                     |
| [PROJECT_STRUCTURE.md](PROJECT_STRUCTURE.md)                               | 本文档，介绍仓库目录结构、模块职责与开发入口                     |
| [workspace-flowchart.png](images/workspace-flowchart.png)                  | README 中展示微程序流程图的画板截图                              |
| [microprogram-control.svg](../examples/microprogram-control.svg)           | 可导入画板并逐项编辑的微程序控制器流程图                         |
| [course-flow.svgboard.json](../examples/course-flow.svgboard.json)         | 内置流程图示例项目                                               |
| [triangle-median.svgboard.json](../examples/triangle-median.svgboard.json) | 内置三角形中线动态几何示例项目                                   |

---

## 一次编辑是如何完成的

1. 当你打开编辑器时，[main.ts](../src/app/main.ts) 会先搭好界面、读取本地存档，再启动 `BoardCanvas` 把当前作品画到画布上。
2. 当你在画布里拖动图形或在右侧面板修改数值时，对应模块会把变化直接写入内存中的作品模型。
3. 模型刚一改动，几何和数学模块就会按来源关系立刻重算所有关联点、构造线或拟合曲线，画布也随即刷新画面。
4. 一次手势结束后，编辑器会把当前作品快照压入撤销历史，稍微防抖后算出内容边界并校验整份作品，再存入浏览器的 `localStorage`。
5. 当你点击导出时，存储模块会直接根据当前作品模型拼出静态或动态 SVG；如果选的是 PNG，程序则会先把这份 SVG 画到离屏画布上再导出图片。

---

## 修改功能时从哪里开始

| 常见修改需求         | 建议优先查看的文件                                                                    |
| :------------------- | :------------------------------------------------------------------------------------ |
| 增减工具或调整分组   | `ui/tool-definitions.ts`、`ui/ui.ts`、`objects/symbols.ts`、`canvas/canvas.ts`        |
| 调整点击、拖动或组合 | `canvas/canvas.ts`、`canvas/overlap-selection.ts` 及对应的控制点文件                  |
| 扩展几何构造或吸附   | `geometry/geometry.ts`、`geometry/snapping.ts`                                        |
| 修改函数求值或拟合   | `math/expressions.ts`、`math/plots.ts`、`ui/math-dialogs.ts`                          |
| 新增图形类型或属性   | `core/types.ts`、`core/model.ts`、`ui/inspector.ts`、`storage/document.ts` 及渲染模块 |
| 调整本地存档或导出   | `storage/archives.ts`、`storage/content.ts`、`storage/files.ts`                       |
| 修改外观配色或布局   | `styles/tokens.css` 与 `styles/` 下对应的模块样式                                     |

上表中所有未带目录前缀的路径都位于 `src/` 下；跨模块共用的数值上限统一保存在 `core/model.ts` 和 `styles/tokens.css` 里，这样界面输入限制、文件校验和保存结果就能自然对齐。
