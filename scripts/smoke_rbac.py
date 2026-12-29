import json
import urllib.error
import urllib.request

BASE = "http://127.0.0.1:8000"


def request(path, method="GET", token="", payload=None):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as resp:
            body = resp.read().decode("utf-8")
            return resp.status, json.loads(body) if body else {}
    except urllib.error.HTTPError as exc:
        body = exc.read().decode("utf-8")
        try:
            parsed = json.loads(body)
        except Exception:
            parsed = {"detail": body}
        return exc.code, parsed


def login(email, password):
    status, data = request("/api/auth/login", "POST", payload={"email": email, "password": password})
    if status != 200:
        raise SystemExit(f"login failed {email}: {status} {data}")
    return data["access_token"]


def main():
    status, health = request("/api/health")
    print("health", status, health)

    admin = login("admin@example.com", "admin1234")
    editor = login("editor@example.com", "editor1234")
    user = login("demo@example.com", "demo1234")

    for name, token in [("admin", admin), ("editor", editor), ("demo", user)]:
        status, me = request("/api/auth/me", token=token)
        print(name, status, me.get("role"), me.get("permissions"))

    status, roles = request("/api/admin/roles", token=admin)
    print("admin roles", status, [item["code"] for item in roles] if status == 200 else roles)

    status, denied = request("/api/admin/settings", token=editor)
    print("editor settings", status, denied)

    status, knowledge = request("/api/admin/documents", token=editor)
    print("editor knowledge", status, len(knowledge) if status == 200 else knowledge)

    status, blocked = request("/api/admin/roles", token=user)
    print("demo roles", status, blocked)

    status, created = request(
        "/api/admin/roles",
        "POST",
        token=admin,
        payload={
            "code": "reviewer",
            "name": "审核员",
            "description": "只看运营记录",
            "permissions": ["portal.home", "admin.overview", "admin.ops"],
        },
    )
    print("create reviewer", status, created.get("code") if isinstance(created, dict) else created)

    status, listed = request("/api/admin/roles", token=admin)
    print("roles after create", status, [item["code"] for item in listed] if status == 200 else listed)


if __name__ == "__main__":
    main()
