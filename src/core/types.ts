export type ShapeKind =
  | "rect"
  | "ellipse"
  | "diamond"
  | "line"
  | "arrow"
  | "pencil"
  | "text"
  | "point"
  | "connector"
  | "polygon"
  | "curve"
  | "function"
  | "path"
  | "svg-image";
export type Tool =
  | Exclude<ShapeKind, "path" | "svg-image">
  | "select"
  | "hand"
  | "vertical-text"
  | "name-label"
  | "square"
  | "custom-polygon"
  | "circle"
  | "ray"
  | "straight"
  | "pen"
  | "coordinate-point"
  | "fit"
  | PointConstructionTool
  | ConstructionTool;
export type PointConstructionTool =
  | "linked-segment"
  | "linked-ray"
  | "vector"
  | "linked-circle"
  | "circle-through-three"
  | "point-midpoint"
  | "perpendicular-bisector";
export type ConstructionTool =
  | "segment"
  | "midpoint"
  | "intersection"
  | "parallel"
  | "perpendicular"
  | "bisector"
  | PointConstructionTool;
export type RelationKind =
  | "none"
  | "connector"
  | "segment"
  | "midpoint"
  | "intersection"
  | "parallel"
  | "perpendicular"
  | "bisector"
  | "circle-from-points"
  | "box-from-points"
  | "square-from-points"
  | "polygon-from-points"
  | "regular-polygon-from-points"
  | "midpoint-from-points"
  | "perpendicular-bisector"
  | "fit"
  | "point-on-outline"
  | "label"
  | "path-follow"
  | "reflect"
  | "symbol-instance";

/** 渐变填充配置，支持线性和径向两种方向 */
export interface GradientFill {
  kind: "linear" | "radial";
  startColor: string;
  endColor: string;
  angle: number;
}

/** 描边端点样式 */
export type LineCapStyle = "round" | "butt" | "square";

/** 描边拐角连接样式 */
export type LineJoinStyle = "round" | "miter" | "bevel";

/** 线条起止点允许的端头样式 */
export type ArrowHeadKind =
  "none" | "classic" | "triangle" | "hollow-triangle" | "diamond" | "circle";

/** 图形投影样式配置 */
export interface ShadowStyle {
  color: string;
  blur: number;
  offsetX: number;
  offsetY: number;
}

/** 导出或预览时使用的 SVG 动效类型 */
export type SvgAnimationKind = "none" | "draw" | "flow";

/** 钢笔与矢量路径上的单个锚点及其左右贝塞尔控制柄，坐标相对于图形局部外框 */
export interface PathNode {
  x: number;
  y: number;
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  smooth: boolean;
}

/** 复用的自定义矢量组件定义 */
export interface BoardSymbol {
  id: string;
  name: string;
  width: number;
  height: number;
  shapes: Shape[];
}

/** 多页画板中的单个页面内容 */
export interface BoardPage {
  id: string;
  name: string;
  width: number;
  height: number;
  background: string;
  shapes: Shape[];
}

/** 保存函数解析式、绘制范围和拟合阶数，系数按常数项到最高次项排列 */
export interface FunctionDefinition {
  expression: string;
  minimum: number | "-inf";
  maximum: number | "inf";
  degree: number;
  coefficients: number[];
}

/** 保存画布坐标，不包含浏览器窗口或缩放后的屏幕坐标 */
export interface Point {
  x: number;
  y: number;
}

/** 记录构造方式和来源对象，来源编号的顺序由具体构造决定 */
export interface Relation {
  kind: RelationKind;
  sources: string[];
  // 与 sources 一一对应，null 表示直接使用对象，不指定某条边
  sourceEdges?: (number | null)[];
  // 函数使用数学横坐标，直线使用端点间的比例，封闭边框和路径使用轮廓进度
  outlinePosition?: number;
  offsetX?: number;
  offsetY?: number;
  startOffset?: number;
  endOffset?: number;
  followTangent?: boolean;
}

/** 保存一个可编辑对象，线段使用起点位置与带正负号的宽高表示方向 */
export interface Shape {
  id: string;
  kind: ShapeKind;
  lineType: "segment" | "ray" | "straight";
  coordinatePoint: boolean;
  formula?: FunctionDefinition;
  svgImage?: SvgImage;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  cornerRadius: number;
  pointRadius: number;
  rotation: number;
  stroke: string;
  fill: string;
  strokeWidth: number;
  opacity: number;
  dash: boolean;
  text: string;
  fontSize: number;
  fontFamily: string;
  textAlign: string;
  textDirection: "horizontal" | "vertical";
  bold: boolean;
  italic: boolean;
  underline: boolean;
  points: Point[];
  sides: number;
  bend: number;
  locked: boolean;
  hidden: boolean;
  auxiliary: boolean;
  group: string;
  layer: number;
  path: string;
  relation: Relation;
  gradient?: GradientFill;
  lineCap?: LineCapStyle;
  lineJoin?: LineJoinStyle;
  shadow?: ShadowStyle;
  startHead?: ArrowHeadKind;
  endHead?: ArrowHeadKind;
  svgAnimation?: SvgAnimationKind;
  animationDuration?: number;
  pathNodes?: PathNode[];
  pathClosed?: boolean;
  textPathId?: string;
  symbolId?: string;
}

/** 保留不能拆解的 SVG 源文件与原始显示尺寸 */
export interface SvgImage {
  source: string;
  width: number;
  height: number;
}

/** 随作品保存的编辑设置，未设置的视角由画板自动适应 */
export interface BoardSettings {
  snap: boolean;
  showGrid: boolean;
  showAxes: boolean;
  readOnly: boolean;
  stroke: string;
  fill: string;
  polygonSides: number;
  viewport?: Viewport;
  inspectorOpen?: boolean;
}

/** 项目文件保存作品和编辑设置，不保存选区或撤销记录 */
export interface BoardDocument {
  format: "svg-board";
  version: 1;
  name: string;
  width: number;
  height: number;
  shapes: Shape[];
  description: string;
  background: string;
  settings?: BoardSettings;
  contentBounds?: Bounds;
  symbols?: BoardSymbol[];
  pages?: BoardPage[];
  activePageId?: string;
}

/** 记录画布视口，平移和缩放不改变作品中的对象坐标 */
export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

/** 用统一矩形表示选择范围、框选范围和导出范围 */
export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
