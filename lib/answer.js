import { buildPrompt, emptyLiveTurn, foldLiveTurn, renderStatus } from './live-turn.js'

const IDLE_TAIL = 400
const LOOKBACK = 8

/**
 * @typedef {{ kind: 'success' | 'error', text: string }} CommandResult
 */

/**
 * @param {any} ctx
 * @param {any} slot
 * @param {string} sessionId
 * @param {string} question
 * @param {AbortSignal} signal
 * @returns {Promise<CommandResult>}
 */
export async function answer(ctx, slot, sessionId, question, signal) {
  try {
    const session = ctx.sessions.get(sessionId)
    if (session === undefined) return { kind: 'error', text: '找不到这个会话' }

    const boundary = ctx.agents.turnBoundaryOf(session)
    const open = boundary.openTurnStartSeq !== null
    let start = boundary.openTurnStartSeq

    if (start === null) {
      const tail = await session.readEvents(Math.max(0, session.seq - IDLE_TAIL))
      const lastTurnStart = tail.findLast((event) => event.type === 'turn/start')
      if (lastTurnStart === undefined) return { kind: 'success', text: renderStatus(emptyLiveTurn()) }
      start = lastTurnStart.seq
    }

    const events = await session.readEvents(Math.max(0, start - LOOKBACK))
    const live = foldLiveTurn(events, { turnStartSeq: start, open })

    if (question === '') return { kind: 'success', text: renderStatus(live) }

    const primary = session.requestHeader()?.config ?? session.requestContext()
    if (primary === undefined) return { kind: 'error', text: '这个会话还没有可用的模型路由' }

    const { route, configure } = await slot.resolve({ provider: primary.provider, model: primary.model }, signal)
    const prepared = await ctx.llm.prepareCall({ provider: route.provider, model: route.model, maxTokens: 800 }, signal, configure)
    const { system, user } = buildPrompt(question, live)

    let text = ''
    for await (const chunk of prepared.stream({
      ...prepared.config,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
      signal,
    })) {
      if (chunk.type === 'text-delta') text += chunk.text
      else if (chunk.type === 'finish' && (chunk.reason.kind === 'error' || chunk.reason.kind === 'aborted')) {
        return { kind: 'error', text: `旁问失败：${chunk.reason.failure?.message ?? chunk.reason.kind}` }
      }
    }

    if (signal.aborted) return { kind: 'error', text: '旁问已取消' }
    if (text.trim() === '') return { kind: 'error', text: '模型没有返回内容' }
    return { kind: 'success', text: text.trim() }
  } catch (error) {
    if (signal.aborted) return { kind: 'error', text: '旁问已取消' }
    return { kind: 'error', text: '旁问失败：' + (error instanceof Error ? error.message : String(error)) }
  }
}
