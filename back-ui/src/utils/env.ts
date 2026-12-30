/** 前台用户端地址（独立的 front-ui 应用）：优先环境变量，其次按开发/生产默认端口。 */
export const FRONT_UI_URL =
  (import.meta.env.VITE_FRONT_UI_URL as string | undefined) ||
  (import.meta.env.DEV ? 'http://localhost:5173' : 'http://localhost:8080')
