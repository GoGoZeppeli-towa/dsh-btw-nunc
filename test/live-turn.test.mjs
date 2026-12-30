import test from 'node:test'
import assert from 'node:assert/strict'
import { LIMITS, buildPrompt, emptyLiveTurn, foldLiveTurn, renderStatus } from '../lib/live-turn.js'

const ev = (seq, type, data, time = seq) => ({ seq, type, time, data })

const at = new Date(2026, 0, 2, 3, 4, 5).getTime()

function clock(ms) {
  const date = new Date(ms)
  return [date.getHours(), date.getMinutes(), date.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')
}

test('emptyLiveTurn is the all-zero snapshot', () => {
  assert.deepEqual(emptyLiveTurn(), {
    turn: null,
    open: false,
    endReason: null,
    asOfSeq: 0,
    asOfTime: 0,
    request: '',
    steps: 0,
    assistantText: '',
    tools: [],
    todos: [],
    approvalsPending: 0,
    retries: 0,
  })
})

test('folds an open turn: steps, assistant text, and a finished tool call', () => {
  const events = [
    ev(8, 'user/message', { content: [{ type: 'text', text: '上一轮的请求' }] }),
    ev(10, 'turn/start', { turn: 2 }),
    ev(11, 'user/message', { content: [{ type: 'text', text: '帮我看下测试为什么挂了' }] }),
    ev(12, 'step/start', { turn: 2, step: 1 }),
    ev(13, 'assistant/message', {
      turn: 2,
      step: 1,
      message: {
        content: [
          { type: 'reasoning', text: '先读文件' },
          { type: 'text', text: '我先看测试文件。' },
          { type: 'tool-call', toolCallId: 'c1', name: 'read_file', arguments: '{}' },
        ],
      },
    }),
    ev(14, 'tool/call', { turn: 2, step: 1, callId: 'c1', name: 'read_file', arguments: '{"path":"test/a.test.mjs"}' }),
    ev(15, 'tool/result', {
      turn: 2,
      step: 1,
      message: {
        toolCallId: 'c1',
        content: [
          { type: 'text', text: 'assert failed: ' },
          { type: 'text', text: 'expected 1 to equal 2' },
          { type: 'reasoning', text: '不算' },
        ],
      },
    }),
    ev(16, 'step/start', { turn: 2, step: 2 }),
  ]

  const live = foldLiveTurn(events, { turnStartSeq: 10, open: true })

  assert.equal(live.turn, 2)
  assert.equal(live.open, true)
  assert.equal(live.endReason, null)
  assert.equal(live.request, '帮我看下测试为什么挂了')
  assert.equal(live.steps, 2)
  assert.equal(live.assistantText, '我先看测试文件。')
  assert.equal(live.tools.length, 1)
  assert.deepEqual(live.tools[0], {
    callId: 'c1',
    name: 'read_file',
    args: '{"path":"test/a.test.mjs"}',
    status: 'done',
    result: 'assert failed: expected 1 to equal 2',
  })
  assert.equal(live.retries, 0)
  assert.equal(live.approvalsPending, 0)
  assert.equal(live.asOfSeq, 16)
  assert.equal(live.asOfTime, 16)
})

test('a tool call with no result stays running and has no result key', () => {
  const live = foldLiveTurn([
    ev(10, 'turn/start', { turn: 1 }),
    ev(11, 'tool/call', { callId: 'c1', name: 'Bash', arguments: 'npm test' }),
  ], { turnStartSeq: 10, open: true })

  assert.equal(live.tools.length, 1)
  assert.deepEqual(live.tools[0], { callId: 'c1', name: 'Bash', args: 'npm test', status: 'running' })
  assert.equal('result' in live.tools[0], false)
})

test('a tool result with error, or an isError message, marks the call as error', () => {
  const live = foldLiveTurn([
    ev(10, 'turn/start', { turn: 1 }),
    ev(11, 'tool/call', { callId: 'c1', name: 'Bash', arguments: 'npm test' }),
    ev(12, 'tool/call', { callId: 'c2', name: 'Bash', arguments: 'npm run check' }),
    ev(13, 'tool/result', {
      message: { toolCallId: 'c1', content: [{ type: 'text', text: 'exit 1' }] },
      error: { message: 'boom' },
    }),
    ev(14, 'tool/result', {
      message: { toolCallId: 'c2', isError: true, content: [{ type: 'text', text: 'bad syntax' }] },
    }),
    ev(15, 'tool/result', { message: { toolCallId: 'ghost', content: [{ type: 'text', text: 'ignored' }] } }),
  ], { turnStartSeq: 10, open: true })

  assert.equal(live.tools.length, 2)
  assert.equal(live.tools[0].status, 'error')
  assert.equal(live.tools[0].result, 'exit 1')
  assert.equal(live.tools[1].status, 'error')
  assert.equal(live.tools[1].result, 'bad syntax')
})

test('request falls back to the last user message before the turn; other pre-turn events are ignored', () => {
  const events = [
    ev(3, 'user/message', { content: [{ type: 'text', text: '更早的请求' }] }),
    ev(4, 'turn/start', { turn: 1 }),
    ev(5, 'step/start', { turn: 1, step: 1 }),
    ev(6, 'turn/end', { turn: 1, reason: { kind: 'completed' } }),
    ev(7, 'user/message', { content: [{ type: 'text', text: '旧请求' }] }),
    ev(8, 'tool/call', { callId: 'old', name: 'Bash', arguments: 'legacy' }),
    ev(9, 'assistant/message', { message: { content: [{ type: 'text', text: '旧回复' }] } }),
    ev(10, 'turn/start', { turn: 2 }),
  ]

  const live = foldLiveTurn(events, { turnStartSeq: 10, open: true })

  assert.equal(live.turn, 2)
  assert.equal(live.request, '旧请求')
  assert.equal(live.steps, 0)
  assert.deepEqual(live.tools, [])
  assert.equal(live.assistantText, '')
  assert.equal(live.endReason, null)
  assert.equal(live.asOfSeq, 10)
})

test('a user message inside the turn wins over the pre-turn fallback', () => {
  const live = foldLiveTurn([
    ev(7, 'user/message', { content: [{ type: 'text', text: '旧请求' }] }),
    ev(10, 'turn/start', { turn: 2 }),
    ev(11, 'user/message', { content: [{ type: 'text', text: '新请求' }] }),
    ev(12, 'user/message', { content: [{ type: 'text', text: '更新的请求' }] }),
  ], { turnStartSeq: 10, open: true })

  assert.equal(live.request, '更新的请求')
})

test('the latest todo/write snapshot wins and maps to status and text', () => {
  const live = foldLiveTurn([
    ev(10, 'turn/start', { turn: 4 }),
    ev(11, 'todo/write', {
      todos: [
        { content: '读代码', status: 'completed' },
        { content: '写测试', status: 'in_progress' },
      ],
    }),
    ev(12, 'todo/write', {
      todos: [
        { content: '读代码', status: 'completed' },
        { content: '写测试', status: 'in_progress' },
        { content: '跑测试', status: 'pending' },
      ],
    }),
  ], { turnStartSeq: 10, open: true })

  assert.deepEqual(live.todos, [
    { status: 'completed', text: '读代码' },
    { status: 'in_progress', text: '写测试' },
    { status: 'pending', text: '跑测试' },
  ])
})

test('approvalsPending counts distinct in-turn asked ids without a decided event', () => {
  const events = [
    ev(5, 'approval/asked', { id: 'old', toolName: 'Bash' }),
    ev(9, 'approval/decided', { id: 'old', outcome: 'denied' }),
    ev(10, 'turn/start', { turn: 1 }),
    ev(11, 'approval/asked', { id: 'a', toolName: 'Bash' }),
    ev(12, 'approval/decided', { id: 'a', outcome: 'approved' }),
    ev(13, 'approval/asked', { id: 'b', toolName: 'Write' }),
    ev(14, 'approval/asked', { id: 'b', toolName: 'Write' }),
    ev(15, 'approval/decided', { id: 'never-asked', outcome: 'approved' }),
  ]

  const pending = foldLiveTurn(events, { turnStartSeq: 10, open: true })
  assert.equal(pending.approvalsPending, 1)

  const settled = foldLiveTurn(
    [...events, ev(16, 'approval/decided', { id: 'b', outcome: 'approved' })],
    { turnStartSeq: 10, open: true },
  )
  assert.equal(settled.approvalsPending, 0)
})

test('retries counts assistant/attempt events', () => {
  const live = foldLiveTurn([
    ev(10, 'turn/start', { turn: 1 }),
    ev(11, 'assistant/attempt', { turn: 1, step: 1, stream: 1 }),
    ev(12, 'assistant/attempt', { turn: 1, step: 1, stream: 2 }),
    ev(13, 'assistant/message', { message: { content: [{ type: 'text', text: '好了' }] } }),
  ], { turnStartSeq: 10, open: true })

  assert.equal(live.retries, 2)
})

test('a closed turn takes endReason from turn/end; unknown events change nothing but advance asOf', () => {
  const events = [
    ev(10, 'turn/start', { turn: 5 }, 1000),
    ev(11, 'step/start', { turn: 5, step: 1 }, 1100),
    ev(20, 'some/future-event', { anything: true }, 5000),
    ev(21, 'turn/end', { turn: 5, reason: { kind: 'max-tokens' } }, 6000),
    ev(25, 'another/unknown', {}, 6500),
  ]

  const live = foldLiveTurn(events, { turnStartSeq: 10, open: false })

  assert.equal(live.open, false)
  assert.equal(live.endReason, 'max-tokens')
  assert.equal(live.steps, 1)
  assert.equal(live.asOfSeq, 25)
  assert.equal(live.asOfTime, 6500)
})

test('a window without the turn/start at turnStartSeq folds to the empty turn', () => {
  const events = [
    ev(9, 'user/message', { content: [{ type: 'text', text: '还没开始' }] }),
    ev(10, 'step/start', { turn: 1, step: 1 }),
  ]

  assert.deepEqual(foldLiveTurn(events, { turnStartSeq: 12, open: true }), emptyLiveTurn())
})

test('long args, results, and request keep their head; long assistantText keeps its tail', () => {
  const longRequest = 'q'.repeat(LIMITS.request + 20)
  const longArgs = 'a'.repeat(LIMITS.args + 20)
  const longResult = 'r'.repeat(LIMITS.result + 20)
  const spoken = 'HEAD' + '想'.repeat(LIMITS.assistantText) + '最新的结论'

  const live = foldLiveTurn([
    ev(10, 'turn/start', { turn: 1 }),
    ev(11, 'user/message', { content: [{ type: 'text', text: longRequest }] }),
    ev(12, 'assistant/message', { message: { content: [{ type: 'text', text: spoken }] } }),
    ev(13, 'tool/call', { callId: 'c1', name: 'Bash', arguments: longArgs }),
    ev(14, 'tool/result', { message: { toolCallId: 'c1', content: [{ type: 'text', text: longResult }] } }),
  ], { turnStartSeq: 10, open: true })

  assert.equal(live.request, longRequest.slice(0, LIMITS.request) + '…')
  assert.equal(live.request.length, LIMITS.request + 1)
  assert.equal(live.assistantText, '…' + spoken.slice(-LIMITS.assistantText))
  assert.ok(live.assistantText.endsWith('最新的结论'))
  assert.ok(!live.assistantText.includes('HEAD'))
  assert.equal(live.tools[0].args, longArgs.slice(0, LIMITS.args) + '…')
  assert.equal(live.tools[0].result, longResult.slice(0, LIMITS.result) + '…')
})

test('text exactly at a limit is not truncated', () => {
  const exactRequest = 'q'.repeat(LIMITS.request)
  const exactArgs = 'a'.repeat(LIMITS.args)
  const exactResult = 'r'.repeat(LIMITS.result)
  const exactSpoken = '想'.repeat(LIMITS.assistantText)

  const live = foldLiveTurn([
    ev(10, 'turn/start', { turn: 1 }),
    ev(11, 'user/message', { content: [{ type: 'text', text: exactRequest }] }),
    ev(12, 'assistant/message', { message: { content: [{ type: 'text', text: exactSpoken }] } }),
    ev(13, 'tool/call', { callId: 'c1', name: 'Bash', arguments: exactArgs }),
    ev(14, 'tool/result', { message: { toolCallId: 'c1', content: [{ type: 'text', text: exactResult }] } }),
  ], { turnStartSeq: 10, open: true })

  assert.equal(live.request, exactRequest)
  assert.equal(live.assistantText, exactSpoken)
  assert.equal(live.tools[0].args, exactArgs)
  assert.equal(live.tools[0].result, exactResult)
})

test('renderStatus: an empty turn says there is no turn in progress', () => {
  assert.equal(renderStatus(emptyLiveTurn()), '当前没有进行中的轮次。')
})

test('renderStatus: a running turn with a running tool mentions the tool and 进行中', () => {
  const live = foldLiveTurn([
    ev(10, 'turn/start', { turn: 3 }, at),
    ev(11, 'user/message', { content: [{ type: 'text', text: '跑一下测试' }] }, at),
    ev(12, 'step/start', { turn: 3, step: 1 }, at),
    ev(13, 'tool/call', { callId: 'c1', name: 'Bash', arguments: 'npm test' }, at),
  ], { turnStartSeq: 10, open: true })

  const lines = renderStatus(live).split('\n')

  assert.equal(lines[0], `第 3 轮 · 进行中 · 已执行 1 步 · 截至 ${clock(at)}`)
  assert.equal(lines[1], '请求：跑一下测试')
  assert.equal(lines[2], '正在执行：Bash npm test')
  assert.equal(lines.length, 3)
  assert.ok(lines[0].includes('进行中'))
  assert.ok(lines[2].includes('Bash'))
})

test('renderStatus: waiting, recent tools, todos, approvals, and the assistant tail', () => {
  const live = {
    ...emptyLiveTurn(),
    turn: 7,
    open: true,
    asOfTime: at,
    steps: 4,
    request: '整理 README',
    assistantText: '第一行\n\n第二行\n第三行',
    tools: [
      { callId: '1', name: 'Read', args: 'a', status: 'done', result: 'ok' },
      { callId: '2', name: 'Bash', args: 'b', status: 'error', result: 'bad' },
    ],
    todos: [
      { status: 'completed', text: '读代码' },
      { status: 'in_progress', text: '写文档' },
      { status: 'in_progress', text: '补测试' },
      { status: 'pending', text: '提交' },
    ],
    approvalsPending: 2,
  }

  const lines = renderStatus(live).split('\n')

  assert.equal(lines[0], `第 7 轮 · 进行中 · 已执行 4 步 · 截至 ${clock(at)}`)
  assert.equal(lines[1], '请求：整理 README')
  assert.equal(lines[2], '正在等待你批准')
  assert.equal(lines[3], '最近工具：Read ✓ · Bash ✗')
  assert.equal(lines[4], '待办：1/4 完成 · 进行中：写文档；补测试')
  assert.equal(lines[5], '等待你批准：2 项')
  assert.equal(lines[6], '主任务刚说：第一行 第二行 第三行')
  assert.equal(lines.length, 7)
})

test('renderStatus caps running tools at 3, finished tools at 5, in-progress todos at 2, and the tail at 160 chars', () => {
  const tools = [
    ...[0, 1, 2, 3].map((i) => ({ callId: `r${i}`, name: `Run${i}`, args: `arg${i}`, status: 'running' })),
    ...[0, 1, 2, 3, 4, 5].map((i) => ({ callId: `d${i}`, name: `Done${i}`, args: '', status: 'done', result: 'r' })),
  ]
  const todos = [
    { status: 'in_progress', text: '甲' },
    { status: 'in_progress', text: '乙' },
    { status: 'in_progress', text: '丙' },
  ]
  const spoken = '开头' + 'x'.repeat(200) + '\n结尾'
  const live = { ...emptyLiveTurn(), turn: 1, open: true, asOfTime: at, tools, todos, assistantText: spoken }

  const text = renderStatus(live)

  assert.deepEqual(
    text.split('\n').filter((line) => line.startsWith('正在执行：')),
    ['正在执行：Run0 arg0', '正在执行：Run1 arg1', '正在执行：Run2 arg2'],
  )
  assert.ok(text.includes('最近工具：Done1 ✓ · Done2 ✓ · Done3 ✓ · Done4 ✓ · Done5 ✓'))
  assert.ok(text.includes('待办：0/3 完成 · 进行中：甲；乙'))
  assert.ok(!text.includes('丙'))
  assert.ok(text.includes('主任务刚说：' + spoken.replace(/\n/g, ' ').slice(-160)))
  assert.ok(!text.includes('主任务刚说：' + spoken.replace(/\n/g, ' ')))
})

test('renderStatus maps known end reasons, prints unknown kinds as is, and hides live lines when closed', () => {
  const labels = {
    completed: '已完成',
    aborted: '已中止',
    blocked: '被拦截',
    error: '出错',
    'max-tokens': '超出长度上限',
    interrupted: '已中断',
    forked: '已分叉',
  }

  for (const [kind, label] of Object.entries(labels)) {
    const live = { ...emptyLiveTurn(), turn: 2, open: false, endReason: kind, asOfTime: at, steps: 1 }
    const lines = renderStatus(live).split('\n')
    assert.equal(lines[0], `第 2 轮 · 已结束（${label}） · 已执行 1 步 · 截至 ${clock(at)}`, kind)
    assert.ok(!lines.includes('正在等待模型回复'), kind)
  }

  const unknown = { ...emptyLiveTurn(), turn: 2, open: false, endReason: 'weird-kind', asOfTime: at }
  assert.ok(renderStatus(unknown).startsWith('第 2 轮 · 已结束（weird-kind）'))

  const closedWithoutReason = { ...emptyLiveTurn(), turn: 2, open: false, endReason: null, asOfTime: at }
  assert.ok(renderStatus(closedWithoutReason).startsWith('第 2 轮 · 已结束 · '))

  const closedWithTool = {
    ...emptyLiveTurn(),
    turn: 2,
    open: false,
    endReason: 'completed',
    asOfTime: at,
    tools: [{ callId: 'c1', name: 'Bash', args: 'npm test', status: 'running' }],
  }
  assert.ok(!renderStatus(closedWithTool).includes('正在执行：'))
  assert.ok(!renderStatus(closedWithTool).includes('正在等待模型回复'))
})

test('buildPrompt puts the question and the snapshot JSON in the user message', () => {
  const live = foldLiveTurn([
    ev(10, 'turn/start', { turn: 1 }),
    ev(11, 'step/start', { turn: 1, step: 1 }),
  ], { turnStartSeq: 10, open: true })

  const prompt = buildPrompt('现在做到哪了？', live)

  assert.equal(
    prompt.system,
    '你是主任务的旁观者。用户在做一件主任务的同时向你提了一个旁问。下面给你的是主任务当前这一轮的实时快照，只读，可能在你回答时已经继续推进。请只依据快照回答，不要臆测快照里没有的事；快照没有覆盖的部分直接说不知道。不要复述无关内容。用与问题相同的语言回答，控制在 200 字以内。',
  )
  assert.equal(prompt.user, `问题：现在做到哪了？\n\n主任务实时快照（JSON）：\n${JSON.stringify({ ...live, toolCalls: 0 })}`)
})

test('buildPrompt keeps the last 12 tools, their last 6 results, and the total call count', () => {
  const tools = Array.from({ length: 20 }, (_, i) => ({
    callId: `c${i}`,
    name: `Tool${i}`,
    args: `arg${i}`,
    status: 'done',
    result: `result${i}`,
  }))
  const live = { ...emptyLiveTurn(), turn: 1, open: true, tools }

  const snapshot = JSON.parse(buildPrompt('现在做到哪了？', live).user.split('\n').slice(3).join('\n'))

  assert.equal(snapshot.toolCalls, 20)
  assert.deepEqual(snapshot.tools.map((tool) => tool.callId), tools.slice(-12).map((tool) => tool.callId))
  assert.deepEqual(snapshot.tools.filter((tool) => 'result' in tool).map((tool) => tool.result), ['result14', 'result15', 'result16', 'result17', 'result18', 'result19'])
  assert.deepEqual(snapshot.tools.slice(0, 6).map((tool) => tool.name), tools.slice(8, 14).map((tool) => tool.name))
})
