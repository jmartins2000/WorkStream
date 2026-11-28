/**
 * `!command` support: run a shell command the user typed in the composer, the
 * way the Claude Code CLI's bash mode does, and format its output so Claude
 * sees it as context on the next turn.
 */

import { spawn } from 'node:child_process'
import type { ShellCommandResult } from '../../shared/types.js'

/** Cap per stream — enough for real output, small enough not to flood context. */
const MAX_OUTPUT_CHARS = 30_000
const TIMEOUT_MS = 10 * 60 * 1000

/** Keep the head and tail of oversized output (errors usually sit at the end). */
export function clipOutput(text: string, max = MAX_OUTPUT_CHARS): string {
  if (text.length <= max) return text
  const half = Math.floor(max / 2)
  const dropped = text.length - half * 2
  return `${text.slice(0, half)}\n… [${dropped} characters truncated] …\n${text.slice(-half)}`
}

/**
 * The context block for a finished command, in the same tagged shape the CLI
 * records for its own bash mode (transcript curation already treats these
 * tags as plumbing, so history views stay clean).
 */
export function formatShellContext(command: string, result: ShellCommandResult): string {
  const note = result.timedOut
    ? '\n(command timed out and was stopped)'
    : result.exitCode !== 0
      ? `\n(exit code ${result.exitCode})`
      : ''
  return (
    `<bash-input>${command}</bash-input>\n` +
    `<bash-stdout>${result.stdout}</bash-stdout>` +
    `<bash-stderr>${result.stderr}${note}</bash-stderr>`
  )
}

/**
 * Run `command` in the user's login shell from `cwd`. A GUI app inherits a
 * minimal PATH, so the login shell (plus the usual Homebrew dirs) is what
 * makes `gh`, `node`, `docker`… resolve like they do in a terminal.
 */
export function runShellCommand(command: string, cwd: string): Promise<ShellCommandResult> {
  return new Promise((resolve) => {
    const shell = process.env.SHELL || '/bin/zsh'
    const child = spawn(shell, ['-l', '-c', command], {
      cwd,
      env: {
        ...process.env,
        PATH: `${process.env.PATH ?? ''}:/opt/homebrew/bin:/usr/local/bin`
      },
      stdio: ['ignore', 'pipe', 'pipe']
    })
    let stdout = ''
    let stderr = ''
    let timedOut = false
    // Bound memory while the command runs; the final clip keeps head + tail.
    const append = (current: string, chunk: Buffer): string =>
      current.length > MAX_OUTPUT_CHARS * 4 ? current : current + chunk.toString('utf8')
    child.stdout.on('data', (d: Buffer) => (stdout = append(stdout, d)))
    child.stderr.on('data', (d: Buffer) => (stderr = append(stderr, d)))
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
    }, TIMEOUT_MS)
    const finish = (exitCode: number | null, extraErr = ''): void => {
      clearTimeout(timer)
      resolve({
        stdout: clipOutput(stdout.trimEnd()),
        stderr: clipOutput((stderr + extraErr).trimEnd()),
        exitCode,
        timedOut
      })
    }
    child.on('error', (err) => finish(null, `\n${err.message}`))
    child.on('close', (code) => finish(code))
  })
}
