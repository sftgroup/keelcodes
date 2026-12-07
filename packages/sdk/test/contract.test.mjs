// ---------------------------------------------------------------------------
// SDK ↔ 生产服务契约回归测试
// ---------------------------------------------------------------------------
// 锁定两条曾漂移过的契约（keel 637ea7e 导入的是更早的 SDK 版本）：
//   1. data 路由：/v1/data/factors/graph、/v1/data/rag/retrieve（生产注册路径）；
//   2. 错误体：嵌套 { error: { code, message, request_id } }（API_CONTRACT §4）。
// 直接针对编译产物 dist/ 断言，防止源码与发布包行为不一致。
// ---------------------------------------------------------------------------

import { test } from 'node:test'
import assert from 'node:assert/strict'

const { HttpClient } = await import('../dist/http.js')
const { DataAPI } = await import('../dist/data.js')
const { KeelApiError } = await import('../dist/errors.js')

function stubFetch(handler) {
  const calls = []
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init })
    return handler(String(url), init)
  }
  return calls
}

const jsonResponse = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

test('DataAPI.graph 命中 /v1/data/factors/graph', async () => {
  const calls = stubFetch(() => jsonResponse({ entities: [], edges: [] }))
  const api = new DataAPI(new HttpClient({ baseUrl: 'http://keel.test' }))

  await api.graph({ symbol: 'BTC' })

  assert.equal(calls.length, 1)
  const url = new URL(calls[0].url)
  assert.equal(url.pathname, '/v1/data/factors/graph')
  assert.equal(url.searchParams.get('symbol'), 'BTC')
})

test('DataAPI.rag 命中 POST /v1/data/rag/retrieve', async () => {
  const calls = stubFetch(() => jsonResponse({ results: [] }))
  const api = new DataAPI(new HttpClient({ baseUrl: 'http://keel.test' }))

  await api.rag({ query: 'btc outlook', topK: 3 })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(new URL(calls[0].url).pathname, '/v1/data/rag/retrieve')
  assert.deepEqual(JSON.parse(calls[0].init.body), { query: 'btc outlook', topK: 3 })
})

test('嵌套错误体：code/message 取自 error 字段', async () => {
  stubFetch(() =>
    jsonResponse({ error: { code: 'BAD_REQUEST', message: 'boom', request_id: 'req-1' } }, 400),
  )
  const api = new DataAPI(new HttpClient({ baseUrl: 'http://keel.test' }))

  await assert.rejects(
    () => api.bars({ symbol: 'BTC' }),
    (err) => {
      assert.ok(err instanceof KeelApiError)
      assert.equal(err.status, 400)
      assert.equal(err.code, 'BAD_REQUEST')
      assert.match(err.message, /boom/)
      return true
    },
  )
})
