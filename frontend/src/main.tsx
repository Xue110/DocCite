import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import './index.css'
import App from './App.tsx'
import ErrorBoundary from './ErrorBoundary.tsx'

// 全站 antd 主题：对齐 index.css 里的设计令牌（品牌色、圆角、控件高度、字号）
const THEME = {
  token: {
    colorPrimary: '#5b5bd6',
    colorBgContainer: '#ffffff',
    colorBgElevated: '#ffffff',
    colorText: '#1a1a2e',
    colorTextPlaceholder: '#9ba0b4',
    colorBorder: '#dad9d2',
    borderRadius: 11,
    controlHeight: 40,
    fontSize: 13.5,
    fontFamily: 'inherit',
  },
  components: {
    Select: {
      optionSelectedBg: '#f1f0ff',
      optionActiveBg: '#f6f5ff',
      optionSelectedFontWeight: 600,
    },
    Modal: {
      borderRadiusLG: 16,
    },
    Checkbox: {
      controlInteractiveSize: 16,
    },
  },
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <ConfigProvider locale={zhCN} theme={THEME}>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </ConfigProvider>
    </BrowserRouter>
  </StrictMode>,
)
