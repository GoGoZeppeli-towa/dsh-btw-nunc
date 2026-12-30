import { AuxiliaryModel } from '@deepseek-ai/dsh-auxiliary-model'
import z from '@deepseek-ai/schemastery'
import { answer } from './lib/answer.js'

export const name = 'dsh-btw-nunc'
export const inject = ['commands', 'agents', 'sessions', 'llm']
export const Config = z.object({
  showButton: z.boolean().default(true).volatile().description('在输入框右下角显示「旁问」按钮；关掉后只能用 /btw'),
})

export function apply(ctx) {
  const slot = AuxiliaryModel.bindSlot(ctx, {
    id: 'btw',
    label: { en: 'Side question (btw)', 'zh-CN': '旁问（btw）' },
    notice: 'sessionLog',
    defaultModel: 'auxiliary',
    defaultEffort: 'lowest',
  })
  ctx.effect(() => ctx.commands.register({
    name: 'btw',
    description: '围观主任务：回答「现在做到哪了」，不影响主任务',
    input: { hint: '想问主任务什么？留空直接看进度' },
    handler: ({ agent, rawInput, signal }) => answer(ctx, slot, agent.id, rawInput.trim(), signal),
  }))
}
