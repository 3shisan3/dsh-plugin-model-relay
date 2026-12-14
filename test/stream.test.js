import test from 'node:test'
import assert from 'node:assert/strict'
import { createRelay } from '../relay.js'

const PRIMARY = { provider: 'deepseek', model: 'deepseek-chat' }
const BACKUP_A = { provider: 'backup-a', model: 'model-a' }
const BACKUP_B = { provider: 'backup-b', model: 'model-b' }
const BACKUP_C = { provider: 'backup-c', model: 'model-c' }

// Real finish.reason.failure shapes from @deepseek-ai/dsh-llm types.
const QUOTA_FAILURE = Object.freeze({
  message: 'Insufficient Balance',
  code: 'QUOTA',
  status: 402,
})
const RATE_LIMIT_FAILURE = Object.freeze({
  message: 'Too Many Requests',
  code: 'RATE_LIMIT',
  status: 429,
  providerRetryAfterMs: 1500,
})
const SERVER_FAILURE = Object.freeze({
  message: 'Service Unavailable',
  code: 'SERVER',
  status: 503,
})

function config(overrides = {}) {
  return {
    revision: 0,
    enabled: true,
    scope: 'schedule',
    compaction: false,
    models: [BACKUP_A],
    ...overrides,
  }
}

function scheduleRequest(extra = {}) {
  return {
    provider: PRIMARY.provider,
    model: PRIMARY.model,
    messages: [{ role: 'user', source: { kind: 'schedule' } }],
    ...extra,
  }
}

function chatRequest(extra = {}) {
  return {
    provider: PRIMARY.provider,
    model: PRIMARY.model,
    messages: [{ role: 'user', source: { kind: 'user' } }],
    ...extra,
  }
}

function successChunks(text) {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function failureChunk(failure) {
  return { type: 'finish', reason: { kind: 'error', failure } }
}

function abortedChunk(message = 'Request aborted') {
  return {
    type: 'finish',
    reason: { kind: 'aborted', failure: { message, code: 'ABORTED' } },
  }
}

function streamOf(value, request) {
  const chunks = typeof value === 'function' ? value(request) : value
  if (chunks && typeof chunks[Symbol.asyncIterator] === 'function') return chunks
  return (async function* () {
    for (const chunk of chunks ?? []) yield chunk
  })()
}

async function collect(iterable) {
  const chunks = []
  for await (const chunk of iterable) chunks.push(chunk)
  return chunks
}

const routeKey = route => `${route.provider}/${route.model}`

function fixture(options = {}) {
  const configValue = options.config ?? config()
  const getConfig = options.getConfig ?? (() => configValue)
  const isLoop = options.isLoop ?? (() => true)
  const primary = options.primary ?? successChunks('primary')
  const fallbacks = options.fallbacks ?? {}

  const prepareCalls = []
  const fallbackRequests = []
  const recorded = []
  const loopChecks = []
  let nextCalls = 0

  const llm = {
    async prepareCall(target, signal) {
      prepareCalls.push({ target: { ...target }, signal })
      return {
        config: { provider: target.provider, model: target.model },
        stream(request) {
          fallbackRequests.push({ target: { ...target }, request })
          return streamOf(fallbacks[routeKey(target)] ?? successChunks(routeKey(target)), request)
        },
      }
    },
  }

  const relay = createRelay({
    llm,
    getConfig,
    isLoop(request) {
      loopChecks.push(request)
      return isLoop(request)
    },
    record(event) {
      recorded.push(event)
    },
  })

  async function run(request = scheduleRequest(), primaryValue = primary) {
    return collect(relay(request, () => {
      nextCalls += 1
      return streamOf(primaryValue, request)
    }))
  }

  return {
    relay,
    run,
    prepareCalls,
    fallbackRequests,
    recorded,
    loopChecks,
    get nextCalls() { return nextCalls },
  }
}

function assertRecordedEvent(event) {
  assert.ok(event && typeof event === 'object')
  assert.equal(typeof event.provider, 'string')
  assert.equal(typeof event.model, 'string')
  assert.equal(typeof event.result, 'string')
  assert.ok(event.result.length > 0)
  assert.equal(typeof event.time, 'string')
  assert.equal(new Date(event.time).toISOString(), event.time)
}

test('余额不足、429、5xx 按备用顺序依次切换', async () => {
  const controller = new AbortController()
  const h = fixture({
    config: config({ scope: 'schedule', models: [BACKUP_A, BACKUP_B, BACKUP_C] }),
    primary: [failureChunk(QUOTA_FAILURE)],
    fallbacks: {
      [routeKey(BACKUP_A)]: [failureChunk(RATE_LIMIT_FAILURE)],
      [routeKey(BACKUP_B)]: [failureChunk(SERVER_FAILURE)],
      [routeKey(BACKUP_C)]: successChunks('backup-c'),
    },
  })
  const request = scheduleRequest({ signal: controller.signal })
  const chunks = await h.run(request)

  assert.deepEqual(chunks, successChunks('backup-c'))
  assert.deepEqual(h.prepareCalls.map(call => call.target), [BACKUP_A, BACKUP_B, BACKUP_C])
  for (const call of h.prepareCalls) assert.equal(call.signal, controller.signal)

  assert.equal(h.fallbackRequests.length, 3)
  for (const { target, request: opts } of h.fallbackRequests) {
    assert.equal(opts.provider, target.provider)
    assert.equal(opts.model, target.model)
    assert.deepEqual(opts.messages, request.messages)
    assert.equal(opts.signal, controller.signal)
  }
  assert.equal(request.provider, PRIMARY.provider)
  assert.equal(request.model, PRIMARY.model)
  assert.equal(h.nextCalls, 1)

  assert.ok(h.recorded.length > 0)
  for (const event of h.recorded) assertRecordedEvent(event)
  for (const target of [BACKUP_A, BACKUP_B, BACKUP_C]) {
    assert.ok(h.recorded.some(event => event.provider === target.provider && event.model === target.model))
  }
})

test('当前模型成功时原样返回且不准备备用调用', async () => {
  const primary = successChunks('primary')
  const h = fixture({ config: config({ models: [BACKUP_A] }), primary })
  const chunks = await h.run(scheduleRequest())

  assert.deepEqual(chunks, primary)
  assert.equal(h.nextCalls, 1)
  assert.equal(h.prepareCalls.length, 0)
  assert.equal(h.recorded.length, 0)
})

test('不可恢复错误不切换备用模型', async () => {
  const failures = [
    { message: 'Invalid request', code: 'INVALID_REQUEST', status: 400 },
    { message: 'maximum context length exceeded', code: 'CONTEXT_WINDOW_EXCEEDED', status: 400 },
  ]
  for (const failure of failures) {
    const primary = [failureChunk(failure)]
    const h = fixture({ config: config({ models: [BACKUP_A] }), primary })
    const chunks = await h.run(scheduleRequest())

    assert.deepEqual(chunks, primary)
    assert.equal(h.nextCalls, 1)
    assert.equal(h.prepareCalls.length, 0)
    assert.equal(h.recorded.length, 0)
  }
})

test('输出工具片段后失败不再切换备用模型', async () => {
  const primary = [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: 'call_1', name: 'read_file', argumentsDelta: '{"path":' },
    failureChunk(RATE_LIMIT_FAILURE),
  ]
  const h = fixture({ config: config({ models: [BACKUP_A] }), primary })
  const chunks = await h.run(scheduleRequest())

  assert.deepEqual(chunks, primary)
  assert.equal(h.nextCalls, 1)
  assert.equal(h.prepareCalls.length, 0)
  assert.equal(h.recorded.length, 0)
})

test('已中止的请求直接返回原流', async () => {
  const controller = new AbortController()
  controller.abort()
  const primary = [abortedChunk('Request aborted')]
  const h = fixture({ config: config({ models: [BACKUP_A] }), primary })
  const chunks = await h.run(scheduleRequest({ signal: controller.signal }))

  assert.deepEqual(chunks, primary)
  assert.equal(h.nextCalls, 1)
  assert.equal(h.prepareCalls.length, 0)
  assert.equal(h.recorded.length, 0)
})

test('主模型失败时信号已中止则不切换', async () => {
  const controller = new AbortController()
  const failure = failureChunk(RATE_LIMIT_FAILURE)
  const h = fixture({
    config: config({ models: [BACKUP_A] }),
    primary: () => {
      controller.abort()
      return [failure]
    },
  })
  const chunks = await h.run(scheduleRequest({ signal: controller.signal }))

  assert.deepEqual(chunks, [failure])
  assert.equal(h.prepareCalls.length, 0)
  assert.equal(h.recorded.length, 0)
})

test('全部备用都失败时只结束一次', async () => {
  const h = fixture({
    config: config({ models: [BACKUP_A, BACKUP_B] }),
    primary: [failureChunk(QUOTA_FAILURE)],
    fallbacks: {
      [routeKey(BACKUP_A)]: [failureChunk(RATE_LIMIT_FAILURE)],
      [routeKey(BACKUP_B)]: [failureChunk(SERVER_FAILURE)],
    },
  })
  const chunks = await h.run(scheduleRequest())

  assert.deepEqual(h.prepareCalls.map(call => call.target), [BACKUP_A, BACKUP_B])
  assert.equal(chunks.filter(chunk => chunk.type === 'finish').length, 1)
  assert.deepEqual(chunks, [failureChunk(SERVER_FAILURE)])
  assert.equal(chunks[0].reason.kind, 'error')
})

test('scope 为 schedule 时普通会话旁路', async () => {
  const primary = [failureChunk(QUOTA_FAILURE)]
  const h = fixture({ config: config({ scope: 'schedule', models: [BACKUP_A] }), primary })
  const chunks = await h.run(chatRequest())

  assert.deepEqual(chunks, primary)
  assert.equal(h.nextCalls, 1)
  assert.equal(h.prepareCalls.length, 0)
  assert.equal(h.recorded.length, 0)
})

test('多次重复的备用项和当前模型都会去重', async () => {
  const models = [PRIMARY, BACKUP_A, BACKUP_A, PRIMARY, BACKUP_B, BACKUP_B, BACKUP_A]
  const h = fixture({
    config: config({ scope: 'schedule', models }),
    primary: [failureChunk(QUOTA_FAILURE)],
    fallbacks: {
      [routeKey(BACKUP_A)]: [failureChunk(RATE_LIMIT_FAILURE)],
      [routeKey(BACKUP_B)]: successChunks('backup-b'),
    },
  })
  const chunks = await h.run(scheduleRequest())

  assert.deepEqual(chunks, successChunks('backup-b'))
  assert.deepEqual(h.prepareCalls.map(call => call.target), [BACKUP_A, BACKUP_B])
  assert.deepEqual(h.fallbackRequests.map(item => item.target), [BACKUP_A, BACKUP_B])
  assert.equal(h.recorded.filter(event => event.provider === BACKUP_A.provider && event.model === BACKUP_A.model).length, 1)
  assert.equal(h.recorded.filter(event => event.provider === BACKUP_B.provider && event.model === BACKUP_B.model).length, 1)
})

test('scope 为 all 时普通会话和子代理均会切换', async () => {
  const h = fixture({
    config: config({ scope: 'all', compaction: false, models: [BACKUP_A] }),
    primary: [failureChunk(QUOTA_FAILURE)],
    fallbacks: { [routeKey(BACKUP_A)]: successChunks('backup-a') },
  })
  const main = chatRequest({ sessionId: 'main-session' })
  const subagent = chatRequest({ sessionId: 'subagent-session' })

  assert.deepEqual(await h.run(main), successChunks('backup-a'))
  assert.deepEqual(await h.run(subagent), successChunks('backup-a'))
  assert.deepEqual(h.prepareCalls.map(call => call.target), [BACKUP_A, BACKUP_A])
  assert.equal(h.nextCalls, 2)
  assert.deepEqual(h.loopChecks, [main, subagent])
})

test('isLoop 为 false 的非循环请求旁路', async () => {
  const primary = [failureChunk(QUOTA_FAILURE)]
  const h = fixture({
    config: config({ scope: 'all', models: [BACKUP_A] }),
    primary,
    isLoop: () => false,
  })
  const request = chatRequest()
  const chunks = await h.run(request)

  assert.deepEqual(chunks, primary)
  assert.equal(h.prepareCalls.length, 0)
  assert.equal(h.recorded.length, 0)
  assert.deepEqual(h.loopChecks, [request])
})

test('compaction 需单独授权且不受 scope 限制', async () => {
  const compactionRequest = chatRequest({ sessionId: 'session-1', purpose: 'compaction' })

  const deniedPrimary = [failureChunk(QUOTA_FAILURE)]
  const denied = fixture({
    config: config({ scope: 'all', compaction: false, models: [BACKUP_A] }),
    primary: deniedPrimary,
  })
  assert.deepEqual(await denied.run(compactionRequest), deniedPrimary)
  assert.equal(denied.prepareCalls.length, 0)
  assert.equal(denied.recorded.length, 0)

  const allowed = fixture({
    config: config({ scope: 'schedule', compaction: true, models: [BACKUP_A] }),
    primary: [failureChunk(QUOTA_FAILURE)],
    fallbacks: { [routeKey(BACKUP_A)]: successChunks('backup-a') },
  })
  assert.deepEqual(await allowed.run(compactionRequest), successChunks('backup-a'))
  assert.deepEqual(allowed.prepareCalls.map(call => call.target), [BACKUP_A])
  assert.ok(allowed.recorded.length > 0)
  for (const event of allowed.recorded) assertRecordedEvent(event)
})

test('未启用或没有可用备用项时旁路', async () => {
  const primary = [failureChunk(QUOTA_FAILURE)]
  for (const cfg of [
    config({ enabled: false, scope: 'schedule', models: [BACKUP_A] }),
    config({ enabled: true, scope: 'schedule', models: [PRIMARY] }),
  ]) {
    const h = fixture({ config: cfg, primary })
    const chunks = await h.run(scheduleRequest())

    assert.deepEqual(chunks, primary)
    assert.equal(h.nextCalls, 1)
    assert.equal(h.prepareCalls.length, 0)
    assert.equal(h.recorded.length, 0)
  }
})
