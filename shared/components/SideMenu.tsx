import { useEffect, useState } from 'react'
import { NavLink, useLocation } from 'react-router-dom'
import { ChevronDown, type LucideIcon } from 'lucide-react'

export type SideMenuItem = {
  key: string
  label: string
  icon?: LucideIcon
  /** 叶子节点的跳转地址 */
  to?: string
  /** 二级 / 多级子菜单 */
  children?: SideMenuItem[]
}

function findChain(items: SideMenuItem[], pathname: string): string[] {
  for (const item of items) {
    if (item.children?.length) {
      const chain = findChain(item.children, pathname)
      if (chain.length) return [item.key, ...chain]
    } else if (item.to && pathname === item.to) {
      return [item.key]
    }
  }
  return []
}

type NodeProps = {
  item: SideMenuItem
  depth: number
  openKeys: Set<string>
  onToggle: (key: string) => void
}

function MenuNode({ item, depth, openKeys, onToggle }: NodeProps) {
  const Icon = item.icon
  if (item.children?.length) {
    const open = openKeys.has(item.key)
    return (
      <div className={`nav-group ${open ? 'open' : ''}`}>
        <button
          type="button"
          className="nav-link nav-group-head"
          aria-expanded={open}
          onClick={() => onToggle(item.key)}
        >
          <span className="nav-item-main">
            {Icon ? <Icon size={16} /> : <span className="nav-dot" />}
            <span className="nav-item-label">{item.label}</span>
          </span>
          <ChevronDown size={14} className="nav-group-caret" />
        </button>
        {open && (
          <div className="nav-sub">
            {item.children.map((child) => (
              <MenuNode key={child.key} item={child} depth={depth + 1} openKeys={openKeys} onToggle={onToggle} />
            ))}
          </div>
        )}
      </div>
    )
  }
  return (
    <NavLink end to={item.to || '#'} className={({ isActive }) => `nav-item ${depth > 0 ? 'nav-item-sub' : ''} ${isActive ? 'active' : ''}`}>
      {Icon ? <Icon size={depth > 0 ? 15 : 16} /> : <span className="nav-dot" />}
      <span className="nav-item-label">{item.label}</span>
    </NavLink>
  )
}

/** 侧边栏多级菜单：支持分组折叠与二级 / 三级嵌套；分组默认收起，仅自动展开当前页面所在分组。 */
export function SideMenu({ items }: { items: SideMenuItem[] }) {
  const { pathname } = useLocation()
  const [openKeys, setOpenKeys] = useState<Set<string>>(() => new Set(findChain(items, pathname)))

  useEffect(() => {
    // 只展开当前页面所属的分组，不再把全部分组一起展开；已手动折叠的分组保持折叠
    const chain = findChain(items, pathname)
    if (!chain.length) return
    setOpenKeys((prev) => {
      if (chain.every((key) => prev.has(key))) return prev
      const next = new Set(prev)
      for (const key of chain) next.add(key)
      return next
    })
  }, [items, pathname])

  function toggle(key: string) {
    setOpenKeys((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  return (
    <nav className="nav">
      {items.map((item) => (
        <MenuNode key={item.key} item={item} depth={0} openKeys={openKeys} onToggle={toggle} />
      ))}
    </nav>
  )
}
