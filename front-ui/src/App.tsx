import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { Button } from 'antd'
import { api, can, clearToken, getToken, type UserInfo } from '@shared/api'
import { Shell } from '@/components/layout/AppShell'
import { AuthPage } from '@/pages/auth/LoginPage'
import { HomePage } from '@/pages/home/HomePage'
import { ChatPage } from '@/pages/chat/ChatPage'
import VisionPage from '@/pages/vision/VisionPage'
import VisionHistoryPage from '@/pages/vision/VisionHistoryPage'
import { KnowledgePage } from '@/pages/knowledge/KnowledgePage'
import { DocsPage } from '@/pages/docs/DocsPage'
import { AgentPage } from '@/pages/agent/AgentPage'
import { EvalPage } from '@/pages/evals/EvalPage'

function NoAccess({ perm }: { perm: string }) {
  const navigate = useNavigate()
  return (
    <div className="panel" style={{ maxWidth: 480, margin: '48px auto', padding: '32px 28px', textAlign: 'center' }}>
      <h2 style={{ marginBottom: 8 }}>无访问权限</h2>
      <p className="muted" style={{ marginBottom: 18 }}>
        当前账号没有访问该页面的权限（需要权限：{perm}）。如需使用该功能，请联系管理员在「角色与权限」中开通。
      </p>
      <Button type="primary" onClick={() => navigate('/home')}>返回首页</Button>
    </div>
  )
}

function Private({ children, perm }: { children: ReactNode; perm?: string }) {
  const navigate = useNavigate()
  const [user, setUser] = useState<UserInfo | null>(null)
  useEffect(() => {
    api.me().then(setUser).catch(() => {
      clearToken()
      navigate('/login')
    })
  }, [navigate])
  if (!getToken()) return <Navigate to="/login" replace />
  return (
    <Shell user={user}>
      {user === null ? null : !perm || can(user, perm) ? children : <NoAccess perm={perm} />}
    </Shell>
  )
}

export default function App() {
  const navigate = useNavigate()
  useEffect(() => {
    const onUnauthorized = () => {
      clearToken()
      navigate('/login', { replace: true })
    }
    window.addEventListener('doccite:unauthorized', onUnauthorized)
    return () => window.removeEventListener('doccite:unauthorized', onUnauthorized)
  }, [navigate])
  return (
    <Routes>
      <Route path="/login" element={<AuthPage />} />
      <Route path="/home" element={<Private perm="portal.home"><HomePage /></Private>} />
      <Route path="/chat" element={<Private perm="chat.use"><ChatPage /></Private>} />
      <Route path="/vision" element={<Private perm="vision.use"><VisionPage /></Private>} />
      <Route path="/vision/history" element={<Private perm="vision.use"><VisionHistoryPage /></Private>} />
      <Route path="/knowledge" element={<Private perm="knowledge.ask"><KnowledgePage /></Private>} />
      <Route path="/docs" element={<Private perm="docs.manage"><DocsPage /></Private>} />
      <Route path="/agent" element={<Private perm="agent.use"><AgentPage /></Private>} />
      <Route path="/evals" element={<Private perm="evals.view"><EvalPage /></Private>} />
      <Route path="*" element={<Navigate to={getToken() ? '/home' : '/login'} replace />} />
    </Routes>
  )
}
