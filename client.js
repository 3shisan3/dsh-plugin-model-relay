// DSH Web client plugin: dsh-plugin-model-relay (zero-dependency native JS)
window.__ModuleLoader__.load({
  id: 'dsh-plugin-model-relay',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const API_PATH = '/api/model-relay'
    const REQUEST_TIMEOUT_MS = 15000
    const MAX_MODELS = 8

    const EMPTY_CONFIG = Object.freeze({
      revision: 0,
      enabled: false,
      scope: 'schedule',
      compaction: false,
      models: [],
    })

    function modelKey(item) {
      return `${item.provider}\0${item.model}`
    }

    function modelLabel(item) {
      if (item.provider && item.model) return `${item.provider} / ${item.model}`
      return item.provider || item.model || '—'
    }

    function isModelRef(item) {
      return Boolean(
        item &&
        typeof item === 'object' &&
        typeof item.provider === 'string' &&
        typeof item.model === 'string'
      )
    }

    function normalizeModels(list, limit) {
      if (!Array.isArray(list)) return []
      const seen = new Set()
      const result = []
      for (const item of list) {
        if (!isModelRef(item)) continue
        const provider = item.provider.trim()
        const model = item.model.trim()
        if (!provider || !model) continue
        const ref = { provider, model }
        const key = modelKey(ref)
        if (seen.has(key)) continue
        seen.add(key)
        result.push(ref)
        if (limit && result.length >= limit) break
      }
      return result
    }

    function normalizeConfig(raw) {
      const cfg = raw && typeof raw === 'object' ? raw : EMPTY_CONFIG
      return {
        revision: typeof cfg.revision === 'number' && Number.isFinite(cfg.revision) ? cfg.revision : 0,
        enabled: Boolean(cfg.enabled),
        scope: cfg.scope === 'all' ? 'all' : 'schedule',
        compaction: Boolean(cfg.compaction),
        models: normalizeModels(cfg.models, MAX_MODELS),
      }
    }

    function isValidResponse(data) {
      if (!data || typeof data !== 'object') return false
      const { config, catalog, events } = data
      if (!config || typeof config !== 'object') return false
      if (typeof config.revision !== 'number' || !Number.isFinite(config.revision)) return false
      if (typeof config.enabled !== 'boolean') return false
      if (config.scope !== 'schedule' && config.scope !== 'all') return false
      if (typeof config.compaction !== 'boolean') return false
      if (!Array.isArray(config.models) || !config.models.every(isModelRef)) return false
      if (!Array.isArray(catalog) || !catalog.every(isModelRef)) return false
      if (!Array.isArray(events)) return false
      return events.every(
        (ev) =>
          ev &&
          typeof ev === 'object' &&
          typeof ev.time === 'string' &&
          typeof ev.provider === 'string' &&
          typeof ev.model === 'string' &&
          typeof ev.result === 'string'
      )
    }

    function isSameConfig(a, b) {
      if (!a || !b) return false
      if (
        a.enabled !== b.enabled ||
        a.scope !== b.scope ||
        a.compaction !== b.compaction ||
        a.models.length !== b.models.length
      ) {
        return false
      }
      for (let i = 0; i < a.models.length; i++) {
        if (a.models[i].provider !== b.models[i].provider || a.models[i].model !== b.models[i].model) {
          return false
        }
      }
      return true
    }

    function formatTime(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return iso || '—'
      const pad = (n) => String(n).padStart(2, '0')
      return (
        `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
        `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
      )
    }

    function matchesQuery(query, item) {
      const trimmed = query.trim().toLowerCase()
      if (!trimmed) return true
      const text = `${item.provider} ${item.model}`.toLowerCase()
      return trimmed.split(/\s+/).every((part) => text.includes(part))
    }

    async function requestRelay(payload) {
      const init = {
        method: 'POST',
        credentials: 'same-origin',
        redirect: 'error',
        cache: 'no-store',
        headers: {
          'content-type': 'application/json',
          'x-model-relay': '1',
        },
        body: JSON.stringify(payload),
      }
      if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
        init.signal = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      }
      const res = await fetch(API_PATH, init)
      const data = await res.json().catch(() => null)
      if (!res.ok || !isValidResponse(data)) {
        const message =
          data && typeof data.error === 'string' && data.error.trim()
            ? data.error.trim()
            : '无法访问模型接力设置，请刷新页面或检查权限。'
        throw new Error(message)
      }
      return {
        config: normalizeConfig(data.config),
        catalog: normalizeModels(data.catalog),
        events: data.events,
      }
    }

    const ICON_PATHS = {
      up: 'M12 19V5M5 12l7-7 7 7',
      down: 'M12 5v14M19 12l-7 7-7-7',
      plus: 'M4 12h16M12 4v16',
      remove: 'M6 6l12 12M18 6 6 18',
      refresh: 'M20 10a8 8 0 1 0-1 7M20 4v6h-6',
      warn: 'M12 9v4M12 17h.01M10.3 3.8 1.8 18.5A2 2 0 0 0 3.5 21.5h17a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0Z',
    }

    function Icon({ name }) {
      return h(
        'svg',
        {
          width: 15,
          height: 15,
          viewBox: '0 0 24 24',
          fill: 'none',
          'aria-hidden': 'true',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        },
        h('path', { d: ICON_PATHS[name] })
      )
    }

    function Switch({ checked, onChange, disabled, label }) {
      return h(
        'button',
        {
          type: 'button',
          role: 'switch',
          className: 'mrl-switch',
          'aria-checked': Boolean(checked),
          'aria-label': label,
          disabled,
          onClick: () => onChange(!checked),
        },
        h('span', { className: 'mrl-switch-thumb', 'aria-hidden': 'true' })
      )
    }

    function RelaySettings() {
      const [serverData, setServerData] = React.useState(null)
      const [draft, setDraft] = React.useState(null)
      const [query, setQuery] = React.useState('')
      const [selectedKey, setSelectedKey] = React.useState('')
      const [busy, setBusy] = React.useState(true)
      const [busyAction, setBusyAction] = React.useState('load')
      const [error, setError] = React.useState('')
      const [status, setStatus] = React.useState('')

      const activeRef = React.useRef(false)
      const mountedRef = React.useRef(false)

      const run = React.useCallback(async (payload, actionName, successMessage) => {
        if (activeRef.current) return
        activeRef.current = true
        setBusy(true)
        setBusyAction(actionName)
        setError('')
        setStatus('')
        try {
          const next = await requestRelay(payload)
          if (!mountedRef.current) return
          setServerData(next)
          setDraft(next.config)
          setStatus(typeof successMessage === 'function' ? successMessage(next) : successMessage || '')
        } catch (cause) {
          if (!mountedRef.current) return
          setError(cause && cause.message ? cause.message : '操作失败，请重试。')
        } finally {
          activeRef.current = false
          if (mountedRef.current) {
            setBusy(false)
            setBusyAction('')
          }
        }
      }, [])

      const handleRefresh = React.useCallback(() => {
        run({ action: 'list' }, 'refresh', '已刷新最新配置与切换记录。')
      }, [run])

      React.useEffect(() => {
        mountedRef.current = true
        run({ action: 'list' }, 'load', '')
        return () => {
          mountedRef.current = false
        }
      }, [run])

      const catalog = serverData ? serverData.catalog : []
      const events = serverData ? serverData.events : []
      const savedConfig = serverData ? serverData.config : null
      const dirty = Boolean(draft && savedConfig && !isSameConfig(draft, savedConfig))

      const catalogSet = React.useMemo(() => new Set(catalog.map(modelKey)), [catalog])
      const selectedSet = React.useMemo(
        () => new Set((draft ? draft.models : []).map(modelKey)),
        [draft]
      )
      const availableCatalog = React.useMemo(
        () => catalog.filter((item) => !selectedSet.has(modelKey(item))),
        [catalog, selectedSet]
      )
      const filteredAvailable = React.useMemo(
        () => availableCatalog.filter((item) => matchesQuery(query, item)),
        [availableCatalog, query]
      )

      const effectiveKey = React.useMemo(() => {
        if (filteredAvailable.some((item) => modelKey(item) === selectedKey)) {
          return selectedKey
        }
        return filteredAvailable.length > 0 ? modelKey(filteredAvailable[0]) : ''
      }, [filteredAvailable, selectedKey])

      function updateDraft(patch) {
        setError('')
        setStatus('')
        setDraft((prev) => (prev ? { ...prev, ...patch } : prev))
      }

      function handleAddModel() {
        if (!draft || draft.models.length >= MAX_MODELS || !effectiveKey) return
        const target = filteredAvailable.find((item) => modelKey(item) === effectiveKey)
        if (!target) return
        const nextModels = normalizeModels([...draft.models, target], MAX_MODELS)
        updateDraft({ models: nextModels })
      }

      function handleMoveModel(index, delta) {
        if (!draft) return
        const targetIndex = index + delta
        if (targetIndex < 0 || targetIndex >= draft.models.length) return
        const nextModels = draft.models.slice()
        const [moved] = nextModels.splice(index, 1)
        nextModels.splice(targetIndex, 0, moved)
        updateDraft({ models: nextModels })
      }

      function handleRemoveModel(index) {
        if (!draft) return
        const nextModels = draft.models.filter((_, i) => i !== index)
        updateDraft({ models: nextModels })
      }

      function handleResetDraft() {
        if (!savedConfig) return
        setError('')
        setStatus('已放弃未保存更改。')
        setDraft(savedConfig)
      }

      function handleSave() {
        if (!draft) return
        const models = normalizeModels(draft.models, MAX_MODELS)
        if (draft.enabled && models.length === 0) {
          setError('启用模型接力前，请至少添加 1 个备用模型。')
          return
        }
        const config = {
          revision: draft.revision,
          enabled: Boolean(draft.enabled),
          scope: draft.scope === 'all' ? 'all' : 'schedule',
          compaction: Boolean(draft.compaction),
          models,
        }
        run({ action: 'save', config }, 'save', (next) => `已保存配置（修订 #${next.config.revision}）。`)
      }

      const atLimit = Boolean(draft && draft.models.length >= MAX_MODELS)
      const statusText = busy
        ? busyAction === 'save'
          ? '正在保存配置…'
          : busyAction === 'refresh'
            ? '正在刷新…'
            : '正在加载模型接力配置…'
        : status

      return h(
        'section',
        { className: 'mrl', 'aria-label': '模型接力' },
        h('style', null, STYLES),
        h(
          'fieldset',
          { disabled: busy, 'aria-busy': busy },
          // Header bar
          h(
            'div',
            { className: 'mrl-line mrl-wrap' },
            h(
              'div',
              { className: 'mrl-grow' },
              h('strong', { className: 'mrl-title' }, '模型接力'),
              h(
                'div',
                { className: 'mrl-note' },
                '第一优先始终为当前所选模型，主模型异常时按顺序尝试下方备用模型。'
              )
            ),
            h(
              'div',
              { className: 'mrl-line' },
              h(
                'button',
                { type: 'button', className: 'mrl-plain', onClick: handleRefresh },
                h(Icon, { name: 'refresh' }),
                busy && busyAction === 'refresh' ? '刷新中…' : '刷新'
              ),
              dirty &&
                h(
                  'button',
                  { type: 'button', className: 'mrl-plain', onClick: handleResetDraft },
                  '还原'
                ),
              h(
                'button',
                {
                  type: 'button',
                  className: 'mrl-primary',
                  disabled: !draft,
                  onClick: handleSave,
                },
                busy && busyAction === 'save' ? '保存中…' : dirty ? '保存更改' : '保存'
              )
            )
          ),

          // Risk notice (always visible)
          h(
            'div',
            { className: 'mrl-warn', role: 'note' },
            h(Icon, { name: 'warn' }),
            h(
              'div',
              null,
              h('strong', null, '风险与计费提示：'),
              '触发模型接力时，请求数据与上下文将发送至备选模型供应商，并可能产生相应费用。请仅配置您信任且已授权的备用模型。'
            )
          ),

          // Error & status feedback
          error &&
            h(
              'div',
              { className: 'mrl-line mrl-wrap mrl-alert', role: 'alert' },
              h('span', { className: 'mrl-danger mrl-grow' }, error),
              h('button', { type: 'button', onClick: handleRefresh }, '重新加载')
            ),
          statusText && h('div', { className: 'mrl-note', role: 'status' }, statusText),

          // Main configuration form
          draft
            ? h(
                React.Fragment,
                null,
                // Enable switch
                h(
                  'div',
                  { className: 'mrl-rule mrl-line mrl-wrap' },
                  h(
                    'div',
                    { className: 'mrl-grow' },
                    h('strong', null, '启用模型接力'),
                    h(
                      'div',
                      { className: 'mrl-note' },
                      draft.enabled
                        ? '已开启：将在选定范围内按顺序接力备用模型。'
                        : '已关闭：主模型失败时不会自动切换至备用模型。'
                    )
                  ),
                  h(Switch, {
                    checked: draft.enabled,
                    disabled: busy,
                    label: '启用模型接力',
                    onChange: (value) => updateDraft({ enabled: value }),
                  })
                ),

                // Scope selection
                h(
                  'div',
                  { className: 'mrl-rule mrl-stack' },
                  h('strong', null, '生效范围'),
                  h(
                    'div',
                    { className: 'mrl-options', role: 'radiogroup', 'aria-label': '生效范围' },
                    h(
                      'label',
                      { className: 'mrl-radio' },
                      h('input', {
                        type: 'radio',
                        name: 'mrl-scope',
                        value: 'schedule',
                        checked: draft.scope === 'schedule',
                        onChange: () => updateDraft({ scope: 'schedule' }),
                      }),
                      h(
                        'span',
                        null,
                        h('strong', null, '仅定时任务'),
                        h('span', { className: 'mrl-note mrl-block' }, '仅在定时任务执行时自动切换备用模型。')
                      )
                    ),
                    h(
                      'label',
                      { className: 'mrl-radio' },
                      h('input', {
                        type: 'radio',
                        name: 'mrl-scope',
                        value: 'all',
                        checked: draft.scope === 'all',
                        onChange: () => updateDraft({ scope: 'all' }),
                      }),
                      h(
                        'span',
                        null,
                        h('strong', null, '全部会话（含普通会话与子代理）'),
                        h(
                          'span',
                          { className: 'mrl-note mrl-block' },
                          '涵盖定时任务、普通会话及子代理调用；请确认备选供应商的数据合规与预算。'
                        )
                      )
                    )
                  )
                ),

                // Compaction toggle
                h(
                  'div',
                  { className: 'mrl-rule mrl-line mrl-wrap' },
                  h(
                    'div',
                    { className: 'mrl-grow' },
                    h('strong', null, '允许所有会话压缩接力'),
                    h(
                      'div',
                      { className: 'mrl-note' },
                      '另行授权所有会话的上下文压缩在主模型不可用时使用备用模型（独立于上方生效范围，压缩内容同样会发送至备选供应商）。'
                    )
                  ),
                  h(Switch, {
                    checked: draft.compaction,
                    disabled: busy,
                    label: '允许所有会话压缩接力',
                    onChange: (value) => updateDraft({ compaction: value }),
                  })
                ),

                // Backup models ordered list
                h(
                  'div',
                  { className: 'mrl-rule mrl-stack' },
                  h(
                    'div',
                    { className: 'mrl-line mrl-wrap' },
                    h('strong', null, `备用模型顺序 · ${draft.models.length} / ${MAX_MODELS}`),
                    h(
                      'span',
                      { className: 'mrl-note' },
                      '第 1 优先始终为当前所选模型，以下按序尝试（至多 8 个，自动去重）'
                    )
                  ),

                  // Add from catalog
                  catalog.length === 0
                    ? h('div', { className: 'mrl-note' }, '当前模型目录为空，请先在模型设置中配置可用模型后刷新。')
                    : atLimit
                      ? h('div', { className: 'mrl-note' }, `已达到备用模型上限（${MAX_MODELS} 个），移除现有项后可继续添加。`)
                      : availableCatalog.length === 0
                        ? h('div', { className: 'mrl-note' }, '目录中的可用模型均已在备用列表中。')
                        : h(
                            'div',
                            { className: 'mrl-stack-sm' },
                            catalog.length > 6 &&
                              h('input', {
                                type: 'search',
                                value: query,
                                placeholder: '筛选目录中的供应商或模型…',
                                'aria-label': '筛选可选备用模型',
                                onChange: (e) => setQuery(e.target.value),
                              }),
                            h(
                              'div',
                              { className: 'mrl-line mrl-wrap' },
                              h(
                                'select',
                                {
                                  className: 'mrl-grow mrl-mono',
                                  'aria-label': '选择要添加的备用模型',
                                  value: effectiveKey,
                                  disabled: filteredAvailable.length === 0,
                                  onChange: (e) => setSelectedKey(e.target.value),
                                },
                                filteredAvailable.length === 0
                                  ? h('option', { value: '' }, '无匹配的可选模型')
                                  : filteredAvailable.map((item) => {
                                      const key = modelKey(item)
                                      return h('option', { key, value: key }, modelLabel(item))
                                    })
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  disabled: !effectiveKey || atLimit,
                                  onClick: handleAddModel,
                                },
                                h(Icon, { name: 'plus' }),
                                '添加备用'
                              )
                            )
                          ),

                  // Ordered list rows
                  draft.models.length === 0
                    ? h(
                        'div',
                        { className: 'mrl-empty' },
                        '尚未配置备用模型。从上方目录添加后点击“保存”生效。'
                      )
                    : h(
                        'div',
                        { className: 'mrl-list' },
                        draft.models.map((item, index) => {
                          const key = modelKey(item)
                          const missing = catalog.length > 0 && !catalogSet.has(key)
                          return h(
                            'div',
                            { key, className: 'mrl-row mrl-line mrl-wrap' },
                            h('span', { className: 'mrl-badge' }, `备 ${index + 1}`),
                            h(
                              'div',
                              { className: 'mrl-grow' },
                              h('div', { className: 'mrl-mono' }, modelLabel(item)),
                              missing &&
                                h('div', { className: 'mrl-note mrl-danger' }, '当前不在可用模型目录中')
                            ),
                            h(
                              'div',
                              { className: 'mrl-line' },
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'mrl-plain',
                                  disabled: index === 0,
                                  'aria-label': `上移 ${modelLabel(item)}`,
                                  title: '上移',
                                  onClick: () => handleMoveModel(index, -1),
                                },
                                h(Icon, { name: 'up' }),
                                '上移'
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'mrl-plain',
                                  disabled: index === draft.models.length - 1,
                                  'aria-label': `下移 ${modelLabel(item)}`,
                                  title: '下移',
                                  onClick: () => handleMoveModel(index, 1),
                                },
                                h(Icon, { name: 'down' }),
                                '下移'
                              ),
                              h(
                                'button',
                                {
                                  type: 'button',
                                  className: 'mrl-plain mrl-danger',
                                  'aria-label': `移除 ${modelLabel(item)}`,
                                  title: '移除',
                                  onClick: () => handleRemoveModel(index),
                                },
                                h(Icon, { name: 'remove' }),
                                '移除'
                              )
                            )
                          )
                        })
                      )
                ),

                // Recent relay events
                h(
                  'div',
                  { className: 'mrl-rule mrl-stack' },
                  h(
                    'div',
                    { className: 'mrl-line mrl-wrap' },
                    h('strong', null, `最近切换 · ${events.length}`),
                    h('span', { className: 'mrl-note' }, `当前修订 #${draft.revision}${dirty ? ' · 有未保存更改' : ''}`)
                  ),
                  events.length === 0
                    ? h('div', { className: 'mrl-empty' }, '暂无模型切换记录。')
                    : h(
                        'div',
                        { className: 'mrl-list' },
                        events.map((ev, index) =>
                          h(
                            'div',
                            { key: `${ev.time}-${ev.provider}-${ev.model}-${index}`, className: 'mrl-row mrl-event' },
                            h(
                              'div',
                              { className: 'mrl-line mrl-wrap' },
                              h('span', { className: 'mrl-mono mrl-grow' }, modelLabel(ev)),
                              h('span', { className: 'mrl-note mrl-mono', title: ev.time }, formatTime(ev.time))
                            ),
                            h('div', { className: 'mrl-note' }, ev.result || '—')
                          )
                        )
                      )
                )
              )
            : !busy &&
              !error &&
              h('div', { className: 'mrl-empty' }, '未获取到配置数据，请点击刷新重试。')
        )
      )
    }

    const STYLES = `
.mrl {
  --ink: var(--dsw-alias-label-primary, CanvasText);
  --muted: var(--dsw-alias-label-secondary, GrayText);
  --edge: var(--dsw-alias-border-l2, color-mix(in srgb, currentColor 16%, transparent));
  --tint: var(--dsw-alias-interactive-bg-hover, color-mix(in srgb, currentColor 6%, transparent));
  --accent: var(--dsw-alias-border-selected, Highlight);
  --danger: var(--dsw-alias-state-error-primary, #c44444);
  --warn: var(--dsw-alias-state-warning-primary, #b26a00);
  width: 100%;
  min-width: 0;
  color: var(--ink);
  font: inherit;
  font-size: var(--dsh-content-font-size, 14px);
  line-height: 1.5;
  overflow-wrap: anywhere;
  text-align: start;
}
.mrl * { box-sizing: border-box; min-width: 0; }
.mrl fieldset { display: flex; flex-direction: column; gap: 14px; padding: 2px; margin: 0; border: 0; }
.mrl strong { font-weight: 600; }
.mrl .mrl-title { font-size: 1.1em; }
.mrl .mrl-line { display: flex; align-items: center; gap: 8px; }
.mrl .mrl-wrap { flex-wrap: wrap; }
.mrl .mrl-grow { flex: 1; }
.mrl .mrl-stack { display: flex; flex-direction: column; gap: 10px; }
.mrl .mrl-stack-sm { display: flex; flex-direction: column; gap: 8px; }
.mrl .mrl-block { display: block; }
.mrl .mrl-note { color: var(--muted); font-size: .89em; }
.mrl .mrl-mono { font-family: var(--ds-font-family-code, monospace); font-size: .92em; }
.mrl .mrl-rule { border-top: 1px solid var(--edge); padding-top: 13px; }
.mrl .mrl-warn {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--warn) 40%, var(--edge));
  background: color-mix(in srgb, var(--warn) 9%, transparent);
  font-size: .92em;
}
.mrl .mrl-warn svg { color: var(--warn); margin-top: 2px; }
.mrl .mrl-alert {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--danger) 40%, var(--edge));
  background: color-mix(in srgb, var(--danger) 7%, transparent);
}
.mrl :is(input:not([type=radio]), select, button) {
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid var(--edge);
  border-radius: 8px;
  padding: 6px 10px;
}
.mrl select { background: var(--dsw-alias-bg-surface-primary, Canvas); max-width: 100%; }
.mrl input[type=search] { width: 100%; }
.mrl button {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  font-size: .93em;
  line-height: 1.4;
  white-space: nowrap;
}
.mrl button.mrl-plain { border-color: transparent; padding: 5px 8px; }
.mrl button:enabled:hover { background: var(--tint); }
.mrl button.mrl-primary {
  background: var(--dsw-alias-button-primary-fill, var(--ink));
  color: var(--dsw-alias-label-primary-inverted, Canvas);
  border-color: transparent;
  font-weight: 600;
  padding: 6px 13px;
}
.mrl button.mrl-primary:enabled:hover {
  background: var(--dsw-alias-button-primary-hover, var(--ink));
  opacity: .9;
}
.mrl button:disabled, .mrl select:disabled { opacity: .48; cursor: default; }
.mrl :is(button, input, select):focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.mrl svg { flex: none; }
.mrl .mrl-danger { color: var(--danger); }
.mrl button.mrl-danger:enabled:hover { background: var(--dsw-alias-interactive-bg-hover-danger, var(--tint)); }
.mrl .mrl-switch {
  position: relative;
  width: 40px;
  height: 22px;
  padding: 2px;
  border-radius: 999px;
  border: 1px solid var(--edge);
  background: var(--tint);
  justify-content: flex-start;
  flex: none;
  transition: background .15s ease, border-color .15s ease;
}
.mrl button.mrl-switch[aria-checked="true"],
.mrl button.mrl-switch[aria-checked="true"]:enabled:hover {
  background: var(--dsw-alias-button-primary-fill, var(--accent));
  border-color: transparent;
}
.mrl button.mrl-switch[aria-checked="true"]:enabled:hover { opacity: .9; }
.mrl .mrl-switch-thumb {
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--dsw-alias-label-primary-inverted, Canvas);
  border: 1px solid var(--edge);
  transform: translateX(0);
  transition: transform .15s ease;
}
.mrl .mrl-switch[aria-checked="true"] .mrl-switch-thumb {
  border-color: transparent;
  transform: translateX(18px);
}
.mrl .mrl-options { display: grid; gap: 8px; }
.mrl .mrl-radio {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 10px;
  border: 1px solid var(--edge);
  border-radius: 8px;
  cursor: pointer;
}
.mrl .mrl-radio:hover { background: var(--tint); }
.mrl .mrl-radio input { margin-top: 3px; flex: none; }
.mrl .mrl-list { display: flex; flex-direction: column; border-top: 1px solid var(--edge); }
.mrl .mrl-row { padding: 8px 0; border-bottom: 1px solid var(--edge); }
.mrl .mrl-event { display: flex; flex-direction: column; gap: 3px; }
.mrl .mrl-badge {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 42px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--tint);
  font-size: .85em;
  font-weight: 600;
  color: var(--muted);
}
.mrl .mrl-empty {
  padding: 18px 12px;
  border: 1px dashed var(--edge);
  border-radius: 8px;
  color: var(--muted);
  text-align: center;
  font-size: .92em;
}
`

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.slots.inject('settings.section', () =>
          ctx.slots.register(
            {
              name: 'settings.section',
              id: 'model-relay',
              order: 74,
              label: () => '模型接力',
            },
            RelaySettings
          )
        )
      },
    }
  },
})
