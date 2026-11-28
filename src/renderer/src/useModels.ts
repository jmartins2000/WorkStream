import { useEffect, useState } from 'react'
import type { ModelOption } from '../../shared/types'

/** Shown until Claude Code answers (well under a second). */
const INITIAL: ModelOption[] = [{ value: 'default', label: 'Default' }]

let shared: Promise<ModelOption[]> | null = null

/**
 * The model list Claude Code offers for this account, fetched once per app
 * launch. `selected` is always included, so a model remembered from an older
 * session that is no longer listed still shows instead of silently changing.
 */
export function useModels(selected: string): ModelOption[] {
  const [models, setModels] = useState<ModelOption[]>(INITIAL)
  useEffect(() => {
    let live = true
    shared ??= window.claude.listModels()
    void shared.then((list) => live && setModels(list)).catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return models.some((m) => m.value === selected)
    ? models
    : [...models, { value: selected, label: selected }]
}
