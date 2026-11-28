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

let sharedStyles: Promise<string[]> | null = null

/** Output styles Claude Code offers; `selected` is always included. */
export function useOutputStyles(selected: string): string[] {
  const [styles, setStyles] = useState<string[]>(['default', 'Concise'])
  useEffect(() => {
    let live = true
    sharedStyles ??= window.claude.listOutputStyles()
    void sharedStyles.then((list) => live && setStyles(list)).catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  return styles.includes(selected) ? styles : [...styles, selected]
}
