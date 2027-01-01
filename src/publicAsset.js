/**
 * Public-dir 资源路径助手 —— 让运行时拼出来的资源 URL 扛得住非根路径部署。
 *
 * 背景：本站被挂在 antist.ai/gods-eye 下（见 gateway/），而 public/ 里的文件在产物
 * 根目录。Vite 会自动改写 HTML 和 CSS 里的 /xxx.svg，但改不了 JavaScript 运行时
 * 拼出来的字符串 —— 那些会打到域名根，落到主站上变成 500。
 *
 * 幂等：已经带 base 前缀的路径原样返回，所以可以反复调用。
 */
export function publicAsset(path) {
  if (!path) return path;
  const base = `${import.meta.env?.BASE_URL ?? '/'}`;
  if (base === '/' || path.startsWith(base)) return path;
  return path.startsWith('/') ? base.replace(/\/$/, '') + path : base + path;
}
