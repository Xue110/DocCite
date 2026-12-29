from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models import Permission, Role, RolePermission, User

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

ROLE_PRESETS = {
    "user": {
        "name": "普通用户",
        "description": "使用前台问答、文档和智能助手",
        "permissions": [item[0] for item in PERMISSIONS if item[2] == "前台"],
    },
    "editor": {
        "name": "知识编辑",
        "description": "前台能力 + 共享知识库和运营记录",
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

    existing_roles = {item.code: item for item in (await db.execute(select(Role))).scalars()}
    for code, preset in ROLE_PRESETS.items():
        role = existing_roles.get(code)
        if role is None:
            role = Role(code=code, name=preset["name"], description=preset["description"], builtin=True)
            db.add(role)
            await db.flush()
            existing_roles[code] = role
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
    await db.commit()


async def list_user_permissions(db: AsyncSession, user: User) -> list[str]:
    if user.role == "admin":
        result = await db.execute(select(Permission.code).order_by(Permission.id.asc()))
        codes = [row[0] for row in result.all()]
        return codes or [item[0] for item in PERMISSIONS]
    role = (await db.execute(select(Role).where(Role.code == user.role))).scalar_one_or_none()
    if role is None:
        return []
    result = await db.execute(
        select(Permission.code)
        .join(RolePermission, RolePermission.permission_id == Permission.id)
        .where(RolePermission.role_id == role.id)
        .order_by(Permission.id.asc())
    )
    return [row[0] for row in result.all()]


async def has_permission(db: AsyncSession, user: User, code: str) -> bool:
    if user.role == "admin":
        return True
    return code in await list_user_permissions(db, user)


async def has_any_admin_permission(db: AsyncSession, user: User) -> bool:
    if user.role == "admin":
        return True
    return any(item.startswith("admin.") for item in await list_user_permissions(db, user))
