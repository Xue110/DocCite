import { Select } from 'antd'
import type { CSSProperties, ReactNode } from 'react'

export type SearchSelectOption = { value: string | number; label: ReactNode; text?: string }

type SearchSelectProps = {
  value: string | number
  options: SearchSelectOption[]
  onChange: (value: string) => void
  placeholder?: string
  allowClear?: boolean
  disabled?: boolean
  className?: string
  style?: CSSProperties
  ariaLabel?: string
  title?: string
}

/** 统一的下拉框：antd Select + 关键词搜索，用来替代原生 select（主题见 main.tsx 的 ConfigProvider）。 */
export function SearchSelect({
  value,
  options,
  onChange,
  placeholder,
  allowClear,
  disabled,
  className,
  style,
  ariaLabel,
  title,
}: SearchSelectProps) {
  const items = options.map((item) => ({
    value: item.value,
    label: item.label,
    text: item.text ?? (typeof item.label === 'string' || typeof item.label === 'number' ? String(item.label) : String(item.value)),
  }))
  return (
    <Select<string | number>
      className={`app-select${className ? ` ${className}` : ''}`}
      style={style}
      value={value === '' ? undefined : value}
      options={items}
      placeholder={placeholder ?? '请选择'}
      allowClear={allowClear}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      popupMatchSelectWidth={false}
      onChange={(next) => onChange(next === undefined || next === null ? '' : String(next))}
      showSearch={{
        optionFilterProp: 'text',
        filterOption: (input, option) =>
          String((option as { text?: string } | undefined)?.text ?? '')
            .toLowerCase()
            .includes(input.trim().toLowerCase()),
      }}
    />
  )
}
