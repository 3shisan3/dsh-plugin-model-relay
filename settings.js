export const key = 'model-relay/settings'
export class InputError extends Error {}
const validId = s => typeof s === 'string' && s.length > 0 && s.length <= 256 && !/[\x00-\x1f]/.test(s)
export function validate(c) {
  if (!c || !Number.isSafeInteger(c.revision) || c.revision < 0 || typeof c.enabled !== 'boolean' ||
      !['all','schedule'].includes(c.scope) || typeof c.compaction !== 'boolean' || !Array.isArray(c.models) ||
      c.models.length > 8 || (c.enabled && !c.models.length)) throw new InputError('请检查范围并选择 1–8 个备用模型。')
  const models = c.models.map(m => {
    if (!validId(m?.provider) || !validId(m?.model)) throw new InputError('无效的模型。')
    return {provider:m.provider, model:m.model}
  })
  if (new Set(models.map(m=>JSON.stringify(m))).size !== models.length) throw new InputError('请移除重复项。')
  const {revision, enabled, scope, compaction} = c
  return {revision, enabled, scope, compaction, models}
}
function decode(record) {
  if (record === undefined) return {revision:0, enabled:false, scope:'schedule', compaction:false, models:[]}
  return validate(record?.kind === 'grant' ? record.payload : null)
}
async function catalog(llm) {
  const rows = await Promise.allSettled(llm.listProviders().map(async ({id}) => {
    let timer
    try {
      const timeout = new Promise((_,reject) => { timer = setTimeout(reject, 4500) })
      const models = await Promise.race([llm.listModels(id), timeout])
      return models.filter(m=>validId(m.id)).map(m=>({provider:id,model:m.id}))
    } finally { clearTimeout(timer) }
  }))
  return rows.flatMap(r=>r.status==='fulfilled'?r.value:[])
}
export async function settings({llm, credentials}) {
  let config = decode(await credentials.readRecord(key))
  const events = []
  async function manage(cmd) {
    if (!['list','save'].includes(cmd?.action)) throw new InputError('无效操作。')
    const available = await catalog(llm)
    if (cmd.action === 'save') {
      const next = validate(cmd.config)
      if (next.enabled && next.models.some(m=>!available.some(a=>a.provider===m.provider && a.model===m.model)))
        throw new InputError('有备用模型未加载，请刷新或移除。')
      await credentials.modifyRecord(key, async old => {
        if (decode(old).revision !== next.revision) throw new InputError('配置已变化，请刷新。')
        next.revision++
        return {kind:'grant',payload:next}
      })
      config = next
    }
    return {config, catalog:available, events:events.slice()}
  }
  return {manage, getConfig:()=>config, record(event) {events.unshift(event); if (events.length>24) events.pop()}}
}

export function endpoint(manage) {
  return async req => {
    const send = (data,status=200) => Response.json(data,{status,headers:{'cache-control':'no-store'}})
    if (req.headers.get('x-model-relay') !== '1' || !req.headers.get('content-type')?.startsWith('application/json') ||
        ![null,'same-origin'].includes(req.headers.get('sec-fetch-site'))) return send({error:'无效来源。'},403)
    try {
      const bytes = await req.arrayBuffer()
      if (bytes.byteLength > 16384) return send({error:'内容过长。'},413)
      return send(await manage(JSON.parse(new TextDecoder().decode(bytes))))
    } catch (err) {
      if (err instanceof InputError) return send({error:err.message},400)
      return send({error:'无法读写配置，请检查插件。'},500)
    }
  }
}
