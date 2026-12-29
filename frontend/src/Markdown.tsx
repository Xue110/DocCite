import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

function normalizeMarkdown(content: string) {
  return content
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/([^\n])\n{2,}(?=\s*(?:\d+\.|[-*+])\s)/g, '$1\n')
    .replace(/(^\s*(?:\d+\.|[-*+])\s.*)\n{2,}(?=\s*(?:\d+\.|[-*+])\s)/gm, '$1\n')
    .trim()
}

export function Markdown({ content }: { content: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={[remarkGfm]}>{normalizeMarkdown(content)}</ReactMarkdown>
    </div>
  )
}
