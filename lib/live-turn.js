/**
 * @typedef {Object} ToolState
 * @property {string} callId
 * @property {string} name
 * @property {string} args
 * @property {'running' | 'done' | 'error'} status
 * @property {string} [result]
 */

/**
 * @typedef {Object} TodoState
 * @property {'pending' | 'in_progress' | 'completed'} status
 * @property {string} text
 */

/**
 * @typedef {Object} LiveTurn
 * @property {number | null} turn
 * @property {boolean} open
 * @property {string | null} endReason
 * @property {number} asOfSeq
 * @property {number} asOfTime
 * @property {string} request
 * @property {number} steps
 * @property {string} assistantText
 * @property {ToolState[]} tools
 * @property {TodoState[]} todos
 * @property {number} approvalsPending
 * @property {number} retries
 */

export const LIMITS = { request: 800, assistantText: 2000, args: 1500, result: 1500 }

// A long turn can hold dozens of tool calls; the side model only needs the recent ones.
const PROMPT_TOOLS = 12
const PROMPT_RESULTS = 6

const END_REASON_LABELS = {
  completed: '已完成',
  aborted: '已中止',
  blocked: '被拦截',
  error: '出错',
  'max-tokens': '超出长度上限',
  interrupted: '已中断',
  forked: '已分叉',
}

/** @returns {LiveTurn} */
export function emptyLiveTurn() {
  return {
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
  }
}

/**
 * @param {readonly any[]} events
 * @param {{ turnStartSeq: number, open: boolean }} options
 * @returns {LiveTurn}
 */
export function foldLiveTurn(events, { turnStartSeq, open }) {
  const start = events.find((event) => event.seq === turnStartSeq && event.type === 'turn/start')
  if (start === undefined) return emptyLiveTurn()

  const live = emptyLiveTurn()
  live.turn = start.data.turn
  live.open = open

  const asked = new Set()
  const decided = new Set()
  let previousRequest = ''
  let requestInTurn = false

  for (const event of events) {
    if (event.seq < turnStartSeq) {
      // DSH appends the user message around turn start, so the request may sit just before it.
      if (event.type === 'user/message') previousRequest = textOf(event.data.content)
      continue
    }

    live.asOfSeq = event.seq
    live.asOfTime = event.time

    switch (event.type) {
      case 'step/start':
        live.steps += 1
        break
      case 'user/message':
        live.request = textOf(event.data.content)
        requestInTurn = true
        break
      case 'assistant/message':
        live.assistantText = truncateTail(textOf(event.data.message.content), LIMITS.assistantText)
        break
      case 'assistant/attempt':
        live.retries += 1
        break
      case 'tool/call':
        live.tools.push({
          callId: event.data.callId,
          name: event.data.name,
          args: truncate(event.data.arguments, LIMITS.args),
          status: 'running',
        })
        break
      case 'tool/result': {
        const tool = live.tools.find((candidate) => candidate.callId === event.data.message.toolCallId)
        if (tool === undefined) break
        tool.status = event.data.error !== undefined || event.data.message.isError === true ? 'error' : 'done'
        tool.result = truncate(textOf(event.data.message.content), LIMITS.result)
        break
      }
      case 'todo/write':
        live.todos = event.data.todos.map((todo) => ({ status: todo.status, text: todo.content }))
        break
      case 'approval/asked':
        asked.add(event.data.id)
        break
      case 'approval/decided':
        decided.add(event.data.id)
        break
      case 'turn/end':
        live.endReason = event.data.reason?.kind ?? null
        break
    }
  }

  live.request = truncate(requestInTurn ? live.request : previousRequest, LIMITS.request)
  live.approvalsPending = [...asked].filter((id) => !decided.has(id)).length
  return live
}

/**
 * @param {LiveTurn} live
 * @returns {string}
 */
export function renderStatus(live) {
  if (live.turn === null) return '当前没有进行中的轮次。'

  const clock = new Date(live.asOfTime)
  const time = [clock.getHours(), clock.getMinutes(), clock.getSeconds()]
    .map((part) => String(part).padStart(2, '0'))
    .join(':')

  const phase = live.open
    ? '进行中'
    : `已结束${live.endReason === null ? '' : `（${END_REASON_LABELS[live.endReason] ?? live.endReason}）`}`
  const lines = [`第 ${live.turn} 轮 · ${phase} · 已执行 ${live.steps} 步 · 截至 ${time}`]

  if (live.request !== '') lines.push(`请求：${live.request}`)

  if (live.open) {
    const running = live.tools.filter((tool) => tool.status === 'running')
    if (running.length === 0) lines.push(live.approvalsPending > 0 ? '正在等待你批准' : '正在等待模型回复')
    for (const tool of running.slice(0, 3)) lines.push(`正在执行：${tool.name} ${tool.args}`)
  }

  const finished = live.tools.filter((tool) => tool.status !== 'running')
  if (finished.length > 0) {
    const recent = finished.slice(-5).map((tool) => `${tool.name} ${tool.status === 'error' ? '✗' : '✓'}`)
    lines.push(`最近工具：${recent.join(' · ')}`)
  }

  if (live.todos.length > 0) {
    const completed = live.todos.filter((todo) => todo.status === 'completed').length
    let line = `待办：${completed}/${live.todos.length} 完成`
    const doing = live.todos.filter((todo) => todo.status === 'in_progress').slice(0, 2)
    if (doing.length > 0) line += ` · 进行中：${doing.map((todo) => todo.text).join('；')}`
    lines.push(line)
  }

  if (live.approvalsPending > 0) lines.push(`等待你批准：${live.approvalsPending} 项`)

  if (live.assistantText !== '') {
    const tail = live.assistantText.replace(/\s*\n\s*/g, ' ').slice(-160)
    lines.push(`主任务刚说：${tail}`)
  }

  return lines.join('\n')
}

/**
 * @param {string} question
 * @param {LiveTurn} live
 * @returns {{ system: string, user: string }}
 */
export function buildPrompt(question, live) {
  const recent = live.tools.slice(-PROMPT_TOOLS)
  const snapshot = {
    ...live,
    toolCalls: live.tools.length,
    tools: recent.map((tool, index) => (index < recent.length - PROMPT_RESULTS ? { ...tool, result: undefined } : tool)),
  }
  return {
    system: '你是主任务的旁观者。用户在做一件主任务的同时向你提了一个旁问。下面给你的是主任务当前这一轮的实时快照，只读，可能在你回答时已经继续推进。请只依据快照回答，不要臆测快照里没有的事；快照没有覆盖的部分直接说不知道。不要复述无关内容。用与问题相同的语言回答，控制在 200 字以内。',
    user: `问题：${question}\n\n主任务实时快照（JSON）：\n${JSON.stringify(snapshot)}`,
  }
}

function textOf(content) {
  let text = ''
  for (const block of content ?? []) {
    if (block.type === 'text') text += block.text
  }
  return text
}

function truncate(text, limit) {
  return text.length <= limit ? text : text.slice(0, limit) + '…'
}

function truncateTail(text, limit) {
  return text.length <= limit ? text : '…' + text.slice(-limit)
}
