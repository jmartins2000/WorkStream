import { describe, expect, it } from 'vitest'
import { groupTranscript, summarizeTools } from './toolGroups'
import { parseShellRecord, shellBlockMarkdown } from './shell'
import type { MessagePart, TranscriptMessage } from './types'

let n = 0
const msg = (role: TranscriptMessage['role'], ...parts: MessagePart[]): TranscriptMessage => ({
  id: `m${n++}`,
  role,
  parts,
  timestamp: null
})
const tool = (name: string, detail = ''): MessagePart => ({ kind: 'tool', name, detail })
const text = (t: string): MessagePart => ({ kind: 'text', text: t })

describe('tool grouping', () => {
  it('summarizes like the CLI, classifying shell commands by what they do', () => {
    const parts = [
      tool('Bash', 'echo one'),
      tool('Bash', 'cd /x && ls -la'),
      tool('Read', 'a.txt'),
      tool('Read', 'b.txt'),
      tool('Grep', 'alpha'),
      tool('Bash', 'FOO=1 npm test'),
      tool('Bash', 'cat c.txt')
    ].filter((p): p is Extract<MessagePart, { kind: 'tool' }> => p.kind === 'tool')
    expect(summarizeTools(parts)).toBe(
      'Ran 2 shell commands, listed 1 directory, read 3 files, searched for 1 pattern'
    )
  })

  it('folds runs of routine calls and keeps edits, text and lone calls visible', () => {
    const rows = groupTranscript([
      msg('user', text('go')),
      msg('assistant', { kind: 'thinking', text: 'hm' }),
      msg('assistant', tool('Bash', 'echo one')),
      msg('assistant', tool('Read', 'a.txt')),
      msg('assistant', tool('Write', 'c.txt')),
      msg('assistant', tool('Bash', 'cat c.txt')),
      msg('assistant', text('Done')),
      msg('assistant', tool('mcp__slack__send', 'hi')),
      msg('assistant', { kind: 'thinking', text: 'only thinking' })
    ])
    expect(rows.map((r) => (r.kind === 'activity' ? `[${r.summary}]` : r.message.parts[0].kind))).toEqual([
      'text',
      '[Ran 1 shell command, read 1 file]',
      'tool', // Write
      'tool', // lone Bash stays a normal chip
      'text',
      'tool', // MCP tools are never folded
      'thinking'
    ])
    const activity = rows[1]
    expect(activity.kind === 'activity' && activity.parts).toHaveLength(3) // thinking + 2 tools
  })

  it('counts errors inside a folded run', () => {
    const rows = groupTranscript([
      msg('assistant', { kind: 'tool', name: 'Bash', detail: 'false', isError: true }),
      msg('assistant', tool('Bash', 'true'))
    ])
    expect(rows[0]).toMatchObject({ kind: 'activity', errors: 1 })
  })
})

describe('shell records', () => {
  it('renders a combined command + output record', () => {
    expect(parseShellRecord('<bash-input>echo hi</bash-input>\n<bash-stdout>hi</bash-stdout><bash-stderr></bash-stderr>')).toBe(
      '```\n$ echo hi\nhi\n```'
    )
  })

  it('renders separate command and output records, and ignores other text', () => {
    expect(parseShellRecord('<bash-input>ls</bash-input>')).toBe('```\n$ ls\n```')
    expect(parseShellRecord('<bash-stdout>a\nb</bash-stdout><bash-stderr>warn</bash-stderr>')).toBe('```\na\nb\nwarn\n```')
    expect(parseShellRecord('<bash-stdout></bash-stdout><bash-stderr></bash-stderr>')).toBeNull()
    expect(parseShellRecord('just a prompt')).toBeNull()
  })

  it('uses a fence the output cannot close', () => {
    expect(shellBlockMarkdown('x', 'has ``` inside').startsWith('````\n')).toBe(true)
  })
})
