import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import http from "node:http";
import type { IncomingMessage } from "node:http";
import path from "node:path";

// 默认本地服务端口，范围 1 到 65535，与 Vite 开发脚本保持一致
const DEFAULT_PORT = 5173;
// 本地服务绑定地址
const SERVER_HOST = "127.0.0.1";
// 开发服务运行时自检接口路径
const RUNTIME_PATH = "/__svg_board_runtime";
// 编辑器页面入口路径
const EDITOR_PATH = "/editor.html";
// 开发服务运行时标识响应文本
const RUNTIME_IDENTITY = "svg-board-development";
// 单次端口探测超时时间，单位毫秒（本地未启动会立刻拒绝连接，较大值可防止构建忙碌时误判）
const PROBE_TIMEOUT_MS = 4000;
// 等待本地服务就绪的最大时间，单位毫秒
const READY_TIMEOUT_MS = 60000;
// 轮询服务状态的间隔时间，单位毫秒
const POLL_INTERVAL_MS = 400;
// 本地 tsx 命令行入口路径
const TSX_CLI_PATH = path.resolve("node_modules/tsx/dist/cli.mjs");

interface LauncherOptions {
  port: number;
  openBrowser: boolean;
}

interface ChildExitState {
  exited: boolean;
  exitCode: number;
}

/**
 * 解析命令行启动参数，支持指定端口与跳过自动打开浏览器
 * @param argv 进程命令行参数数组
 * @returns 解析后的启动配置对象
 */
function parseOptions(argv: string[]): LauncherOptions {
  let port = DEFAULT_PORT;
  let openBrowser = true;
  let index = 0;

  while (index < argv.length) {
    const currentArg = argv[index];

    if (currentArg === "--no-open") {
      openBrowser = false;
      index = index + 1;
      continue;
    }

    if (currentArg === "--port") {
      const nextValue = argv[index + 1];
      if (nextValue === undefined) {
        throw new Error("缺少 --port 后的端口号");
      }

      const parsedPort = Number(nextValue);
      const isIntegerPort = Number.isInteger(parsedPort);
      if (!isIntegerPort || parsedPort < 1 || parsedPort > 65535) {
        throw new Error("端口号必须是 1 到 65535 之间的整数");
      }

      port = parsedPort;
      index = index + 2;
      continue;
    }

    index = index + 1;
  }

  return {
    port: port,
    openBrowser: openBrowser
  };
}

/**
 * 暂停指定毫秒数，用于轮询服务就绪状态
 * @param durationMs 等待时长，单位毫秒
 * @returns 在指定时间后完成的 Promise
 */
function sleep(durationMs: number): Promise<void> {
  // 在指定延迟结束后完成 Promise
  function startDelayTimer(resolve: () => void): void {
    setTimeout(resolve, durationMs);
  }

  return new Promise<void>(startDelayTimer);
}

/**
 * 拼接本地服务基础地址
 * @param port 本地服务端口号
 * @returns 形如 http://127.0.0.1:5173 的地址
 */
function buildBaseUrl(port: number): string {
  return "http://" + SERVER_HOST + ":" + String(port);
}

/**
 * 探测目标端口是否已经在运行 SVG-Board 开发服务
 * @param port 本地服务端口号
 * @returns 服务已就绪返回 true，否则返回 false
 */
function isServerReady(port: number): Promise<boolean> {
  const probeUrl = buildBaseUrl(port) + RUNTIME_PATH;

  // 发起单次 HTTP 探活请求并汇总响应状态
  function executeProbe(resolve: (ready: boolean) => void): void {
    let settled = false;

    // 确保每次探活最多只结算一次结果
    function finishProbe(ready: boolean): void {
      if (settled) {
        return;
      }
      settled = true;
      resolve(ready);
    }

    // 校验运行时接口状态码与身份文本
    function handleResponse(response: IncomingMessage): void {
      if (response.statusCode !== 200) {
        response.resume();
        finishProbe(false);
        return;
      }

      const chunks: string[] = [];

      // 收集接口返回的数据分片
      function appendChunk(chunk: Buffer | string): void {
        chunks.push(String(chunk));
      }

      // 拼接完整响应并核对开发服务标识
      function handleEnd(): void {
        const bodyText = chunks.join("").trim();
        finishProbe(bodyText === RUNTIME_IDENTITY);
      }

      response.setEncoding("utf8");
      response.on("data", appendChunk);
      response.on("end", handleEnd);
      response.on("error", handleProbeError);
    }

    // 将连接异常直接视为服务尚未就绪
    function handleProbeError(): void {
      finishProbe(false);
    }

    // 超时后主动销毁请求并结束本次探测
    function handleProbeTimeout(): void {
      request.destroy();
      finishProbe(false);
    }

    const request = http.get(probeUrl, handleResponse);
    request.setTimeout(PROBE_TIMEOUT_MS, handleProbeTimeout);
    request.on("error", handleProbeError);
  }

  return new Promise<boolean>(executeProbe);
}

/**
 * 调用系统默认浏览器打开指定网页地址
 * @param targetUrl 要打开的完整网页地址
 */
function openBrowser(targetUrl: string): void {
  // 无桌面环境缺少默认浏览器命令时忽略异常并保持主流程运行
  function ignoreBrowserSpawnError(): void {
    // 控制台已打印访问地址，用户可手动复制打开
  }

  let command = "xdg-open";
  let args: string[] = [targetUrl];

  if (process.platform === "win32") {
    command = "cmd";
    args = ["/c", "start", "", targetUrl];
  } else if (process.platform === "darwin") {
    command = "open";
    args = [targetUrl];
  }

  const browserProcess = spawn(command, args, {
    detached: true,
    stdio: "ignore"
  });

  browserProcess.on("error", ignoreBrowserSpawnError);
  browserProcess.unref();
}

/**
 * 轮询等待开发服务启动完成，若子进程提前退出则立即中止等待
 * @param port 本地服务端口号
 * @param exitState 子进程退出状态记录对象
 * @returns 服务就绪返回 true，超时或子进程提前退出返回 false
 */
async function waitForServer(port: number, exitState: ChildExitState): Promise<boolean> {
  const deadline = Date.now() + READY_TIMEOUT_MS;

  while (Date.now() < deadline) {
    if (exitState.exited) {
      return false;
    }

    const ready = await isServerReady(port);
    if (ready) {
      return true;
    }

    await sleep(POLL_INTERVAL_MS);
  }

  return false;
}

/**
 * 等待开发服务子进程退出，并同步结束当前快捷启动器
 * @param serverProcess 已启动的开发服务子进程
 * @param exitState 子进程退出状态记录对象
 * @returns 子进程退出时完成的 Promise
 */
function waitForServerExit(
  serverProcess: ChildProcess,
  exitState: ChildExitState
): Promise<number> {
  if (exitState.exited) {
    return Promise.resolve(exitState.exitCode);
  }

  // 监听子进程关闭事件并将退出码返回给主进程
  function observeExit(resolve: (code: number) => void): void {
    // 子进程被信号中断时按正常结束码 0 处理
    function handleClose(code: number | null): void {
      if (code === null) {
        resolve(0);
        return;
      }
      resolve(code);
    }

    serverProcess.on("close", handleClose);
  }

  return new Promise<number>(observeExit);
}

/**
 * 执行快捷启动主流程，支持复用已运行服务或拉起本地开发服务
 */
async function startLauncher(): Promise<void> {
  const options = parseOptions(process.argv.slice(2));
  const editorUrl = buildBaseUrl(options.port) + EDITOR_PATH;
  const alreadyRunning = await isServerReady(options.port);

  if (alreadyRunning) {
    process.stdout.write("检测到 SVG-Board 已在运行：" + editorUrl + "\n");
    if (options.openBrowser) {
      openBrowser(editorUrl);
    }
    return;
  }

  process.stdout.write("正在启动 SVG-Board 本地画板...\n");

  const exitState: ChildExitState = {
    exited: false,
    exitCode: 0
  };

  // 直接通过当前 Node 可执行文件调用 tsx，避免跨平台中间壳层残留
  const serverProcess = spawn(
    process.execPath,
    [TSX_CLI_PATH, "scripts/dev.ts", "--port", String(options.port)],
    {
      stdio: "inherit"
    }
  );

  // 记录开发服务退出状态，供轮询逻辑提前终止等待
  function recordChildExit(code: number | null): void {
    exitState.exited = true;
    if (code === null) {
      exitState.exitCode = 1;
      return;
    }
    exitState.exitCode = code;
  }

  // 把 Ctrl+C 中断信号转发给开发服务子进程
  function forwardSigint(): void {
    serverProcess.kill("SIGINT");
  }

  // 把终止信号转发给开发服务子进程
  function forwardSigterm(): void {
    serverProcess.kill("SIGTERM");
  }

  serverProcess.on("exit", recordChildExit);
  process.on("SIGINT", forwardSigint);
  process.on("SIGTERM", forwardSigterm);

  const ready = await waitForServer(options.port, exitState);
  if (!ready) {
    if (!exitState.exited) {
      serverProcess.kill("SIGTERM");
      throw new Error("等待 SVG-Board 启动超时，请检查端口占用或控制台日志");
    }
    process.exitCode = exitState.exitCode;
    return;
  }

  process.stdout.write("SVG-Board 已就绪：" + editorUrl + "\n");
  if (options.openBrowser) {
    openBrowser(editorUrl);
  }

  const finalCode = await waitForServerExit(serverProcess, exitState);
  process.exitCode = finalCode;
}

/**
 * 统一输出启动失败信息并设置失败退出码
 * @param error 捕获到的异常对象
 */
function handleFatalError(error: unknown): void {
  let message = String(error);
  if (error instanceof Error) {
    message = error.message;
  }
  process.stderr.write("快捷启动失败：" + message + "\n");
  process.exitCode = 1;
}

startLauncher().catch(handleFatalError);
