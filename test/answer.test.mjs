import test from 'node:test'
import assert from 'node:assert/strict'
import { answer } from '../lib/answer.js'
import { buildPrompt, foldLiveTurn, renderStatus } from '../lib/live-turn.js'

const ev = (seq, type, data, time = seq) => ({ seq, type, time, data })

const OPEN_EVENTS = [
  ev(8, 'user/message', { content: [{ type: 'text', text: '修测试' }] }),
  ev(10, 'turn/start', { turn: 1 }),
  ev(11, 'step/start', { turn: 1, step: 1 }),
  ev(12, 'tool/call', { callId: 'c1', name: 'Bash', arguments: 'npm test' }),
]

function makeSession(events, { header = { config: { provider: 'p', model: 'm' } }, requestContext } = {}) {
  const reads = []
  return {
    id: 's1',
    seq: events.reduce((max, event) => Math.max(max, event.seq), 0) + 1,
    readEvents: async (...args) => {
      reads.push(args)
      return events.filter((event) => event.seq >= args[0])
    },
    requestHeader: () => header,
    requestContext: () => requestContext,
    reads,
  }
}

function makeCtx(session, prepareCall, boundary = { openTurnStartSeq: 10 }) {
  return {
    sessions: { get: (id) => (id === session.id ? session : undefined) },
    agents: { turnBoundaryOf: () => boundary },
    llm: { prepareCall },
  }
}

function makeSlot(route = { provider: 'aux', model: 'flash' }) {
  return { resolve: async () => ({ route, configure: undefined }) }
}

function streaming(chunks) {
  return {
    config: {},
    stream: () => (async function* () {
      for (const chunk of chunks) yield chunk
    })(),
  }
}

test('an empty question renders the live status and never calls the model', async () => {
  const session = makeSession(OPEN_EVENTS)
  let called = false
  const ctx = makeCtx(session, () => {
    called = true
    throw new Error('must not prepare a model call for a status-only question')
  })

  const result = await answer(ctx, makeSlot(), 's1', '', new AbortController().signal)

  assert.equal(result.kind, 'success')
  assert.equal(result.text, renderStatus(foldLiveTurn(OPEN_EVENTS, { turnStartSeq: 10, open: true })))
  assert.ok(result.text.includes('第 1 轮 · 进行中 · 已执行 1 步'))
  assert.ok(result.text.includes('正在执行：Bash npm test'))
  assert.ok(result.text.includes('请求：修测试'))
  assert.equal(called, false)
  assert.deepEqual(session.reads, [[2]])
  assert.equal(session.reads[0].length, 1)
})

test('a question uses the auxiliary route, sends the snapshot prompt, and joins trimmed text deltas', async () => {
  const session = makeSession(OPEN_EVENTS)
  const controller = new AbortController()
  const prepareCalls = []
  const streamCalls = []
  const resolveCalls = []
  const prepared = {
    config: { temperature: 0.2, maxTokens: 800 },
    stream: (options) => {
      streamCalls.push(options)
      return (async function* () {
        yield { type: 'block-start', index: 0 }
        yield { type: 'text-delta', index: 0, text: '  主任务在 ' }
        yield { type: 'text-delta', index: 0, text: '修测试。  ' }
        yield { type: 'finish', reason: { kind: 'stop' } }
      })()
    },
  }
  const ctx = makeCtx(session, async (...args) => {
    prepareCalls.push(args)
    return prepared
  })
  const slot = {
    resolve: async (primary, signal) => {
      resolveCalls.push([primary, signal])
      return { route: { provider: 'aux', model: 'flash' }, configure: undefined }
    },
  }

  const result = await answer(ctx, slot, 's1', '现在做到哪了？', controller.signal)

  assert.deepEqual(result, { kind: 'success', text: '主任务在 修测试。' })

  assert.equal(resolveCalls.length, 1)
  assert.deepEqual(resolveCalls[0][0], { provider: 'p', model: 'm' })
  assert.equal(resolveCalls[0][1], controller.signal)

  assert.equal(prepareCalls.length, 1)
  assert.deepEqual(prepareCalls[0][0], { provider: 'aux', model: 'flash', maxTokens: 800 })
  assert.equal(prepareCalls[0][1], controller.signal)
  assert.equal(prepareCalls[0][2], undefined)

  const live = foldLiveTurn(OPEN_EVENTS, { turnStartSeq: 10, open: true })
  const prompt = buildPrompt('现在做到哪了？', live)
  const sent = streamCalls[0]

  assert.equal(sent.system, prompt.system)
  assert.equal(sent.messages.length, 1)
  assert.equal(sent.messages[0].role, 'user')
  assert.equal(sent.messages[0].content.length, 1)
  assert.equal(sent.messages[0].content[0].type, 'text')
  assert.equal(sent.messages[0].content[0].text, prompt.user)
  assert.ok(sent.messages[0].content[0].text.includes('问题：现在做到哪了？'))
  assert.ok(sent.messages[0].content[0].text.includes(JSON.stringify({ ...live, toolCalls: live.tools.length })))
  assert.equal(sent.temperature, 0.2)
  assert.equal(sent.signal, controller.signal)
})

test('a finish chunk with reason error returns an error result', async () => {
  const session = makeSession(OPEN_EVENTS)
  const ctx = makeCtx(session, async () => streaming([
    { type: 'text-delta', index: 0, text: '半截' },
    { type: 'finish', reason: { kind: 'error', failure: { message: 'rate limited' } } },
  ]))

  const result = await answer(ctx, makeSlot(), 's1', '问一下', new AbortController().signal)

  assert.deepEqual(result, { kind: 'error', text: '旁问失败：rate limited' })
})

test('a finish chunk with reason aborted falls back to the reason kind', async () => {
  const session = makeSession(OPEN_EVENTS)
  const ctx = makeCtx(session, async () => streaming([
    { type: 'finish', reason: { kind: 'aborted' } },
  ]))

  const result = await answer(ctx, makeSlot(), 's1', '问一下', new AbortController().signal)

  assert.deepEqual(result, { kind: 'error', text: '旁问失败：aborted' })
})

test('a missing session returns an error result before touching anything else', async () => {
  const ctx = {
    sessions: { get: () => undefined },
    agents: { turnBoundaryOf: () => { throw new Error('must not ask for a boundary') } },
    llm: { prepareCall: () => { throw new Error('must not call the model') } },
  }

  const result = await answer(ctx, makeSlot(), 's1', '问题', new AbortController().signal)

  assert.deepEqual(result, { kind: 'error', text: '找不到这个会话' })
})

test('an idle session folds its last turn with open false', async () => {
  const events = [
    ev(6, 'user/message', { content: [{ type: 'text', text: '修测试' }] }),
    ev(10, 'turn/start', { turn: 1 }),
    ev(11, 'step/start', { turn: 1, step: 1 }),
    ev(12, 'tool/call', { callId: 'c1', name: 'Bash', arguments: 'npm test' }),
    ev(13, 'tool/result', { message: { toolCallId: 'c1', content: [{ type: 'text', text: 'ok' }] } }),
    ev(14, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
  ]
  const session = makeSession(events)
  let called = false
  const ctx = makeCtx(session, () => {
    called = true
    throw new Error('status-only question must not call the model')
  }, { openTurnStartSeq: null })

  const result = await answer(ctx, makeSlot(), 's1', '', new AbortController().signal)

  assert.equal(result.kind, 'success')
  assert.equal(result.text, renderStatus(foldLiveTurn(events, { turnStartSeq: 10, open: false })))
  assert.ok(result.text.startsWith('第 1 轮 · 已结束（已完成） · 已执行 1 步'))
  assert.ok(result.text.includes('最近工具：Bash ✓'))
  assert.ok(!result.text.includes('正在等待模型回复'))
  assert.equal(called, false)
  // The idle path reads the 400-event tail first, then the lookback window around the last turn start.
  assert.deepEqual(session.reads.map((args) => args[0]), [0, 2])
  assert.ok(session.reads.every((args) => args.length === 1))
})

test('an idle session with no turn at all reports that there is no turn, without calling the model', async () => {
  const events = [ev(1, 'session/start', {})]
  const session = makeSession(events)
  let called = false
  const ctx = makeCtx(session, () => {
    called = true
    throw new Error('must not call the model')
  }, { openTurnStartSeq: null })

  const result = await answer(ctx, makeSlot(), 's1', '现在在干嘛？', new AbortController().signal)

  assert.deepEqual(result, { kind: 'success', text: '当前没有进行中的轮次。' })
  assert.equal(called, false)
})

test('an aborted signal returns the cancelled result', async () => {
  const session = makeSession(OPEN_EVENTS)
  const controller = new AbortController()
  controller.abort()
  const ctx = makeCtx(session, async () => {
    throw new Error('aborted')
  })

  const result = await answer(ctx, makeSlot(), 's1', '问一下', controller.signal)

  assert.deepEqual(result, { kind: 'error', text: '旁问已取消' })
})

test('an aborted signal that arrives during streaming returns the cancelled result', async () => {
  const session = makeSession(OPEN_EVENTS)
  const controller = new AbortController()
  const ctx = makeCtx(session, async () => ({
    config: {},
    stream: () => (async function* () {
      yield { type: 'text-delta', index: 0, text: '写到一半' }
      controller.abort()
      yield { type: 'finish', reason: { kind: 'stop' } }
    })(),
  }))

  const result = await answer(ctx, makeSlot(), 's1', '问一下', controller.signal)

  assert.deepEqual(result, { kind: 'error', text: '旁问已取消' })
})

test('a model call that throws becomes an error result with its message', async () => {
  const session = makeSession(OPEN_EVENTS)
  const ctx = makeCtx(session, async () => {
    throw new Error('连接中断')
  })

  const result = await answer(ctx, makeSlot(), 's1', '问一下', new AbortController().signal)

  assert.deepEqual(result, { kind: 'error', text: '旁问失败：连接中断' })
})

test('a snapshot read that throws becomes a 旁问失败 result', async () => {
  const session = makeSession(OPEN_EVENTS)
  session.readEvents = async () => { throw new Error('日志读不出来') }
  const ctx = makeCtx(session, () => {
    throw new Error('must not call the model')
  })

  const result = await answer(ctx, makeSlot(), 's1', '问一下', new AbortController().signal)

  assert.deepEqual(result, { kind: 'error', text: '旁问失败：日志读不出来' })
})

test('a turn boundary that throws becomes a 旁问失败 result', async () => {
  const session = makeSession(OPEN_EVENTS)
  const ctx = makeCtx(session, () => {
    throw new Error('must not call the model')
  })
  ctx.agents = { turnBoundaryOf: () => { throw new Error('读不到边界') } }

  const result = await answer(ctx, makeSlot(), 's1', '', new AbortController().signal)

  assert.deepEqual(result, { kind: 'error', text: '旁问失败：读不到边界' })
})

test('a session without a model route returns the route error', async () => {
  const session = makeSession(OPEN_EVENTS, { header: null, requestContext: undefined })
  let called = false
  const ctx = makeCtx(session, () => {
    called = true
    throw new Error('must not call the model')
  })

  const result = await answer(ctx, makeSlot(), 's1', '问一下', new AbortController().signal)

  assert.deepEqual(result, { kind: 'error', text: '这个会话还没有可用的模型路由' })
  assert.equal(called, false)
})

test('the request context is the route fallback when there is no request header', async () => {
  const session = makeSession(OPEN_EVENTS, { header: null, requestContext: { provider: 'p2', model: 'm2' } })
  const seen = []
  const slot = {
    resolve: async (primary) => {
      seen.push(primary)
      return { route: { provider: 'aux', model: 'flash' }, configure: undefined }
    },
  }
  const ctx = makeCtx(session, async () => streaming([
    { type: 'text-delta', index: 0, text: '好的' },
    { type: 'finish', reason: { kind: 'stop' } },
  ]))

  const result = await answer(ctx, slot, 's1', '问一下', new AbortController().signal)

  assert.deepEqual(result, { kind: 'success', text: '好的' })
  assert.deepEqual(seen, [{ provider: 'p2', model: 'm2' }])
})

test('an empty model response returns the no-content error', async () => {
  const session = makeSession(OPEN_EVENTS)
  const ctx = makeCtx(session, async () => streaming([
    { type: 'text-delta', index: 0, text: '   ' },
    { type: 'finish', reason: { kind: 'stop' } },
  ]))

  const result = await answer(ctx, makeSlot(), 's1', '问一下', new AbortController().signal)

  assert.deepEqual(result, { kind: 'error', text: '模型没有返回内容' })
})
