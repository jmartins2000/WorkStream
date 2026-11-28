/**
 * Shared, dependency-free helpers for `!command` blocks, used by both the
 * live view (renderer) and the history parser (main).
 */

/** Markdown for a shell block: the command line plus its output, fenced. */
export function shellBlockMarkdown(command: string | null, body: string): string {
  const text = [command !== null ? `$ ${command}` : '', body].filter(Boolean).join('\n')
  // A fence longer than any backtick run inside, so output can't close it.
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(Math.max(3, longest + 1))
  return `${fence}\n${text}\n${fence}`
}

function tag(text: string, name: string): string | null {
  const match = text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))
  return match ? match[1] : null
}

/**
 * Recognise the tagged record Claude Code (and this app) writes for a
 * user-run shell command, and turn it into display markdown. Returns null for
 * anything else. Handles the command and its output arriving in one entry or
 * as separate ones.
 */
export function parseShellRecord(text: string): string | null {
  const trimmed = text.trim()
  if (!/^<bash-(input|stdout|stderr)>/.test(trimmed)) return null
  const command = tag(trimmed, 'bash-input')
  const output = [tag(trimmed, 'bash-stdout'), tag(trimmed, 'bash-stderr')]
    .map((part) => part?.trim() ?? '')
    .filter(Boolean)
    .join('\n')
  if (command === null && !output) return null
  return shellBlockMarkdown(command, output || (command !== null && trimmed.includes('<bash-stdout>') ? '(no output)' : ''))
}
