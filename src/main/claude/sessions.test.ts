import { appendFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getMessages, listProjects, listSessions } from './sessions.js'

/**
 * Exercises the real filesystem layer against a temporary CLAUDE_CONFIG_DIR
 * shaped like a real ~/.claude directory.
 */
describe('sessions (filesystem)', () => {
  let configDir: string
  const prevEnv = process.env.CLAUDE_CONFIG_DIR

  beforeEach(() => {
    configDir = mkdtempSync(join(tmpdir(), 'cc-stremio-'))
    process.env.CLAUDE_CONFIG_DIR = configDir

    const projectDir = join(configDir, 'projects', '-work-demo')
    mkdirSync(projectDir, { recursive: true })

    const transcript = [
      JSON.stringify({
        type: 'user',
        uuid: 'u1',
        timestamp: '2026-01-01T00:00:00.000Z',
        cwd: '/work/demo',
        message: { role: 'user', content: 'Fix the bug' }
      }),
      JSON.stringify({
        type: 'assistant',
        uuid: 'a1',
        timestamp: '2026-01-01T00:05:00.000Z',
        message: { role: 'assistant', content: [{ type: 'text', text: 'Fixed it.' }] }
      })
    ].join('\n')
    writeFileSync(join(projectDir, 'session-123.jsonl'), transcript)

    // A non-jsonl file and an empty dir should be ignored.
    writeFileSync(join(projectDir, 'notes.txt'), 'ignore me')
    mkdirSync(join(configDir, 'projects', '-empty-proj'), { recursive: true })
  })

  afterEach(() => {
    rmSync(configDir, { recursive: true, force: true })
    if (prevEnv === undefined) delete process.env.CLAUDE_CONFIG_DIR
    else process.env.CLAUDE_CONFIG_DIR = prevEnv
  })

  it('lists only projects that contain sessions', async () => {
    const projects = await listProjects()
    expect(projects).toHaveLength(1)
    expect(projects[0]).toMatchObject({
      dirName: '-work-demo',
      cwd: '/work/demo',
      sessionCount: 1
    })
    expect(projects[0].lastActivity).toBeTypeOf('number')
  })

  it('lists sessions for a project with parsed summaries', async () => {
    const sessions = await listSessions('-work-demo')
    expect(sessions).toHaveLength(1)
    expect(sessions[0]).toMatchObject({
      sessionId: 'session-123',
      cwd: '/work/demo',
      title: 'Fix the bug'
    })
    expect(sessions[0].createdAt).toBe(Date.parse('2026-01-01T00:00:00.000Z'))
    expect(sessions[0].lastActivity).toBeTypeOf('number')
  })

  it('summarizes a huge session from its head, without a message count', async () => {
    const projectDir = join(configDir, 'projects', '-work-demo')
    const first = JSON.stringify({
      type: 'user',
      uuid: 'u1',
      timestamp: '2026-02-01T00:00:00.000Z',
      cwd: '/work/demo',
      message: { role: 'user', content: 'Big one' }
    })
    const filler = JSON.stringify({
      type: 'assistant',
      uuid: 'a',
      timestamp: '2026-02-02T00:00:00.000Z',
      cwd: '/elsewhere',
      message: { role: 'assistant', content: [{ type: 'text', text: 'x'.repeat(2000) }] }
    })
    writeFileSync(
      join(projectDir, 'big.jsonl'),
      [first, ...Array.from({ length: 1000 }, () => filler)].join('\n')
    )

    const big = (await listSessions('-work-demo')).find((s) => s.sessionId === 'big')
    expect(big).toMatchObject({ cwd: '/work/demo', title: 'Big one' })
    expect(big?.messageCount).toBeUndefined()
    expect(big?.createdAt).toBe(Date.parse('2026-02-01T00:00:00.000Z'))
  })

  it('uses the bucket cwd for a session whose head only records a subdirectory', async () => {
    const line = (cwd: string): string =>
      JSON.stringify({ type: 'user', uuid: 'u', cwd, message: { role: 'user', content: 'hi' } })
    writeFileSync(
      join(configDir, 'projects', '-work-demo', 'sub.jsonl'),
      [line('/work/demo/pkg'), ...Array.from({ length: 400 }, () => line('/work/demo/pkg') + ' '.repeat(1000)), line('/work/demo')].join('\n')
    )
    const sub = (await listSessions('-work-demo')).find((s) => s.sessionId === 'sub')
    expect(sub?.cwd).toBe('/work/demo')
  })

  it('picks up appended activity on a re-list (head cache does not go stale)', async () => {
    const file = join(configDir, 'projects', '-work-demo', 'session-123.jsonl')
    const before = (await listSessions('-work-demo'))[0].lastActivity ?? 0
    const later = new Date(before + 60_000)
    appendFileSync(file, '\n' + JSON.stringify({ type: 'user', message: { content: 'more' } }))
    utimesSync(file, later, later)
    const after = (await listSessions('-work-demo'))[0].lastActivity ?? 0
    expect(after).toBeGreaterThan(before)
  })

  it('reads a full transcript by session id', async () => {
    const messages = await getMessages('-work-demo', 'session-123')
    const flattened = messages.map((m) => ({
      role: m.role,
      text: m.parts[0].kind === 'text' ? m.parts[0].text : ''
    }))
    expect(flattened).toEqual([
      { role: 'user', text: 'Fix the bug' },
      { role: 'assistant', text: 'Fixed it.' }
    ])
  })

  it('returns an empty array for an unknown session', async () => {
    expect(await getMessages('-work-demo', 'nope')).toEqual([])
  })
})
