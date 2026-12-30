import { type ReactNode } from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { Button } from 'antd'
import { Activity, BookOpen, CalendarClock, Camera, HardDrive, KeyRound, LayoutDashboard, LogOut, Megaphone, MessagesSquare, ScrollText, ShieldCheck, Sparkles, Tags, Undo2, Users } from 'lucide-react'
import { api, can, clearToken, type UserInfo } from '@shared/api'
import { FRONT_UI_URL } from '@/utils/env'

export function AdminShell({ children, user }: { children: ReactNode; user: UserInfo }) {
  const navigate = useNavigate()
  return (
    <div className="app-shell admin-shell">
      <aside className="sidebar admin-sidebar">
        <div className="brand">
          <span className="brand-mark"><Sparkles size={20} /></span>
          <div>
            DocCite 后台
            <span>{user.username || user.email || user.phone || '加载中...'}</span>
          </div>
        </div>
        <nav className="nav">
          <div className="nav-label">治理控制台</div>
          {can(user, 'admin.overview') && <NavLink to="/" end><LayoutDashboard size={16} />总览</NavLink>}
          {can(user, 'admin.settings') && <NavLink to="/settings"><KeyRound size={16} />模型与密钥</NavLink>}
          {can(user, 'admin.vision') && <NavLink to="/vision"><Camera size={16} />视觉识别服务</NavLink>}
          {can(user, 'admin.storage') && <NavLink to="/storage"><HardDrive size={16} />图片存储</NavLink>}
          {can(user, 'admin.knowledge') && <NavLink to="/knowledge"><BookOpen size={16} />知识库管理</NavLink>}
          {can(user, 'admin.settings') && <NavLink to="/categories"><Tags size={16} />文档分类管理</NavLink>}
          {can(user, 'admin.users') && <NavLink to="/users"><Users size={16} />用户管理</NavLink>}
          {can(user, 'admin.roles') && <NavLink to="/roles"><ShieldCheck size={16} />角色与权限</NavLink>}
          {can(user, 'admin.audit') && <NavLink to="/audit"><MessagesSquare size={16} />会话与调用</NavLink>}
          {can(user, 'admin.ops') && <NavLink to="/ops"><Activity size={16} />智能助手 / 坏例 / 反馈</NavLink>}
          {can(user, 'admin.ops') && <NavLink to="/automations"><CalendarClock size={16} />周期任务与节假日</NavLink>}
          {can(user, 'admin.ops') && <NavLink to="/logs"><ScrollText size={16} />系统日志</NavLink>}
          {can(user, 'admin.announce') && <NavLink to="/announce"><Megaphone size={16} />公告</NavLink>}
          <div className="nav-label">快捷入口</div>
          <a href={FRONT_UI_URL}><Undo2 size={16} />返回前台</a>
        </nav>
        <div className="sidebar-foot">
          <span className="model-chip admin-chip">管理控制台</span>
          <Button onClick={async () => { try { await api.logout() } catch { /* 吊销失败也清除本地登录态 */ } clearToken(); navigate('/login') }}><LogOut size={16} />退出</Button>
        </div>
      </aside>
      <main className="main admin-main">{children}</main>
    </div>
  )
}

export function Denied({ code }: { code: string }) {
  return (
    <div className="panel stack">
      <h1 className="page-title"><ShieldCheck size={22} />无权访问</h1>
      <p className="muted">当前角色缺少权限：{code}</p>
    </div>
  )
}
