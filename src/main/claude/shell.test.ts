import { tmpdir } from 'node:os'
import { describe, expect, it } from 'vitest'
import { isNoiseText } from './transcript.js'
import { clipOutput, formatShellContext, runShellCommand } from './shell.js'

describe('shell commands (!command)', () => {
  it('captures stdout, stderr and the exit code', async () => {
    const result = await runShellCommand('echo out; echo err >&2; exit 3', tmpdir())
    expect(result).toMatchObject({ stdout: 'out', stderr: 'err', exitCode: 3, timedOut: false })
  })

  it('runs in the given working directory', async () => {
    const result = await runShellCommand('pwd -P', '/usr')
    expect(result.stdout).toBe('/usr')
  })

  it('clips oversized output keeping head and tail', () => {
    const clipped = clipOutput('a'.repeat(50) + 'b'.repeat(50), 20)
    expect(clipped.startsWith('a'.repeat(10))).toBe(true)
    expect(clipped.endsWith('b'.repeat(10))).toBe(true)
    expect(clipped).toContain('80 characters truncated')
  })

  it('formats context the transcript curation hides as plumbing', () => {
    const context = formatShellContext('ls', { stdout: 'a', stderr: '', exitCode: 1, timedOut: false })
    expect(context).toContain('<bash-input>ls</bash-input>')
    expect(context).toContain('(exit code 1)')
    expect(isNoiseText(context)).toBe(true)
  })
})
