import httpx

client = httpx.Client(base_url="http://127.0.0.1:8000", timeout=20)

admin = client.post("/api/auth/login", json={"email": "admin@example.com", "password": "admin1234"})
print("admin login", admin.status_code)
admin.raise_for_status()
headers = {"Authorization": f"Bearer {admin.json()['access_token']}"}
print("admin me", client.get("/api/auth/me", headers=headers).json())
print("overview", client.get("/api/admin/overview", headers=headers).json())
settings = client.get("/api/admin/settings", headers=headers).json()
print("settings mock", settings["mock_llm"], "masked", settings["llm_api_key_masked"])
docs = client.get("/api/admin/documents", headers=headers).json()
print("admin docs", [(item["filename"], item["scope"], item["category"]) for item in docs])

demo = client.post("/api/auth/login", json={"email": "demo@example.com", "password": "demo1234"})
demo.raise_for_status()
demo_headers = {"Authorization": f"Bearer {demo.json()['access_token']}"}
print("demo me", client.get("/api/auth/me", headers=demo_headers).json())
demo_docs = client.get("/api/knowledge/documents", headers=demo_headers).json()
print("demo docs", [(item["filename"], item.get("scope")) for item in demo_docs])
ask = client.post("/api/knowledge/ask", headers=demo_headers, json={"question": "检索不到时应该怎么做"})
print("ask refused", ask.json()["refused"], "cites", len(ask.json()["citations"]))
print("demo admin", client.get("/api/admin/overview", headers=demo_headers).status_code)
