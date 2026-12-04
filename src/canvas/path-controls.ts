import { controlsUtils } from "fabric";
import type { Control, Path, TPointerEvent, Transform, TransformActionHandler } from "fabric";
import type { Point, Shape } from "../core/types";

/** 统一管理贝塞尔曲线与 SVG 路径的锚点和控制柄，支持端点吸附与闭合同步 */
export class PathControls {
  private shape: Shape;
  private snapPoint: (position: Point, excluded: string) => Point;
  private handlers = new Map<Control, TransformActionHandler>();

  /** 记录当前路径模型与吸附入口，保持路径编辑和画布吸附规则一致 */
  constructor(shape: Shape, snapPoint: (position: Point, excluded: string) => Point) {
    this.shape = shape;
    this.snapPoint = snapPoint;
  }

  /** 安装库的路径控制器，并为锚点和手柄补充吸附及对称控制逻辑 */
  install(object: Path): void {
    object.controls = controlsUtils.createPathControls(object);
    for (const key of Object.keys(object.controls)) {
      const control = object.controls[key];
      this.handlers.set(control, control.actionHandler);
      if (key.includes("_CP_")) {
        control.actionHandler = this.moveHandle.bind(this, object, key, control);
      } else {
        control.actionHandler = this.moveAnchor.bind(this, object, key, control);
      }
    }
  }

  /** 先按画布规则吸附锚点位置，闭合路径拖动起点时同步更新终点 */
  private moveAnchor(
    object: Path,
    key: string,
    control: Control,
    event: TPointerEvent,
    transform: Transform,
    left: number,
    top: number
  ): boolean {
    const handler = this.handlers.get(control);
    if (handler === undefined) {
      return false;
    }
    const position = this.snapPoint({ x: left, y: top }, this.shape.id);
    const changed = handler.call(control, event, transform, position.x, position.y);
    if (changed && key === "c_0_M" && this.shape.pathClosed) {
      this.syncClosingEndpoint(object);
    }
    return changed;
  }

  /** 拖动贝塞尔控制柄时，若节点标记为平滑且未按 Alt 键则同步反向手柄 */
  private moveHandle(
    object: Path,
    key: string,
    control: Control,
    event: TPointerEvent,
    transform: Transform,
    left: number,
    top: number
  ): boolean {
    const handler = this.handlers.get(control);
    if (handler === undefined) {
      return false;
    }
    const changed = handler.call(control, event, transform, left, top);
    if (!changed) {
      return false;
    }
    const altHeld = "altKey" in event && Boolean(event.altKey);
    if (altHeld || this.shape.pathNodes === undefined) {
      return changed;
    }
    const parts = key.split("_");
    const cmdIndex = Number(parts[1]);
    const handleSlot = parts[4];
    if (!Number.isInteger(cmdIndex) || (handleSlot !== "1" && handleSlot !== "2")) {
      return changed;
    }
    this.mirrorOppositeHandle(object, cmdIndex, handleSlot);
    return changed;
  }

  /** 保持闭合路径最后一段终点与起点重合，避免出现缺口 */
  private syncClosingEndpoint(object: Path): void {
    const first = object.path[0];
    if (first === undefined || first[0] !== "M") {
      return;
    }
    for (let index = object.path.length - 1; index >= 1; index = index - 1) {
      const command = object.path[index];
      if (command[0] === "Z") {
        continue;
      }
      if (command[0] === "L") {
        command[1] = first[1];
        command[2] = first[2];
      } else if (command[0] === "C") {
        command[5] = first[1];
        command[6] = first[2];
      }
      break;
    }
  }

  /** 围绕锚点中心对称调整相邻段控制柄的方向和长度 */
  private mirrorOppositeHandle(object: Path, cmdIndex: number, slot: string): void {
    const nodes = this.shape.pathNodes;
    if (nodes === undefined) {
      return;
    }
    const lastSegmentIndex = object.path.length - 1;
    const hasClose = lastSegmentIndex >= 0 && object.path[lastSegmentIndex][0] === "Z";
    let anchorNodeIndex = cmdIndex - 1;
    if (slot === "2") {
      anchorNodeIndex = cmdIndex;
      if (hasClose && cmdIndex === lastSegmentIndex) {
        anchorNodeIndex = 0;
      }
    }
    const node = nodes[anchorNodeIndex];
    if (node === undefined || !node.smooth) {
      return;
    }
    const command = object.path[cmdIndex];
    if (command === undefined || command[0] !== "C") {
      return;
    }
    if (slot === "1") {
      const anchorCmd = object.path[cmdIndex - 1];
      if (anchorCmd === undefined) {
        return;
      }
      let ax = 0;
      let ay = 0;
      if (anchorCmd[0] === "M" || anchorCmd[0] === "L") {
        ax = anchorCmd[1];
        ay = anchorCmd[2];
      } else if (anchorCmd[0] === "C") {
        ax = anchorCmd[5];
        ay = anchorCmd[6];
      } else {
        return;
      }
      const dx = command[1] - ax;
      const dy = command[2] - ay;
      if (anchorCmd[0] === "C") {
        anchorCmd[3] = ax - dx;
        anchorCmd[4] = ay - dy;
      } else if (cmdIndex - 1 === 0 && hasClose) {
        const closingCmd = object.path[lastSegmentIndex - 1];
        if (closingCmd !== undefined && closingCmd[0] === "C") {
          closingCmd[3] = ax - dx;
          closingCmd[4] = ay - dy;
        }
      }
    } else {
      const ax = command[5];
      const ay = command[6];
      const dx = command[3] - ax;
      const dy = command[4] - ay;
      let nextCmd = object.path[cmdIndex + 1];
      if ((nextCmd === undefined || nextCmd[0] === "Z") && hasClose) {
        nextCmd = object.path[1];
      }
      if (nextCmd !== undefined && nextCmd[0] === "C") {
        nextCmd[1] = ax - dx;
        nextCmd[2] = ay - dy;
      }
    }
  }
}
