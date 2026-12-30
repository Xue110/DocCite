/** 后台管理端地址（独立的 back-ui 应用）：优先环境变量，其次按开发/生产默认端口。 */
export const BACK_UI_URL =
  (import.meta.env.VITE_BACK_UI_URL as string | undefined) ||
  (import.meta.env.DEV ? 'http://localhost:5174' : 'http://localhost:8081')
