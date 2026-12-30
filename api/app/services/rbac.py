from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Permission, Role, RolePermission, SystemSetting, User, UserRole

PERMISSIONS = [
    ("portal.home", "首页", "前台"),
    ("chat.use", "流式对话", "前台"),
    ("vision.use", "视觉助手", "前台"),
    ("knowledge.ask", "知识问答", "前台"),
    ("docs.manage", "个人文档", "前台"),
    ("agent.use", "智能助手", "前台"),
    ("evals.view", "评测与费用", "前台"),
    ("admin.overview", "后台总览", "后台"),
    ("admin.settings", "模型与密钥", "后台"),
    ("admin.vision", "视觉识别服务", "后台"),
    ("admin.storage", "图片存储", "后台"),
    ("admin.knowledge", "知识库管理", "后台"),
    ("admin.users", "用户管理", "后台"),
    ("admin.roles", "角色与权限", "后台"),
    ("admin.audit", "会话与调用", "后台"),
    ("admin.ops", "运营记录", "后台"),
    ("admin.announce", "公告管理", "后台"),
]

# 内置角色预设版本：升级时把内置角色收敛回预设（移除预设外的多余权限，且只做一次，之后后台自定义不会被覆盖）
RBAC_PRESET_VERSION = "2"

ROLE_PRESETS = {
    "user": {
        "name": "体验人员",
        "description": "前台基础能力：首页、智能问答、知识问答与个人文档",
        "permissions": ["portal.home", "chat.use", "knowledge.ask", "docs.manage"],
    },
    "front_full": {
        "name": "用户",
        "description": "可使用前台全部功能：首页、智能问答、视觉助手、知识问答、个人文档、智能助手、评测与费用（不含后台管理）",
        "permissions": [item[0] for item in PERMISSIONS if item[2] == "前台"],
    },
    "editor": {
        "name": "知识编辑",
        "description": "前台全部能力（含视觉助手、智能助手、评测与费用）+ 共享知识库、视觉/存储配置与运营记录",
        "permissions": [item[0] for item in PERMISSIONS if item[2] == "前台"]
        + ["admin.overview", "admin.knowledge", "admin.ops", "admin.vision", "admin.storage"],
    },
    "admin": {
        "name": "管理员",
        "description": "全部前后台权限",
        "permissions": [item[0] for item in PERMISSIONS],
    },
}


async def seed_rbac(db: AsyncSession) -> None:
    existing_perms = {item.code: item for item in (await db.execute(select(Permission))).scalars()}
    for code, name, group_name in PERMISSIONS:
        perm = existing_perms.get(code)
        if perm is None:
            perm = Permission(code=code, name=name, group_name=group_name)
            db.add(perm)
            existing_perms[code] = perm
        elif perm.name != name or perm.group_name != group_name:
            # 内置权限改名后同步已有数据，避免后台仍显示旧名称
            perm.name = name
            perm.group_name = group_name
    await db.flush()

    marker = await db.get(SystemSetting, "rbac_preset_version")
    realign = marker is None or (marker.value or "") != RBAC_PRESET_VERSION

    existing_roles = {item.code: item for item in (await db.execute(select(Role))).scalars()}
    for code, preset in ROLE_PRESETS.items():
        role = existing_roles.get(code)
        if role is None:
            role = Role(code=code, name=preset["name"], description=preset["description"], builtin=True)
            db.add(role)
            await db.flush()
            existing_roles[code] = role
        elif role.name != preset["name"] or role.description != preset["description"]:
            role.name = preset["name"]
            role.description = preset["description"]
        current = {
            item.permission_id
            for item in (
                await db.execute(select(RolePermission).where(RolePermission.role_id == role.id))
            ).scalars()
        }
        wanted = {existing_perms[item].id for item in preset["permissions"]}
        if not current:
            for permission_id in wanted:
                db.add(RolePermission(role_id=role.id, permission_id=permission_id))
        else:
            # 新增内置权限时，幂等补齐已存在的内置角色
            for permission_id in sorted(wanted - current):
                db.add(RolePermission(role_id=role.id, permission_id=permission_id))
            # 预设版本升级时一次性收敛：移除预设之外的多余权限（如普通用户被收回的视觉/智能助手/评测）
            stale = current - wanted
            if realign and stale:
                await db.execute(
                    delete(RolePermission).where(
                        RolePermission.role_id == role.id,
                        RolePermission.permission_id.in_(stale),
                    )
                )
    if realign:
        if marker is None:
            db.add(SystemSetting(key="rbac_preset_version", value=RBAC_PRESET_VERSION))
        else:
            marker.value = RBAC_PRESET_VERSION
    await db.commit()

async def get_user_role_codes(db: AsyncSession, user: User) -> list[str]:
    """用户当前配置的全部角色码；尚未写入关联表的历史账号回退到 users.role。"""
    rows = (
        await db.execute(
            select(Role.code)
            .join(UserRole, UserRole.role_id == Role.id)
            .where(UserRole.user_id == user.id)
            .order_by(Role.id.asc())
        )
    ).all()
    codes = [row[0] for row in rows]
    if not codes and user.role:
        codes = [user.role]
    return codes


async def list_user_permissions(db: AsyncSession, user: User) -> list[str]:
    """用户权限：多个角色的权限取并集；含内置管理员角色时拥有全部权限。"""
    codes = await get_user_role_codes(db, user)
    if not codes:
        return []
    if "admin" in codes:
        result = await db.execute(select(Permission.code).order_by(Permission.id.asc()))
        all_codes = [row[0] for row in result.all()]
        return all_codes or [item[0] for item in PERMISSIONS]
    result = await db.execute(
        select(Permission.code)
        .join(RolePermission, RolePermission.permission_id == Permission.id)
        .join(Role, Role.id == RolePermission.role_id)
        .where(Role.code.in_(codes))
        .group_by(Permission.id, Permission.code)
        .order_by(Permission.id.asc())
    )
    return [row[0] for row in result.all()]


async def has_permission(db: AsyncSession, user: User, code: str) -> bool:
    return code in await list_user_permissions(db, user)


async def has_any_admin_permission(db: AsyncSession, user: User) -> bool:
    return any(item.startswith("admin.") for item in await list_user_permissions(db, user))


async def set_user_roles(db: AsyncSession, user: User, codes: list[str]) -> list[str]:
    """覆盖式配置用户角色（至少一个）；users.role 同步为主角色（第一个）以兼容旧字段。"""
    cleaned: list[str] = []
    for item in codes:
        text = (item or "").strip()
        if text and text not in cleaned:
            cleaned.append(text)
    if not cleaned:
        raise ValueError("至少需要配置一个角色")
    role_rows = (await db.execute(select(Role).where(Role.code.in_(cleaned)))).scalars().all()
    role_map = {role.code: role for role in role_rows}
    missing = [code for code in cleaned if code not in role_map]
    if missing:
        raise ValueError(f"角色不存在：{'、'.join(missing)}")
    await db.execute(delete(UserRole).where(UserRole.user_id == user.id))
    await db.flush()
    for code in cleaned:
        db.add(UserRole(user_id=user.id, role_id=role_map[code].id))
    user.role = cleaned[0]
    await db.flush()
    return cleaned


async def ensure_user_role(db: AsyncSession, user: User, code: str) -> None:
    """新用户 / 种子账号初始化角色关联：仅在没有任何角色关联时写入，不覆盖后台后续配置。"""
    existing = await db.scalar(select(func.count(UserRole.id)).where(UserRole.user_id == user.id))
    if existing:
        return
    role_id = await db.scalar(select(Role.id).where(Role.code == code))
    if role_id is not None:
        db.add(UserRole(user_id=user.id, role_id=role_id))
        await db.flush()
