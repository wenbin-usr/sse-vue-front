<script setup>
import { ref, computed, watch, nextTick, onUnmounted } from 'vue'
import { themes, setTheme } from './themePresets'

const sseUrl = ref('http://localhost:8080/sse/connect')
const postUrl = ref('http://localhost:8080/api/sse/message')
const outboundPayload = ref('{"text":"hello"}')
const withCredentials = ref(false)

const themeId = ref(document.documentElement.dataset.theme || 'slate')
watch(themeId, (id) => setTheme(id))

const logs = ref([])
const logBox = ref(null)
const activeClientId = ref('')

const source = ref(null)

const connected = computed(() => source.value !== null)

/** EventSource 仅支持 GET，将 client_id 作为查询参数附加到 URL。 */
function sseUrlWithClientId(baseUrl, clientId) {
  const trimmed = baseUrl.trim()
  const u = /^https?:\/\//i.test(trimmed)
    ? new URL(trimmed)
    : new URL(trimmed, window.location.href)
  u.searchParams.set('client_id', clientId)
  return u.toString()
}

function appendLog(kind, message) {
  const time = new Date().toLocaleTimeString()
  logs.value.push({ id: crypto.randomUUID(), time, kind, message })
  nextTick(() => {
    const el = logBox.value
    if (el) el.scrollTop = el.scrollHeight
  })
}

/** 解析一个 SSE 事件块（以空行分隔）。含任意 event: 名，不限于 message。 */
function parseSseEventBlock(block) {
  let eventName = null
  const dataLines = []
  for (const line of block.split(/\r?\n/)) {
    if (!line || line.startsWith(':')) continue
    const colon = line.indexOf(':')
    const field = colon === -1 ? line : line.slice(0, colon)
    let value = colon === -1 ? '' : line.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') eventName = value
    else if (field === 'data') dataLines.push(value)
  }
  if (dataLines.length === 0) return null
  return { event: eventName || 'message', data: dataLines.join('\n') }
}

async function readSseStream(response, signal, onEvent) {
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let buffer = ''
  while (!signal.aborted) {
    const { done, value } = await reader.read()
    if (done) break
    buffer += decoder.decode(value, { stream: true })
    while (true) {
      const m = buffer.match(/\r\n\r\n|\n\n/)
      if (!m) break
      const i = m.index
      const block = buffer.slice(0, i)
      buffer = buffer.slice(i + m[0].length)
      const ev = parseSseEventBlock(block)
      if (ev) onEvent(ev)
    }
  }
}

function connect() {
  if (source.value) {
    appendLog('warn', '已存在连接，请先关闭')
    return
  }
  const base = sseUrl.value.trim()
  if (!base) {
    appendLog('error', '请填写 SSE 地址')
    return
  }
  const clientId = crypto.randomUUID()
  const url = sseUrlWithClientId(base, clientId)
  activeClientId.value = clientId

  const ac = new AbortController()
  const handle = { abort: () => ac.abort() }
  source.value = handle

  appendLog('info', `正在连接（查询参数 client_id）\n实际 URL: ${url}`)

  ;(async () => {
    try {
      const res = await fetch(url, {
        signal: ac.signal,
        credentials: withCredentials.value ? 'include' : 'same-origin',
        headers: {
          Accept: 'text/event-stream',
          'Cache-Control': 'no-cache',
        },
      })
      if (!res.ok) {
        appendLog('error', `SSE 响应异常: ${res.status} ${res.statusText}`)
        if (source.value === handle) {
          source.value = null
          activeClientId.value = ''
        }
        return
      }
      if (!res.body) {
        appendLog('error', '响应体不支持流式读取（body 为空）')
        if (source.value === handle) {
          source.value = null
          activeClientId.value = ''
        }
        return
      }
      appendLog('info', 'SSE 连接已打开')
      await readSseStream(res, ac.signal, (ev) => {
        const label = ev.event === 'message' ? '' : `[${ev.event}] `
        appendLog('sse', `${label}${ev.data}`)
      })
    } catch (e) {
      if (!ac.signal.aborted) {
        appendLog('error', `SSE 读取失败: ${e?.message ?? e}`)
      }
    } finally {
      if (source.value === handle) {
        source.value = null
        activeClientId.value = ''
        if (!ac.signal.aborted) {
          appendLog('info', '连接已关闭')
        }
      }
    }
  })()
}

function disconnect() {
  if (!source.value) {
    appendLog('warn', '当前没有活动连接')
    return
  }
  source.value.abort()
  source.value = null
  activeClientId.value = ''
  appendLog('info', '已主动关闭 SSE 连接')
}

async function sendMessage() {
  const url = postUrl.value.trim()
  if (!url) {
    appendLog('error', '请填写发送接口地址')
    return
  }
  const body = outboundPayload.value
  appendLog('sent', `POST ${url}\n${body}`)
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      credentials: withCredentials.value ? 'include' : 'same-origin',
    })
    const text = await res.text()
    appendLog('info', `响应 ${res.status}: ${text || '(空)'}`)
  } catch (e) {
    appendLog('error', `请求失败: ${e?.message ?? e}`)
  }
}

function clearLogs() {
  logs.value = []
}

onUnmounted(() => {
  if (source.value) {
    source.value.abort()
    source.value = null
  }
  activeClientId.value = ''
})
</script>

<template>
  <div class="page">
    <header class="header">
      <div class="header-top">
        <h1>SSE 客户端</h1>
        <label class="theme-picker">
          <span class="theme-label">主题色</span>
          <select v-model="themeId" class="theme-select" aria-label="切换主题色">
            <option v-for="t in themes" :key="t.id" :value="t.id">{{ t.label }}</option>
          </select>
        </label>
      </div>
      <p class="hint">
        SSE 仅用于服务端推送；向服务端发数据需配合 REST（如 POST）。建立连接时会自动生成
        <code>client_id</code>，并作为查询参数附加在 URL 上。接收推送使用
        <code>fetch</code> 流式解析，可显示任意 <code>event:</code> 类型（不仅默认
        <code>message</code>）。默认使用完整 URL；若未配置 CORS，可改成 <code>/api/...</code> 走 Vite 代理。
      </p>
    </header>

    <div class="main">
      <aside class="sidebar">
        <section class="card">
          <h2>连接</h2>
          <label class="field">
            <span>SSE 地址</span>
            <input v-model="sseUrl" type="text" placeholder="http://localhost:8080/sse/connect" />
          </label>
          <label class="check">
            <input v-model="withCredentials" type="checkbox" />
            携带 Cookie（withCredentials）
          </label>
          <div class="row">
            <button type="button" class="primary" :disabled="connected" @click="connect">建立连接</button>
            <button type="button" class="danger" :disabled="!connected" @click="disconnect">关闭连接</button>
          </div>
          <p class="status-line">
            状态：
            <span class="status" :data-on="connected">{{ connected ? '已连接' : '未连接' }}</span>
          </p>
          <p v-if="activeClientId" class="client-id-line">
            本次 <code>client_id</code>：
            <span class="client-id-value">{{ activeClientId }}</span>
          </p>
        </section>

        <section class="card">
          <h2>发送消息（HTTP POST）</h2>
          <label class="field">
            <span>POST 地址</span>
            <input v-model="postUrl" type="text" placeholder="/api/sse/message" />
          </label>
          <label class="field">
            <span>请求体 (JSON)</span>
            <textarea v-model="outboundPayload" rows="6" spellcheck="false"></textarea>
          </label>
          <div class="row">
            <button type="button" class="primary" @click="sendMessage">发送</button>
          </div>
        </section>
      </aside>

      <section class="card messages-card">
        <div class="toolbar">
          <h2>消息记录</h2>
          <button type="button" class="ghost" @click="clearLogs">清空</button>
        </div>
        <div ref="logBox" class="log-box" role="log" aria-live="polite">
          <div v-for="item in logs" :key="item.id" class="log-line" :data-kind="item.kind">
            <span class="log-time">{{ item.time }}</span>
            <span class="log-kind">{{ item.kind }}</span>
            <pre class="log-msg">{{ item.message }}</pre>
          </div>
          <p v-if="logs.length === 0" class="empty">暂无记录</p>
        </div>
      </section>
    </div>
  </div>
</template>

<style>
:root {
  color-scheme: dark;
  --bg: #0f1419;
  --surface: #1a2332;
  --border: #2d3a4d;
  --text: #e7ecf3;
  --muted: #8b9cb3;
  --accent: #3b82f6;
  --danger: #ef4444;
  --sse: #22c55e;
  --sent: #a78bfa;
  --warn: #f59e0b;
}

[data-theme='light'] {
  color-scheme: light;
  --bg: #f0f3f8;
  --surface: #ffffff;
  --border: #d1dae6;
  --text: #15202b;
  --muted: #5a6b7d;
  --accent: #2563eb;
  --danger: #dc2626;
  --sse: #15803d;
  --sent: #6d28d9;
  --warn: #b45309;
}

[data-theme='ocean'] {
  color-scheme: dark;
  --bg: #0c121c;
  --surface: #111d2c;
  --border: #1e3d52;
  --text: #e8f4fc;
  --muted: #7a9eb8;
  --accent: #06b6d4;
  --danger: #f87171;
  --sse: #34d399;
  --sent: #818cf8;
  --warn: #fbbf24;
}

[data-theme='violet'] {
  color-scheme: dark;
  --bg: #100818;
  --surface: #1a1222;
  --border: #3a2d48;
  --text: #f3e8ff;
  --muted: #a898b8;
  --accent: #a855f7;
  --danger: #fb7185;
  --sse: #4ade80;
  --sent: #c084fc;
  --warn: #fbbf24;
}

[data-theme='ember'] {
  color-scheme: dark;
  --bg: #140f0a;
  --surface: #1f1812;
  --border: #3d3228;
  --text: #faf6f1;
  --muted: #a09080;
  --accent: #ea580c;
  --danger: #ef4444;
  --sse: #84cc16;
  --sent: #d946ef;
  --warn: #eab308;
}

* {
  box-sizing: border-box;
}

body {
  margin: 0;
  font-family: 'Segoe UI', system-ui, sans-serif;
  background: var(--bg);
  color: var(--text);
  line-height: 1.5;
}

#app {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
}

.page {
  max-width: 1200px;
  width: 100%;
  margin: 0 auto;
  padding: 1.5rem 1.25rem 2rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  flex: 1;
  min-height: 0;
}

.main {
  display: flex;
  flex: 1;
  gap: 1rem;
  align-items: stretch;
  min-height: 0;
}

.sidebar {
  flex: 0 0 min(360px, 38vw);
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

.messages-card {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  min-height: 320px;
}

.status-line {
  margin: 0.65rem 0 0;
  font-size: 0.8rem;
  color: var(--muted);
}

.client-id-line {
  margin: 0.4rem 0 0;
  font-size: 0.75rem;
  color: var(--muted);
  line-height: 1.4;
  word-break: break-all;
}

.client-id-line code {
  background: var(--bg);
  padding: 0.05rem 0.25rem;
  border-radius: 3px;
  font-size: 0.7rem;
}

.client-id-value {
  font-family: ui-monospace, monospace;
  color: var(--text);
}

@media (max-width: 768px) {
  .main {
    flex-direction: column;
  }

  .sidebar {
    flex: none;
    width: 100%;
  }

  .messages-card {
    flex: 1;
    min-height: 280px;
  }
}

.header-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1rem;
  margin-bottom: 0.35rem;
}

.header h1 {
  margin: 0;
  font-size: 1.5rem;
  font-weight: 600;
}

.theme-picker {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-size: 0.875rem;
}

.theme-label {
  color: var(--muted);
  white-space: nowrap;
}

.theme-select {
  min-width: 8.5rem;
  padding: 0.4rem 0.6rem;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: var(--text);
  font-size: 0.875rem;
  cursor: pointer;
}

.theme-select:focus {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}

.hint {
  margin: 0;
  color: var(--muted);
  font-size: 0.875rem;
}

.hint code {
  background: var(--surface);
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
  font-size: 0.8rem;
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 1rem 1.1rem;
}

.card h2 {
  margin: 0 0 0.75rem;
  font-size: 1rem;
  font-weight: 600;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  margin-bottom: 0.75rem;
}

.field span {
  font-size: 0.8rem;
  color: var(--muted);
}

input[type='text'],
textarea {
  width: 100%;
  padding: 0.5rem 0.65rem;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: var(--bg);
  color: var(--text);
  font-size: 0.9rem;
}

textarea {
  resize: vertical;
  font-family: ui-monospace, monospace;
}

.check {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-bottom: 0.75rem;
  font-size: 0.875rem;
  color: var(--muted);
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.6rem;
}

button {
  cursor: pointer;
  border: none;
  border-radius: 6px;
  padding: 0.45rem 0.9rem;
  font-size: 0.875rem;
  font-weight: 500;
}

button:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

button.primary {
  background: var(--accent);
  color: #fff;
}

button.danger {
  background: var(--danger);
  color: #fff;
}

button.ghost {
  background: transparent;
  color: var(--muted);
  border: 1px solid var(--border);
}

.status {
  font-size: 0.8rem;
  color: var(--muted);
}

.status[data-on='true'] {
  color: var(--sse);
}

.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 0.5rem;
  flex-shrink: 0;
}

.toolbar h2 {
  margin: 0;
}

.log-box {
  flex: 1;
  min-height: 0;
  overflow: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
  background: var(--bg);
  padding: 0.5rem 0.65rem;
  font-size: 0.8rem;
}

.log-line {
  display: grid;
  grid-template-columns: auto auto 1fr;
  gap: 0.5rem 0.65rem;
  align-items: start;
  padding: 0.35rem 0;
  border-bottom: 1px solid var(--border);
}

.log-line:last-child {
  border-bottom: none;
}

.log-time {
  color: var(--muted);
  white-space: nowrap;
}

.log-kind {
  text-transform: uppercase;
  font-size: 0.65rem;
  font-weight: 700;
  letter-spacing: 0.04em;
  padding: 0.1rem 0.35rem;
  border-radius: 4px;
  background: var(--surface);
  width: max-content;
}

.log-line[data-kind='sse'] .log-kind {
  color: var(--sse);
}

.log-line[data-kind='error'] .log-kind {
  color: var(--danger);
}

.log-line[data-kind='sent'] .log-kind {
  color: var(--sent);
}

.log-line[data-kind='warn'] .log-kind {
  color: var(--warn);
}

.log-msg {
  margin: 0;
  white-space: pre-wrap;
  word-break: break-word;
  font-family: ui-monospace, monospace;
}

.empty {
  margin: 0;
  color: var(--muted);
  padding: 1rem 0;
  text-align: center;
}
</style>
