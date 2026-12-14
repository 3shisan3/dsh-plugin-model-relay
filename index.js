import {isAgentLoopRequest} from '@deepseek-ai/dsh-llm'
import {createRelay} from './relay.js'
import {settings,endpoint} from './settings.js'

export const name = 'dsh-plugin-model-relay'
export const inject = ['llm','credentials']
export async function apply(ctx) {
  const state = await settings(ctx)
  ctx.on('llm/stream',createRelay({...state, llm:ctx.llm, isLoop:isAgentLoopRequest}))
  ctx.inject(['connection'],scope=>scope.effect(()=>scope.connection.fetch.register({
    path:'/api/model-relay', methods:['POST'], requestBody:'buffered', fetch:endpoint(state.manage)
  })))
}
