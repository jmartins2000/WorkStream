/**
 * Decides whether a turn that ended WHILE background tasks are still running
 * needs the user right now.
 *
 * Two very different endings look identical to the SDK (a `result` with tasks
 * outstanding): "started the build, I'll report when it's done" — leave the
 * user with their video — and "approve the prompt on your phone now" — call
 * them back. Nothing in the stream distinguishes them, so a small, fast model
 * reads Claude's closing message and answers yes/no. Only runs in that one
 * situation; any failure errs on the side of calling the user back.
 */

import { query, type Options } from '@anthropic-ai/claude-agent-sdk'
import { packagedClaudeExecutable } from './runner.js'

const TIMEOUT_MS = 12_000
const MAX_MESSAGE_CHARS = 6_000

/** The classification prompt for an assistant message (pure, for tests). */
export function buildNeedsUserPrompt(message: string): string {
  // Requests usually sit at the start or the end; keep both if it's long.
  const clipped =
    message.length > MAX_MESSAGE_CHARS
      ? `${message.slice(0, MAX_MESSAGE_CHARS / 2)}\n…\n${message.slice(-MAX_MESSAGE_CHARS / 2)}`
      : message
  return [
    'A coding agent just ended its turn while a background task it started is still running.',
    'Below is the last message it wrote to the user.',
    '',
    'Answer YES if the message asks the user to do, approve, check, decide or answer something now',
    '(for example: approve a login or 2FA prompt, enter a password, pick an option, confirm before continuing).',
    'Answer NO if the agent is only reporting status and waiting for its own background task to finish.',
    '',
    'Reply with exactly one word: YES or NO.',
    '',
    '<message>',
    clipped,
    '</message>'
  ].join('\n')
}

/** Interpret the model's reply; anything that isn't a clear NO means "call the user". */
export function parseNeedsUserReply(reply: string): boolean {
  return !/^\W*no\b/i.test(reply.trim())
}

export async function messageNeedsUser(message: string): Promise<boolean> {
  if (!message.trim()) return false
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS)
  try {
    const options: Options = {
      model: 'haiku',
      maxTurns: 1,
      allowedTools: [],
      // Isolated one-shot: no project settings/MCP servers to boot, and no
      // transcript left behind in the user's session list.
      settingSources: [],
      persistSession: false,
      abortController: abort
    }
    const executable = packagedClaudeExecutable()
    if (executable) options.pathToClaudeCodeExecutable = executable
    for await (const msg of query({ prompt: buildNeedsUserPrompt(message), options })) {
      if (msg.type === 'result') {
        return msg.subtype === 'success' ? parseNeedsUserReply(msg.result) : true
      }
    }
    return true
  } catch {
    return true
  } finally {
    clearTimeout(timer)
  }
}
