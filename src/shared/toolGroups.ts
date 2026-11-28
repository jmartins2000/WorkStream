/**
 * Collapses runs of routine tool calls into one summary line, the way the
 * Claude Code CLI does ("Searched for 1 pattern, read 2 files, ran 3 shell
 * commands"), so a transcript reads as conversation plus the actions that
 * matter instead of a wall of chips. Pure and dependency-free.
 */

import type { MessagePart, TranscriptMessage } from './types'

type ToolPart = Extract<MessagePart, { kind: 'tool' }>

/**
 * Routine, read-mostly tools that get folded into a summary. Everything else —
 * file edits, subagents, questions, plan approval, skills, MCP tools, anything
 * unknown — stays individually visible, because those are the actions a user
 * wants to see happen.
 */
const QUIET_TOOLS = new Set([
  'Bash',
  'BashOutput',
  'Read',
  'Grep',
  'Glob',
  'LS',
  'WebFetch',
  'WebSearch',
  'TodoWrite',
  'ToolSearch',
  'TaskOutput'
])

type Category = 'search' | 'read' | 'list' | 'shell' | 'fetch' | 'websearch' | 'todo' | 'other'

const PHRASES: Record<Category, [verb: string, one: string, many: string]> = {
  search: ['searched for', 'pattern', 'patterns'],
  read: ['read', 'file', 'files'],
  list: ['listed', 'directory', 'directories'],
  shell: ['ran', 'shell command', 'shell commands'],
  fetch: ['fetched', 'page', 'pages'],
  websearch: ['ran', 'web search', 'web searches'],
  todo: ['updated the task list', '', ''],
  other: ['used', 'tool', 'tools']
}

/** What a shell command is doing, judged by the program it runs. */
function shellCategory(command: string): Category {
  // Look past leading `cd x &&` / env assignments to the real program.
  const program =
    command
      .split(/&&|;|\|\|/)
      .map((segment) => segment.trim().replace(/^(\w+=\S+\s+)+/, ''))
      .find((segment) => segment && !/^cd(\s|$)/.test(segment))
      ?.split(/\s+/)[0] ?? ''
  if (/^(ls|tree)$/.test(program)) return 'list'
  if (/^(cat|head|tail|less|wc|stat|file)$/.test(program)) return 'read'
  if (/^(grep|rg|find|fd|ag)$/.test(program)) return 'search'
  return 'shell'
}

function categorize(part: ToolPart): Category {
  switch (part.name) {
    case 'Bash':
      return shellCategory(part.detail)
    case 'Read':
      return 'read'
    case 'Grep':
    case 'Glob':
      return 'search'
    case 'LS':
      return 'list'
    case 'WebFetch':
      return 'fetch'
    case 'WebSearch':
      return 'websearch'
    case 'TodoWrite':
      return 'todo'
    default:
      return 'other'
  }
}

/** "Searched for 1 pattern, read 2 files, ran 3 shell commands". */
export function summarizeTools(parts: ToolPart[]): string {
  const counts = new Map<Category, number>()
  for (const part of parts) {
    const category = categorize(part)
    counts.set(category, (counts.get(category) ?? 0) + 1)
  }
  const phrases = [...counts].map(([category, count]) => {
    const [verb, one, many] = PHRASES[category]
    return one ? `${verb} ${count} ${count === 1 ? one : many}` : verb
  })
  const text = phrases.join(', ')
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** One row of the rendered transcript: a normal message, or a folded run of tool calls. */
export type TranscriptRow =
  | { kind: 'message'; message: TranscriptMessage }
  | {
      kind: 'activity'
      /** Stable key: the id of the first folded message. */
      id: string
      summary: string
      /** Every part of the folded messages, in order (tools and thinking). */
      parts: MessagePart[]
      errors: number
    }

/** A message that is nothing but routine tool calls and/or thinking. */
function isQuiet(message: TranscriptMessage): boolean {
  return (
    message.role === 'assistant' &&
    message.parts.length > 0 &&
    message.parts.every(
      (part) => part.kind === 'thinking' || (part.kind === 'tool' && QUIET_TOOLS.has(part.name))
    )
  )
}

/**
 * Fold consecutive quiet messages into activity rows. A run needs at least two
 * tool calls to fold — a lone call, or thinking on its own, renders as before.
 */
export function groupTranscript(messages: TranscriptMessage[]): TranscriptRow[] {
  const rows: TranscriptRow[] = []
  let run: TranscriptMessage[] = []

  const flush = (): void => {
    const parts = run.flatMap((message) => message.parts)
    const tools = parts.filter((part): part is ToolPart => part.kind === 'tool')
    if (tools.length >= 2) {
      rows.push({
        kind: 'activity',
        id: run[0].id,
        summary: summarizeTools(tools),
        parts,
        errors: tools.filter((tool) => tool.isError).length
      })
    } else {
      for (const message of run) rows.push({ kind: 'message', message })
    }
    run = []
  }

  for (const message of messages) {
    if (isQuiet(message)) {
      run.push(message)
    } else {
      flush()
      rows.push({ kind: 'message', message })
    }
  }
  flush()
  return rows
}
