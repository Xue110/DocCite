export const KIND_LABEL: Record<string, string> = { chat: '对话', rag: '知识问答', extract: '结构化', eval: '评测', agent: '智能助手' }

export const SCOPE_LABEL: Record<string, string> = { shared: '共享', personal: '个人' }

export { ROLE_LABEL } from '@shared/roles'

export const SOURCE_LABEL: Record<string, string> = { cloud: '云端供应商', local: '本地模型', custom: '自定义' }

export const STATUS_LABEL: Record<string, string> = { active: '正常', disabled: '停用' }

export const AGENT_RUN_STATUS_LABEL: Record<string, string> = {
  running: '执行中',
  completed: '已完成',
  failed: '失败',
  awaiting_approval: '等待确认',
  rejected: '已拒绝',
  stopped: '已停止',
}

export const BAD_CASE_KIND_LABEL: Record<string, string> = {
  chunk: '切分问题',
  retrieve: '召回问题',
  generate: '生成问题',
}

export const FEEDBACK_RATING_LABEL: Record<string, string> = { up: '有帮助', down: '没帮助' }

export const ACTION_STATUS_LABEL: Record<string, string> = {
  requested: '已发起', executed: '执行成功', error: '执行失败', pending: '等待确认',
  approved: '确认通过', rejected: '已拒绝', completed: '已完成', failed: '失败',
  stopped: '已中止', info: '记录',
}

export const ACTION_CATEGORY_LABEL: Record<string, string> = { tool: '工具操作', approval: '审批', run: '任务' }

export const ACTION_RISK_LABEL: Record<string, string> = { read: '只读', write: '写入', destructive: '删除', unknown: '未知' }

export const ACTION_DAYS: { value: number; label: string }[] = [
  { value: 0, label: '全部时间' }, { value: 1, label: '近 1 天' },
  { value: 7, label: '近 7 天' }, { value: 30, label: '近 30 天' },
]

export const VISION_KIND_LABEL: Record<string, string> = {
  upload: '图片上传',
  detect: '图像识别',
  vision_chat: '图文问答',
  test: '连通性测试',
}

export const VISION_ENGINE_LABEL: Record<string, string> = {
  baidu: '百度视觉',
  llm: '视觉大模型',
  oss: '对象存储',
  unconfigured: '未配置',
  vision: '视觉模型直读',
  context: '识别上下文',
  all: '全部',
}
