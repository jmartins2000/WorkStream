/**
 * The model list for the cockpit's selector, inherited from Claude Code itself
 * (the same list `/model` shows for this account) instead of hard-coded names
 * that go stale with every model release.
 */

import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { query, type ModelInfo, type Options } from '@anthropic-ai/claude-agent-sdk'
import type { ModelOption } from '../../shared/types.js'
import { packagedClaudeExecutable } from './runner.js'
import { claudeConfigDir } from './sessions.js'

/** Shown only when Claude Code can't be asked (offline, not logged in…). */
export const FALLBACK_MODELS: ModelOption[] = [
  { value: 'default', label: 'Default' },
  { value: 'opus', label: 'Opus' },
  { value: 'sonnet', label: 'Sonnet' },
  { value: 'haiku', label: 'Haiku' }
]

/**
 * Turn Claude Code's model rows into selector options.
 *
 * "Default" means the app leaves the model unset, so Claude Code picks: the
 * `model` from the user's settings if there is one (`configuredModel`), else
 * the account default. The label names whichever that is. The account
 * default's row doesn't carry its name in `displayName` ("Default
 * (recommended)") — its description does ("Opus 5.5 · Best for…").
 */
export function toModelOptions(models: ModelInfo[], configuredModel?: string): ModelOption[] {
  const configured = configuredModel
    ? models.find(
        (m) =>
          m.value !== 'default' &&
          (m.value === configuredModel || m.resolvedModel === configuredModel)
      )
    : undefined
  const options: ModelOption[] = []
  for (const model of models) {
    if (!model.value || options.some((o) => o.value === model.value)) continue
    let label = model.displayName || model.value
    let description = model.description || undefined
    if (model.value === 'default') {
      const [name, ...rest] = (model.description ?? '').split(' · ')
      if (configured) {
        label = `Default (${configured.displayName})`
        description = 'The model set in your Claude Code settings'
      } else if (configuredModel) {
        label = `Default (${configuredModel})`
        description = 'The model set in your Claude Code settings'
      } else {
        label = name.trim() ? `Default (${name.trim()})` : 'Default'
        description = rest.join(' · ') || undefined
      }
    }
    options.push({ value: model.value, label, description })
  }
  return options
}

/** The `model` from Claude Code's user settings, if one is set. */
async function configuredModel(): Promise<string | undefined> {
  try {
    const raw = await readFile(join(claudeConfigDir(), 'settings.json'), 'utf8')
    const model = (JSON.parse(raw) as { model?: unknown }).model
    return typeof model === 'string' && model.trim() ? model.trim() : undefined
  } catch {
    return undefined
  }
}

/** Shown only when Claude Code can't be asked. */
export const FALLBACK_OUTPUT_STYLES = ['default', 'Concise', 'Explanatory', 'Learning']

interface RunOptionLists {
  models: ModelOption[]
  outputStyles: string[]
}

let cached: Promise<RunOptionLists> | null = null

async function fetchLists(): Promise<RunOptionLists> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), 15_000)
  // A prompt stream that never yields: the CLI boots and answers control
  // requests, but no turn ever runs.
  const idle: AsyncIterable<never> = {
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<never>>((resolve) =>
          abort.signal.addEventListener('abort', () => resolve({ done: true, value: undefined }))
        )
    })
  }
  try {
    const options: Options = {
      cwd: homedir(),
      // User settings only: they decide what "default" resolves to. No project
      // settings or MCP servers to boot for a list lookup.
      settingSources: ['user'],
      persistSession: false,
      abortController: abort
    }
    const executable = packagedClaudeExecutable()
    if (executable) options.pathToClaudeCodeExecutable = executable
    const session = query({ prompt: idle, options })
    const [supported, init] = await Promise.all([
      session.supportedModels(),
      session.initializationResult()
    ])
    const models = toModelOptions(supported, await configuredModel())
    const outputStyles = init.available_output_styles ?? []
    return {
      models: models.length > 0 ? models : FALLBACK_MODELS,
      outputStyles: outputStyles.length > 0 ? outputStyles : FALLBACK_OUTPUT_STYLES
    }
  } finally {
    clearTimeout(timer)
    abort.abort()
  }
}

/** One lookup per app launch feeds both selectors. */
function lists(): Promise<RunOptionLists> {
  if (!cached) {
    cached = fetchLists().catch((err) => {
      console.warn('[workstream] could not list models / output styles:', err)
      cached = null // retry on the next request
      return { models: FALLBACK_MODELS, outputStyles: FALLBACK_OUTPUT_STYLES }
    })
  }
  return cached
}

/** Models offered by Claude Code for this account. */
export async function listModels(): Promise<ModelOption[]> {
  return (await lists()).models
}

/** Output styles offered by Claude Code (built-in plus the user's own). */
export async function listOutputStyles(): Promise<string[]> {
  return (await lists()).outputStyles
}
