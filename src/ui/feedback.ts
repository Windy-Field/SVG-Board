import { getElement } from "./ui";
import type { ConstructionResult } from "../core/construction-batch";

// 每条提示显示两秒，新提示从头计时
const MESSAGE_DURATION = 2000;
let messageTimer = 0;

/** 显示最新操作结果，状态颜色只作为文字的补充 */
export function notify(message: string, state: "info" | "success" | "error" = "info"): void {
  const element = getElement("message");
  const trimmed = message.trim();
  element.textContent = trimmed.replace(/[，。；：、！？,.!?:;]+$/g, "");
  element.dataset.state = state;
  element.classList.remove("message-hidden");
  window.clearTimeout(messageTimer);
  messageTimer = window.setTimeout(hideMessage, MESSAGE_DURATION);
}

/** 收起提示，保留文字直到淡出完成，下一条提示会替换它 */
export function hideMessage(): void {
  window.clearTimeout(messageTimer);
  messageTimer = 0;
  const element = getElement("message");
  element.classList.add("message-hidden");
}

/** 显示构造结果，只有没有生成对象时才说明原因 */
export function notifyConstruction(result: ConstructionResult): void {
  let message = "未创建对象";
  if (result.created.length === 1) {
    message = "已创建「" + result.created[0].name + "」";
  } else if (result.created.length > 1) {
    message = "已创建 " + result.created.length + " 个构造对象";
  }
  if (result.created.length === 0 && result.duplicates > 0) {
    message = "交点已存在";
  } else if (result.created.length === 0 && result.invalid > 0) {
    message = "无有效构造结果";
  }
  notify(message);
}
