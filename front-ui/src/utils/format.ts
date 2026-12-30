export function formatAnswerTime(latencyMs: number) {
  const seconds = Math.max(0, latencyMs) / 1000
  if (seconds < 60) return `回答用时 ${seconds.toFixed(1)}s`
  return `回答用时 ${(seconds / 60).toFixed(1)}m`
}

export function formatSeconds(latencyMs: number) {
  return `${(Math.round(Math.max(0, latencyMs) / 100) / 10).toFixed(1)}s`
}
