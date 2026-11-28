/**
 * Filesystem access to the shared Claude Code session store.
 *
 * All sessions live under <config>/projects, where <config> is
 * $CLAUDE_CONFIG_DIR if set, otherwise ~/.claude. Reading from this same
 * directory is what makes sessions in this app identical to the ones in the
 * terminal CLI.
 */

import { open, readFile, readdir, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  deleteSession as sdkDeleteSession,
  forkSession as sdkForkSession,
  listSessions as sdkListSessions,
  renameSession as sdkRenameSession
} from '@anthropic-ai/claude-agent-sdk'
import type { ProjectSummary, SessionSummary, TranscriptMessage } from '../../shared/types.js'
import {
  decodeProjectDir,
  encodeProjectDir,
  parseTranscript,
  resolveCwd,
  summarizeSession,
  truncateTitle
} from './transcript.js'

/** Title/branch metadata the SDK derives (including /rename custom titles). */
interface SdkMeta {
  title?: string
  gitBranch?: string
  cwd?: string
}

/**
 * How much of a transcript the session/project lists read. Listing must never
 * parse whole files — stores grow to gigabytes — and everything a list row
 * needs (cwd, first prompt, creation time) sits at the top of the file.
 */
const HEAD_BYTES = 256 * 1024

/** Read up to HEAD_BYTES from the start of a file ('' if unreadable). */
async function readHead(filePath: string): Promise<string> {
  let handle
  try {
    handle = await open(filePath, 'r')
    const buffer = Buffer.alloc(HEAD_BYTES)
    const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0)
    return buffer.toString('utf8', 0, bytesRead)
  } catch {
    return ''
  } finally {
    await handle?.close()
  }
}

/**
 * Head-derived summary fields per transcript path. Transcripts are
 * append-only, so the head never changes once written; the entry is dropped
 * only if the file shrinks (rewritten). Title and last-activity are NOT cached
 * here — they change, and come from the SDK index / file mtime on every call.
 */
const headCache = new Map<string, { size: number; summary: SessionSummary }>()

/**
 * Build a sessionId -> metadata map from the SDK's session index. The SDK is
 * the source of truth for display titles (custom /rename titles, summaries),
 * which the raw JSONL does not expose conveniently. Failures are non-fatal —
 * callers fall back to the first prompt.
 */
async function sdkTitleMap(): Promise<Map<string, SdkMeta>> {
  const map = new Map<string, SdkMeta>()
  try {
    const sessions = await sdkListSessions()
    for (const session of sessions) {
      map.set(session.sessionId, {
        title: session.customTitle || session.summary || session.firstPrompt,
        gitBranch: session.gitBranch,
        cwd: session.cwd
      })
    }
  } catch {
    // SDK unavailable or no sessions; titles fall back to parsed prompts.
  }
  return map
}

/** Absolute path to the Claude config directory. */
export function claudeConfigDir(): string {
  return process.env.CLAUDE_CONFIG_DIR?.trim() || join(homedir(), '.claude')
}

/** Absolute path to the projects directory holding all session transcripts. */
export function projectsDir(): string {
  return join(claudeConfigDir(), 'projects')
}

async function safeReaddir(dir: string): Promise<string[]> {
  if (!existsSync(dir)) return []
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

/** List every project directory, newest activity first. */
export async function listProjects(): Promise<ProjectSummary[]> {
  const root = projectsDir()
  const entries = await safeReaddir(root)
  const projects: ProjectSummary[] = []

  for (const dirName of entries) {
    const dirPath = join(root, dirName)
    let isDir = false
    try {
      isDir = (await stat(dirPath)).isDirectory()
    } catch {
      isDir = false
    }
    if (!isDir) continue

    const files = (await safeReaddir(dirPath)).filter((f) => f.endsWith('.jsonl'))
    if (files.length === 0) continue

    const mtimes = await Promise.all(
      files.map(async (file) => {
        try {
          return (await stat(join(dirPath, file))).mtimeMs
        } catch {
          return null // unreadable file
        }
      })
    )
    let lastActivity: number | null = null
    let newestFile: string | null = null
    mtimes.forEach((mtime, i) => {
      if (mtime !== null && (lastActivity === null || mtime > lastActivity)) {
        lastActivity = mtime
        newestFile = files[i]
      }
    })

    // Decoding the folder name (dashes -> slashes) is lossy when the real path
    // contains '-' or '.', producing a non-existent directory. resolveCwd reads
    // the true cwd from the head of the newest session instead, preferring
    // whichever recorded cwd actually matches this bucket (a session resumed
    // from a different directory can record other, non-bucket-matching cwds).
    let cwd = decodeProjectDir(dirName)
    if (newestFile) {
      cwd = resolveCwd(await readHead(join(dirPath, newestFile)), dirName, cwd)
    }

    projects.push({ dirName, cwd, sessionCount: files.length, lastActivity })
  }

  projects.sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0))
  return projects
}

/**
 * List sessions within a single project directory, newest first.
 *
 * Reads only the head of each transcript (cached) plus a stat — never the
 * whole file — so this stays fast however large the store grows. That is why
 * summaries carry no message count: counting needs a full parse.
 */
export async function listSessions(projectDir: string): Promise<SessionSummary[]> {
  const dirPath = join(projectsDir(), projectDir)
  const files = (await safeReaddir(dirPath)).filter((f) => f.endsWith('.jsonl'))
  const decodedCwd = decodeProjectDir(projectDir)
  const titlesPromise = sdkTitleMap()

  const summaries = await Promise.all(
    files.map(async (file): Promise<SessionSummary | null> => {
      const sessionId = file.replace(/\.jsonl$/, '')
      const filePath = join(dirPath, file)
      let info
      try {
        info = await stat(filePath)
      } catch {
        return null
      }
      const meta = (await titlesPromise).get(sessionId)

      let cached = headCache.get(filePath)
      if (!cached || info.size < cached.size) {
        const summary = summarizeSession({
          sessionId,
          projectDir,
          raw: await readHead(filePath),
          // A head with no cwd (e.g. a huge first entry): trust the SDK's
          // before the lossy decoded folder name.
          fallbackCwd: meta?.cwd || decodedCwd
        })
        cached = { size: info.size, summary }
        headCache.set(filePath, cached)
      }

      const head = cached.summary
      return {
        ...head,
        // Counted from the head only — meaningless for the whole session.
        messageCount: undefined,
        title: meta?.title ? truncateTitle(meta.title) : head.title,
        gitBranch: meta?.gitBranch,
        createdAt: head.createdAt ?? info.birthtimeMs,
        lastActivity: info.mtimeMs
      }
    })
  )

  const sessions = summaries.filter((s): s is SessionSummary => s !== null)

  // A session's head can record only non-bucket cwds (it started in a
  // subdirectory and the project-root cwd appears later in the file). Resuming
  // with such a cwd makes the SDK look in the wrong bucket, so borrow the cwd
  // of a sibling session that does round-trip to this bucket.
  const matchesBucket = (cwd: string): boolean => encodeProjectDir(cwd) === projectDir
  const bucketCwd = sessions.find((s) => matchesBucket(s.cwd))?.cwd
  if (bucketCwd) {
    for (const session of sessions) {
      if (!matchesBucket(session.cwd)) session.cwd = bucketCwd
    }
  }
  sessions.sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0))
  return sessions
}

/** Set a session's custom title (mirrors /rename). */
export async function renameSession(
  sessionId: string,
  title: string,
  cwd: string
): Promise<void> {
  await sdkRenameSession(sessionId, title, { dir: cwd })
}

/** Permanently delete a session. */
export async function deleteSession(sessionId: string, cwd: string): Promise<void> {
  await sdkDeleteSession(sessionId, { dir: cwd })
}

/** Fork a session at its current point (mirrors /branch); returns the new id. */
export async function forkSession(sessionId: string, cwd: string): Promise<string> {
  const result = await sdkForkSession(sessionId, { dir: cwd })
  return result.sessionId
}

/** Read and parse the full transcript for one session. */
export async function getMessages(
  projectDir: string,
  sessionId: string
): Promise<TranscriptMessage[]> {
  const filePath = join(projectsDir(), projectDir, `${sessionId}.jsonl`)
  let raw = ''
  try {
    raw = await readFile(filePath, 'utf8')
  } catch {
    return []
  }
  return parseTranscript(raw)
}
