"""出站 URL 的 SSRF 防护：校验地址形态、解析 DNS 并逐跳拦截内网地址。"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from urllib.parse import urlparse

import httpx

ALLOWED_PORTS = {80, 443}
MAX_REDIRECTS = 3
BLOCKED_HOST_SUFFIXES = (".local", ".internal", ".localhost", ".lan")


class SSRFError(ValueError):
    """目标地址被判定为内网或非法地址。"""


def is_public_ip(ip: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped:
        ip = ip.ipv4_mapped
    return not (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_reserved
        or ip.is_multicast
        or ip.is_unspecified
    )


def validate_url_shape(url: str) -> tuple[str, str, int | None]:
    parsed = urlparse((url or "").strip())
    if parsed.scheme not in {"http", "https"}:
        raise SSRFError("只支持 http/https 链接")
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host or host == "localhost" or host.endswith(BLOCKED_HOST_SUFFIXES):
        raise SSRFError("不支持内网或本地地址")
    try:
        port = parsed.port
    except ValueError as exc:
        raise SSRFError("端口格式不正确") from exc
    if port is not None and port not in ALLOWED_PORTS:
        raise SSRFError("只支持 80 / 443 端口的公网地址")
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
        if host.isdigit():
            # 拦截 2130706433 这类十进制整数形式的 IPv4
            try:
                ip = ipaddress.ip_address(int(host))
            except ValueError:
                raise SSRFError("地址格式不正确") from None
    if ip is not None and not is_public_ip(ip):
        raise SSRFError("不支持内网或本地地址")
    return parsed.scheme, host, port


async def resolve_public_host(host: str) -> list[str]:
    """解析所有 A/AAAA 记录，任一指向内网即拒绝。"""
    loop = asyncio.get_running_loop()
    try:
        infos = await loop.getaddrinfo(host, None, type=socket.SOCK_STREAM)
    except (socket.gaierror, OSError) as exc:
        raise SSRFError(f"域名解析失败：{exc}") from exc
    ips: list[str] = []
    for info in infos:
        addr = info[4][0]
        try:
            ip = ipaddress.ip_address(addr)
        except ValueError as exc:
            raise SSRFError("域名解析结果异常") from exc
        if not is_public_ip(ip):
            raise SSRFError("目标域名解析到了内网地址，已拒绝访问")
        ips.append(str(ip.ipv4_mapped if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped else ip))
    if not ips:
        raise SSRFError("域名解析失败")
    return sorted(set(ips))


async def validate_public_url(url: str) -> str:
    _, host, _ = validate_url_shape(url)
    await resolve_public_host(host)
    return url.strip()


async def safe_fetch(
    url: str,
    *,
    max_bytes: int,
    timeout: float = 20.0,
    user_agent: str = "Mozilla/5.0 (compatible; DocCite/1.0)",
) -> tuple[int, dict[str, str], bytes]:
    """逐跳校验重定向并流式读取，返回 (状态码, 响应头, 截断后的正文)。"""
    current = url.strip()
    headers = {"User-Agent": user_agent}
    for _ in range(MAX_REDIRECTS + 1):
        await validate_public_url(current)
        try:
            async with httpx.AsyncClient(timeout=timeout, follow_redirects=False, headers=headers) as client:
                async with client.stream("GET", current) as response:
                    if response.is_redirect and response.headers.get("location"):
                        current = str(response.url.join(response.headers["location"]))
                        continue
                    chunks: list[bytes] = []
                    size = 0
                    async for piece in response.aiter_bytes():
                        size += len(piece)
                        if size > max_bytes:
                            raise SSRFError("网页内容超过大小上限")
                        chunks.append(piece)
                    return response.status_code, {k.lower(): v for k, v in response.headers.items()}, b"".join(chunks)
        except httpx.HTTPError as exc:
            raise ValueError(f"网页抓取失败：{str(exc)[:120]}") from exc
    raise SSRFError("网页重定向次数过多")
