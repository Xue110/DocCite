import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { Button } from 'antd'

type Props = { children: ReactNode }
type State = { error: Error | null }

/** 捕获子树渲染异常，避免整页白屏；提供一键重载。 */
export default class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[DocCite ErrorBoundary]', error, info.componentStack)
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children
    return (
      <div className="error-boundary">
        <div className="error-boundary-card">
          <AlertTriangle size={28} />
          <h2>页面出现异常</h2>
          <p className="muted">{error.message || '发生了未预期的渲染错误'}</p>
          <Button type="primary" onClick={() => window.location.reload()}>
            <RotateCcw size={15} />重新加载
          </Button>
        </div>
      </div>
    )
  }
}
