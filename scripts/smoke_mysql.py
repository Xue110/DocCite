import json
import urllib.request

BASE = "http://127.0.0.1:8000"


def request(path, method="GET", token="", payload=None):
    data = None if payload is None else json.dumps(payload).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(BASE + path, data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def main():
    print("health", request("/api/health"))
    token = request("/api/auth/login", "POST", payload={"email": "demo@example.com", "password": "demo1234"})["access_token"]
    me = request("/api/auth/me", token=token)
    print("me", me["email"], me["role"], len(me.get("permissions") or []))
    docs = request("/api/knowledge/documents", token=token)
    print("docs", [item["filename"] for item in docs])
    answer = request("/api/knowledge/ask", "POST", token=token, payload={"question": "检索不到时应该怎么做"})
    print("ask", answer["refused"], answer["answer"][:80], "citations", len(answer["citations"]))
    admin = request("/api/auth/login", "POST", payload={"email": "admin@example.com", "password": "admin1234"})["access_token"]
    overview = request("/api/admin/overview", token=admin)
    print("overview", overview["users"], overview["documents"], overview["usage_trend"][-1])


if __name__ == "__main__":
    main()
