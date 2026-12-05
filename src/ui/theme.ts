// 浏览器界面主题单独保存，不写入画板文件
const THEME_STORAGE_KEY = "svg-board-theme-v1";
type ThemeMode = "dark" | "light";
// 没有保存过偏好时使用浅色界面
const DEFAULT_THEME: ThemeMode = "light";

/** 恢复用户选过的主题，浏览器禁用存储时仍能打开浅色界面 */
export function initializeTheme(): void {
  let theme: ThemeMode = DEFAULT_THEME;
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") {
      theme = saved;
    }
  } catch {
    theme = DEFAULT_THEME;
  }
  applyTheme(theme);
}

/** 切换明暗主题并把选择保存在当前浏览器 */
export function toggleTheme(): void {
  let next: ThemeMode = "light";
  if (document.documentElement.dataset.theme === "light") {
    next = "dark";
  }
  applyTheme(next);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, next);
  } catch {
    return;
  }
}

/** 设置根元素主题，并同步按钮名称和读屏状态 */
function applyTheme(theme: ThemeMode): void {
  document.documentElement.dataset.theme = theme;
  updateThemeButton(theme);
}

/** 按当前主题显示下一步可切换到的模式 */
function updateThemeButton(theme: ThemeMode): void {
  const button = document.getElementById("theme-button");
  if (!(button instanceof HTMLButtonElement)) {
    return;
  }
  let label = "切换浅色模式";
  if (theme === "light") {
    label = "切换深色模式";
  }
  button.title = label;
  button.setAttribute("aria-label", label);
  button.setAttribute("aria-pressed", String(theme === "light"));
}
