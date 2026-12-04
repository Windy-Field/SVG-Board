import type { BoardDocument } from "../core/types";
import { downloadBlob, projectFile } from "./files";

/** 文件选择器中显示的类型说明与可选扩展名 */
interface PickerFileType {
  description: string;
  accept: Record<string, string[]>;
}

// 可打开项目和 SVG，保存只允许使用项目文件类型
const PROJECT_TYPE: PickerFileType = {
  description: "SVG Board 项目",
  accept: { "application/json": [".json"] }
};
const SVG_TYPE: PickerFileType = { description: "SVG 图形", accept: { "image/svg+xml": [".svg"] } };

/** 描述支持本地文件选择的浏览器，缺少接口时使用文件输入或下载 */
interface FilePickerWindow extends Window {
  showOpenFilePicker?: (options: { types: PickerFileType[] }) => Promise<FileSystemFileHandle[]>;
  showSaveFilePicker?: (options: {
    suggestedName: string;
    types: PickerFileType[];
  }) => Promise<FileSystemFileHandle>;
}

/** 打开原生文件选择器，返回选中的文件句柄；无接口时返回 undefined */
export async function chooseProjectFile(): Promise<FileSystemFileHandle | undefined> {
  const browser: FilePickerWindow = window;
  if (typeof browser.showOpenFilePicker !== "function") {
    return undefined;
  }
  const handles = await browser.showOpenFilePicker({ types: [PROJECT_TYPE, SVG_TYPE] });
  return handles[0];
}

/** 判断用户是否取消了系统文件选择器 */
export function cancelledFilePicker(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/** 保存已有项目文件，首次保存则选位置，不支持选择器时下载项目文件 */
export async function writeProjectFile(
  document: BoardDocument,
  existing: FileSystemFileHandle | undefined
): Promise<FileSystemFileHandle | undefined> {
  const browser: FilePickerWindow = window;
  const file = projectFile(document);
  let handle = existing;
  if (handle === undefined && typeof browser.showSaveFilePicker === "function") {
    try {
      handle = await browser.showSaveFilePicker({
        suggestedName: file.name,
        types: [PROJECT_TYPE]
      });
    } catch (error) {
      // 某些内嵌浏览器禁止原生选择器，但仍允许下载项目文件
      if (!(error instanceof DOMException) || error.name !== "SecurityError") {
        throw error;
      }
    }
  }
  if (handle === undefined) {
    downloadBlob(file.contents, file.name);
    return undefined;
  }
  const stream = await handle.createWritable();
  try {
    await stream.write(file.contents);
    await stream.close();
  } catch (error) {
    if (!stream.locked) {
      await stream.abort().catch(ignoreAbortFailure);
    }
    throw error;
  }
  return handle;
}

/** 写入失败后尽力关闭临时写入流，保留最初的错误 */
function ignoreAbortFailure(): void {}
