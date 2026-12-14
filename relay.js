// Never mutate the frozen loop request. Alternate calls use their own prepared config.
const key = m => JSON.stringify([m.provider, m.model])
const retryCodes = new Set(['INSUFFICIENT_BALANCE','INSUFFICIENT_QUOTA','RATE_LIMIT','RATE_LIMITED',
  'OVERLOADED','SERVICE_UNAVAILABLE','TIMEOUT','REQUEST_TIMEOUT','ETIMEDOUT','ECONNRESET',
  'NETWORK_ERROR','CONNECTION_ERROR','ECONNREFUSED','EAI_AGAIN','MODEL_NOT_FOUND','PROVIDER_NOT_FOUND'])

function transient(f) {
  if (!f || f.name === 'AbortError' || /ABORT|CANCEL|POLICY|SAFETY|CONTENT_FILTER|CONTEXT_LENGTH|PERMISSION/.test(f.code)) return false
  if ([401,403,451].includes(f.status)) return false
  return retryCodes.has(f.code) || [402,408,429].includes(f.status) || (f.status >= 500 && f.status <= 599)
    || /insufficient[ _-](?:balance|quota)|余额不足|用量上限/i.test(f.message ?? '')
}

function eligible(o, cfg, isLoop) {
  if (!cfg.enabled || !cfg.models.length || o.signal?.aborted) return false
  if (o.purpose === 'compaction') return cfg.compaction
  if (o.purpose || !isLoop(o)) return false
  return cfg.scope === 'all' || o.messages.findLast(m => m.role === 'user')?.source?.kind === 'schedule'
}

const terminal = (aborted = false) => ({type:'finish',reason:{kind:aborted?'aborted':'error',failure:{
  code:aborted?'ABORTED':'MODEL_RELAY_ERROR', message:aborted?'Cancelled':'Backup model unavailable'
}}})

export function createRelay({llm, getConfig, isLoop, record = () => {}}) {
  const nested = new WeakSet()
  async function backup(o, target) {
    const {reasoningEffort, maxTokens, temperature, stop, ...input} = o
    const prepared = await llm.prepareCall(target, o.signal)
    o.signal?.throwIfAborted()
    const request = Object.freeze({...input, ...prepared.config})
    nested.add(request)
    return prepared.stream(request)
  }
  return async function* relay(o, next) {
    const cfg = getConfig()
    if (nested.has(o) || !eligible(o, cfg, isLoop)) return yield* next()
    const seen = new Set([key(o)])
    const routes = [{provider:o.provider, model:o.model}]
    for (const route of cfg.models) {
      if (seen.has(key(route))) continue
      seen.add(key(route))
      routes.push({provider:route.provider, model:route.model})
    }
    if (routes.length === 1) return yield* next()
    for (const [i, target] of routes.entries()) {
      if (o.signal?.aborted) { yield terminal(true); return }
      // Changes during a call must not authorize new destinations.
      const live = getConfig()
      if (i && (!live.enabled || live.revision !== cfg.revision)) { yield terminal(); return }
      const note = result => record({...target, time:new Date().toISOString(), result})
      const retry = failure => i+1 < routes.length && !o.signal?.aborted && transient(failure)
      let emitted = false, switchRoute = false
      try {
        const stream = i === 0 ? next() : await backup(o, target)
        for await (const chunk of stream) {
          if (chunk.type === 'finish') {
            const failed = chunk.reason.kind === 'error'
            if (!emitted && failed && retry(chunk.reason.failure)) { switchRoute = true; break }
            if (i) note(failed ? '失败' : chunk.reason.kind === 'aborted' ? '取消' : '成功')
            // Replay envelopes belong to the actual provider, not the original session model.
            yield i ? {type:'finish',reason:chunk.reason} : chunk
            return
          }
          emitted = true // includes tool calls, reasoning, usage, even block-start
          yield chunk
        }
        if (!switchRoute) return
      } catch (error) {
        if (emitted || !retry(error)) {
          if (!i) throw error
          note('失败')
          yield terminal(o.signal?.aborted || error?.name === 'AbortError')
          return
        }
      }
      note('失败，切换下一项')
    }
  }
}
