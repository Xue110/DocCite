/** 内置角色名称映射（与后端 ROLE_PRESETS 保持一致），自定义角色回退为角色码。 */
export const ROLE_LABEL: Record<string, string> = {
  user: '体验人员',
  front_full: '用户',
  editor: '知识编辑',
  admin: '管理员',
}

export function roleLabel(code?: string | null): string {
  if (!code) return '体验人员'
  return ROLE_LABEL[code] || code
}

/** 一个账号可配置多个角色：优先用 roles 列表，缺省回退到单角色字段。 */
export function userRoleCodes(user?: { role?: string | null; roles?: string[] | null } | null): string[] {
  if (!user) return []
  if (user.roles && user.roles.length) return user.roles
  return [user.role || 'user']
}

export function userRoleLabels(user?: { role?: string | null; roles?: string[] | null } | null): string[] {
  return userRoleCodes(user).map((code) => roleLabel(code))
}
