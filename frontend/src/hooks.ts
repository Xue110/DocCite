import { useCallback, useEffect, useRef, useState } from 'react'

/** 管理异步请求的 AbortController，组件卸载时自动取消，避免旧请求 setState。 */
export function useAbortController() {
  const ref = useRef<AbortController | null>(null)
  useEffect(() => () => ref.current?.abort(), [])
  return ref
}

/** 通用异步加载：自动处理 loading / error / 卸载取消。 */
export function useAsyncData<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    setLoading(true)
    loader()
      .then((result) => { if (alive.current) setData(result) })
      .catch((err) => { if (alive.current) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (alive.current) setLoading(false) })
    return () => { alive.current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  const reload = useCallback(() => {
    setLoading(true)
    loader()
      .then((result) => { if (alive.current) { setData(result); setError('') } })
      .catch((err) => { if (alive.current) setError(err instanceof Error ? err.message : String(err)) })
      .finally(() => { if (alive.current) setLoading(false) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, loading, error, reload }
}

/** 轻量防抖，用于搜索框等高频输入。 */
export function useDebouncedValue<T>(value: T, delay = 250): T {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delay)
    return () => window.clearTimeout(timer)
  }, [value, delay])
  return debounced
}
