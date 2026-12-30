import { useEffect, useState, type ReactNode } from 'react'
import { Navigate, Route, Routes, useNavigate } from 'react-router-dom'
import { api, clearToken, getToken, type UserInfo } from '@shared/api'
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

function Private({ children }: { children: ReactNode }) {
  const navigate = useNavigate()
  const [user, setUser] = useState<UserInfo | null>(null)
  useEffect(() => {
    api.me().then(setUser).catch(() => {
      clearToken()
      navigate('/login')
    })
  }, [navigate])
  if (!getToken()) return <Navigate to="/login" replace />
  return <Shell user={user}>{children}</Shell>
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
      <Route path="/home" element={<Private><HomePage /></Private>} />
      <Route path="/chat" element={<Private><ChatPage /></Private>} />
      <Route path="/vision" element={<Private><VisionPage /></Private>} />
      <Route path="/vision/history" element={<Private><VisionHistoryPage /></Private>} />
      <Route path="/knowledge" element={<Private><KnowledgePage /></Private>} />
      <Route path="/docs" element={<Private><DocsPage /></Private>} />
      <Route path="/agent" element={<Private><AgentPage /></Private>} />
      <Route path="/evals" element={<Private><EvalPage /></Private>} />
      <Route path="*" element={<Navigate to={getToken() ? '/home' : '/login'} replace />} />
    </Routes>
  )
}
