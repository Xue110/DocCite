$ErrorActionPreference = "Stop"
$Python = "D:\后端\python\.venv\Scripts\python.exe"
& $Python -c @"
import json, httpx
base = 'http://127.0.0.1:8000'
email = 'demo@example.com'
password = 'demo1234'
print('1. health', httpx.get(base + '/api/health').json())
r = httpx.post(base + '/api/auth/register', json={'email': email, 'password': password})
if r.status_code != 200:
    r = httpx.post(base + '/api/auth/login', json={'email': email, 'password': password})
r.raise_for_status()
headers = {'Authorization': 'Bearer ' + r.json()['access_token']}
ask = httpx.post(base + '/api/knowledge/ask', headers=headers, json={'question': '检索不到时应该怎么做'})
print('2. ask refused=', ask.json()['refused'])
print(ask.json()['answer'][:180])
print('citations', len(ask.json()['citations']))
refuse = httpx.post(base + '/api/knowledge/ask', headers=headers, json={'question': '明天上海的天气怎么样'})
print('3. refuse', refuse.json()['refused'], refuse.json()['answer'])
run = httpx.post(base + '/api/agent/runs', headers=headers, json={'goal': '帮我创建一个待办：整理评测坏例'}).json()
print('4. agent status', run['status'])
if run['status'] == 'awaiting_approval':
    approved = httpx.post(base + f'/api/agent/runs/{run[\"id\"]}/approval', headers=headers, json={'approved': True}).json()
    print('5. approved', approved['status'], approved['result'])
ev = httpx.post(base + '/api/evals/run', headers=headers).json()
print('6. eval', ev['passed'], '/', ev['total'], 'score', ev['score'])
"@
