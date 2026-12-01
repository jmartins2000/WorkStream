import { useCallback, useEffect, useRef, useState } from 'react'
import { shellBlockMarkdown } from '../../shared/shell'
import type {
  ImageAttachment,
  InputRequest,
  MessagePart,
  InputResponse,
  RunEvent,
  RunSettings,
  RunUsage,
  TranscriptMessage
} from '../../shared/types'

export type RunStatus = 'idle' | 'running' | 'awaiting-input' | 'done' | 'error'

/** A background task (Bash run_in_background or SDK sub-agent) tracked for the watchdog. */
export interface BackgroundTask {
  taskId: string
  description: string
  /** 'process' for shell commands, 'agent' for sub-agents (heuristic). */
  kind: 'process' | 'agent'
  /** Epoch ms when the taskStarted event arrived. */
  startedAt: number
  /** When true the watchdog will never fire for this task again. */
  dismissedWatchdog: boolean
  /** Epoch ms until which watchdog alerts are snoozed, or null. */
  snoozedUntil: number | null
}

export interface UseClaudeRun {
  status: RunStatus
  messages: TranscriptMessage[]
  streamingText: string
  /** Prompts sent while Claude was mid-turn, not yet picked up. They join the
   *  transcript when the CLI starts the turn that includes them. */
  queuedPrompts: string[]
  sessionId: string | null
  /** Id of the live streaming session, if any — needed for control APIs
   *  (/context, /mcp, mid-run switches). Null when no session is live. */
  runId: string | null
  error: string | null
  /** Slash commands available in the current session (from the init event). */
  commands: string[]
  /** A pending question/permission Claude is waiting on, if any. */
  pendingRequest: InputRequest | null
  /** True while any background task is still running. */
  backgroundActive: boolean
  /** All currently tracked background tasks for this session. */
  backgroundTasks: BackgroundTask[]
  /** Cost/token usage from the most recent completed run, if any. */
  usage: RunUsage | null
  setMessages: (messages: TranscriptMessage[], sessionId: string | null) => void
  start: (
    prompt: string,
    cwd: string,
    settings?: RunSettings,
    remoteControl?: boolean,
    images?: ImageAttachment[]
  ) => Promise<void>
  /** Make sure a live streaming session exists for the open conversation
   *  (warm-opens one with no prompt if needed), so the control APIs
   *  (/context, /mcp, …) work before the first message is sent. */
  ensureSession: (cwd: string, settings?: RunSettings, remoteControl?: boolean) => Promise<void>
  cancel: () => void
  /** Move the running foreground command/subagent to the background (the
   *  CLI's Ctrl+B): Claude carries on at once and picks up queued messages,
   *  while the task keeps running and reports in when it finishes. */
  backgroundRunning: () => void
  /** Run a `!command` in the shell from `cwd`: its output shows in the
   *  transcript and is sent to Claude, which wakes up to read it (like the CLI). */
  runShell: (
    command: string,
    cwd: string,
    settings?: RunSettings,
    remoteControl?: boolean
  ) => Promise<void>
  /** Reply to the pending input request. */
  respond: (response: InputResponse) => void
  /** Remove a task from monitoring and interrupt Claude's current turn. */
  killTask: (taskId: string) => void
  /** Snooze watchdog alerts for a task until now + durationMs. */
  snoozeTask: (taskId: string, durationMs: number) => void
  /** Stop watchdog alerts for a task permanently (task stays tracked). */
  dismissTask: (taskId: string) => void
}

/** A prompt sent mid-turn, waiting to be picked up. */
interface QueuedPrompt {
  text: string
  images: ImageAttachment[]
}

/** The parts of a user message: attached images first, then its text. */
function userParts(text: string, images: ImageAttachment[]): MessagePart[] {
  return [
    ...images.map((image) => ({ kind: 'image' as const, ...image })),
    ...(text ? [{ kind: 'text' as const, text }] : [])
  ]
}

/** One-line label for a queued prompt (the queue list shows text only). */
function queuedLabel(prompt: QueuedPrompt): string {
  const count = prompt.images.length
  const note = count ? `[${count} image${count === 1 ? '' : 's'}]` : ''
  return [prompt.text, note].filter(Boolean).join(' ')
}

/** Heuristic: does the description look like a shell command? */
const SHELL_CMD_RE = /^(npm|npx|node|python3?|ruby|cargo|go |make|bash|sh |curl|wget|cd |ls |git |grep|find|cat |echo|mkdir|cp |mv |rm |touch|chmod|docker|kubectl|yarn|pnpm)/i

function inferTaskKind(description: string): 'process' | 'agent' {
  return SHELL_CMD_RE.test(description.trim()) ? 'process' : 'agent'
}

/**
 * Manages a single logical Claude Code conversation: transcript, streaming run,
 * interactive prompts, and lifecycle. `onAttention` fires whenever Claude needs
 * the user — either it finished or it is asking a question / requesting
 * permission — so the app can pause Stremio and surface the cockpit.
 */
export function useClaudeRun(onAttention: () => void): UseClaudeRun {
  const [status, setStatus] = useState<RunStatus>('idle')
  const [messages, setMessagesState] = useState<TranscriptMessage[]>([])
  const [streamingText, setStreamingText] = useState('')
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [commands, setCommands] = useState<string[]>([])
  const [pendingRequest, setPendingRequest] = useState<InputRequest | null>(null)
  const [backgroundTasks, setBackgroundTasks] = useState<BackgroundTask[]>([])
  const [usage, setUsage] = useState<RunUsage | null>(null)

  // Derived: any task still running
  const backgroundActive = backgroundTasks.length > 0

  const activeRunId = useRef<string | null>(null)
  // State mirror of activeRunId so components can react to it (panels that
  // need the live session's control APIs).
  const [runId, setRunId] = useState<string | null>(null)

  // Prompts pushed while a turn was in flight. The CLI queues them and starts
  // a fresh turn per queued prompt once the current one ends (verified: no
  // mid-turn steering, no user-message echo in the stream). The ref is the
  // source of truth (event handlers read it synchronously); the state mirrors
  // it for rendering.
  const queueRef = useRef<QueuedPrompt[]>([])
  const [queuedPrompts, setQueuedPrompts] = useState<string[]>([])

  // sessionId mirror, for callbacks that outlive the render they were made in.
  const sessionIdRef = useRef<string | null>(sessionId)
  useEffect(() => {
    sessionIdRef.current = sessionId
  }, [sessionId])

  // Task-list mirror: the event handler must know whether background work is
  // still running when a turn completes.
  const tasksRef = useRef<BackgroundTask[]>(backgroundTasks)
  useEffect(() => {
    tasksRef.current = backgroundTasks
  }, [backgroundTasks])

  // The text Claude closed the current turn with, and a counter that
  // invalidates a pending "does this need the user?" check once things move on.
  const lastAssistantTextRef = useRef('')
  const turnCounterRef = useRef(0)

  // status mirror so callbacks can read the current value without re-binding.
  const statusRef = useRef<RunStatus>(status)
  useEffect(() => {
    statusRef.current = status
  }, [status])

  /** Move all queued prompts into the transcript (they've been consumed). */
  const flushQueue = (): void => {
    if (queueRef.current.length === 0) return
    const queued = queueRef.current
    queueRef.current = []
    setQueuedPrompts([])
    setMessagesState((prev) => [
      ...prev,
      ...queued.map((prompt, i) => ({
        id: `user-${Date.now()}-${i}`,
        role: 'user' as const,
        parts: userParts(prompt.text, prompt.images),
        timestamp: Date.now()
      }))
    ])
  }
  const onAttentionRef = useRef(onAttention)
  useEffect(() => {
    onAttentionRef.current = onAttention
  }, [onAttention])

  useEffect(() => {
    const unsubscribe = window.claude.onRunEvent((event: RunEvent) => {
      if (event.runId !== activeRunId.current) return

      switch (event.type) {
        case 'started':
          if (event.sessionId) setSessionId(event.sessionId)
          turnCounterRef.current++
          lastAssistantTextRef.current = ''
          // A new turn began — any prompts queued mid-run are part of it now,
          // so this is where they join the transcript.
          flushQueue()
          break

        case 'toolResult':
          // The CLI injects messages queued mid-turn right after a tool
          // returns — so this is where they join the conversation. (A message
          // queued when no tool call is left starts its own turn instead and
          // is flushed by that turn's 'started'.)
          flushQueue()
          break

        case 'slashCommands':
          setCommands(event.commands)
          break

        case 'delta':
          // A new turn may begin on its own (background-task continuation):
          // reflect that we're working again unless we're blocked on input.
          setStatus((s) => (s === 'awaiting-input' ? s : 'running'))
          setStreamingText((prev) => prev + event.text)
          break

        case 'message':
          setStatus((s) => (s === 'awaiting-input' ? s : 'running'))
          setStreamingText('')
          setMessagesState((prev) => [...prev, event.message])
          if (event.message.role === 'assistant') {
            const text = event.message.parts
              .filter((part) => part.kind === 'text')
              .map((part) => (part.kind === 'text' ? part.text : ''))
              .join('\n')
            if (text.trim()) lastAssistantTextRef.current = text
          }
          break

        case 'needsInput':
          setPendingRequest(event.request)
          setStatus('awaiting-input')
          onAttentionRef.current()
          break

        case 'usage':
          setUsage(event.usage)
          break

        case 'taskStarted':
          setBackgroundTasks((prev) => [
            ...prev,
            {
              taskId: event.taskId,
              description: event.description,
              kind: inferTaskKind(event.description),
              startedAt: Date.now(),
              dismissedWatchdog: false,
              snoozedUntil: null
            }
          ])
          break

        case 'taskCompleted':
          setBackgroundTasks((prev) => prev.filter((t) => t.taskId !== event.taskId))
          break

        case 'error':
          setError(event.message)
          break

        case 'completed': {
          // A single turn ended. The streaming session stays alive, so we keep
          // activeRunId — the agent can continue (e.g. when a background task
          // finishes) and the user can send a follow-up without resuming.
          if (event.sessionId) setSessionId(event.sessionId)
          setStreamingText((trailing) => {
            if (trailing.trim()) {
              setMessagesState((prev) => [
                ...prev,
                {
                  id: `stream-${Date.now()}`,
                  role: 'assistant',
                  parts: [{ kind: 'text', text: trailing }],
                  timestamp: Date.now()
                }
              ])
            }
            return ''
          })
          // Prompts still queued here were sent with no tool call left in the
          // turn, so the CLI starts a new turn for them — don't flip to done
          // or grab the user's attention in between. Safety net: if no new
          // turn begins shortly, they were consumed some other way; settle the
          // UI rather than leave a "queued" bubble and a busy status forever.
          if (queueRef.current.length > 0) {
            setPendingRequest(null)
            const turn = turnCounterRef.current
            const ok = event.ok
            setTimeout(() => {
              if (turn !== turnCounterRef.current || queueRef.current.length === 0) return
              flushQueue()
              setStatus(ok ? 'done' : 'error')
              onAttentionRef.current()
            }, 5000)
            break
          }
          setStatus(event.ok ? 'done' : 'error')
          setPendingRequest(null)
          // Background work (shell command or subagent) still running: normally
          // leave the user in their media tab — the agent auto-continues when
          // the task reports in, and the watchdog covers stale ones. But Claude
          // sometimes ends such a turn by asking for something only the user
          // can do ("approve the prompt on your phone"), so check what it
          // actually said before deciding to stay quiet.
          if (event.ok && tasksRef.current.length > 0) {
            const closing = lastAssistantTextRef.current
            const turn = ++turnCounterRef.current
            void window.claude
              .messageNeedsUser(closing)
              .catch(() => true)
              .then((needsUser) => {
                // Skip if things moved on meanwhile (new turn, or it finished
                // for real — that completion handles its own call-back).
                if (needsUser && turn === turnCounterRef.current && statusRef.current === 'done') {
                  onAttentionRef.current()
                }
              })
            break
          }
          onAttentionRef.current()
          break
        }

        case 'closed':
          // The session itself ended; a fresh send will start/resume a new one.
          // Flush any still-queued prompts so the text isn't silently lost.
          flushQueue()
          if (event.sessionId) setSessionId(event.sessionId)
          setBackgroundTasks([])
          setPendingRequest(null)
          activeRunId.current = null
          setRunId(null)
          break
      }
    })
    return unsubscribe
  }, [])

  const setMessages = useCallback((next: TranscriptMessage[], nextSessionId: string | null) => {
    // Switching conversations: tear down any live streaming session first.
    if (activeRunId.current) {
      void window.claude.endRun(activeRunId.current)
      activeRunId.current = null
      setRunId(null)
    }
    setMessagesState(next)
    setSessionId(nextSessionId)
    setStreamingText('')
    setError(null)
    setStatus('idle')
    setPendingRequest(null)
    setBackgroundTasks([])
    queueRef.current = []
    setQueuedPrompts([])
  }, [])

  const start = useCallback(
    async (
      prompt: string,
      cwd: string,
      settings?: RunSettings,
      remoteControl?: boolean,
      images: ImageAttachment[] = []
    ) => {
      const trimmed = prompt.trim()
      if (!trimmed && images.length === 0) return

      // Sent while a turn is in flight: the CLI queues it and runs it as the
      // next turn. Keep it out of the transcript until then — it renders as a
      // dimmed "queued" entry and joins the history at its injection point.
      if (activeRunId.current && statusRef.current === 'running') {
        queueRef.current = [...queueRef.current, { text: trimmed, images }]
        setQueuedPrompts(queueRef.current.map(queuedLabel))
        await window.claude.sendMessage(activeRunId.current, trimmed, images)
        return
      }

      const userMessage: TranscriptMessage = {
        id: `user-${Date.now()}`,
        role: 'user',
        parts: userParts(trimmed, images),
        timestamp: Date.now()
      }
      setMessagesState((prev) => [...prev, userMessage])
      setError(null)
      setStatus('running')

      // Push into the live session if one exists; otherwise open a new one
      // (resuming the on-disk session when we have its id).
      if (activeRunId.current) {
        await window.claude.sendMessage(activeRunId.current, trimmed, images)
      } else {
        setStreamingText('')
        const started = await window.claude.startRun({
          prompt: trimmed,
          images,
          cwd,
          resumeSessionId: sessionId ?? undefined,
          settings,
          remoteControl
        })
        activeRunId.current = started.runId
        setRunId(started.runId)
      }
    },
    [sessionId]
  )

  // Open a warm streaming session (no prompt) so control APIs work before the
  // first message. Status stays as-is — nothing is running yet; the first real
  // send pushes into this same session.
  const ensureSession = useCallback(
    async (cwd: string, settings?: RunSettings, remoteControl?: boolean) => {
      if (activeRunId.current || !cwd) return
      const started = await window.claude.startRun({
        prompt: '',
        cwd,
        resumeSessionId: sessionId ?? undefined,
        settings,
        remoteControl
      })
      activeRunId.current = started.runId
      setRunId(started.runId)
    },
    [sessionId]
  )

  const runShell = useCallback(
    async (command: string, cwd: string, settings?: RunSettings, remoteControl?: boolean) => {
      const trimmed = command.trim()
      if (!trimmed || !cwd) return
      const id = `shell-${Date.now()}`
      const block = (body: string): TranscriptMessage => ({
        id,
        role: 'system',
        parts: [{ kind: 'text', text: shellBlockMarkdown(trimmed, body) }],
        timestamp: Date.now()
      })
      setMessagesState((prev) => [...prev, block('(running…)')])
      let record: string
      try {
        const { result, context } = await window.claude.runShellCommand(trimmed, cwd)
        record = context
        const status = result.timedOut
          ? '(timed out)'
          : result.exitCode !== 0
            ? `(exit code ${result.exitCode ?? 'unknown'})`
            : ''
        const body = [result.stdout, result.stderr, status].filter(Boolean).join('\n')
        setMessagesState((prev) => prev.map((m) => (m.id === id ? block(body || '(no output)') : m)))
      } catch (err) {
        const reason = err instanceof Error ? err.message : String(err)
        setMessagesState((prev) =>
          prev.map((m) => (m.id === id ? block(`(could not run: ${reason})`) : m))
        )
        return
      }

      // Hand the result to Claude and wake it, as the CLI does: the record is
      // the whole user turn. Mid-turn it is queued by the CLI like any other
      // message (silently — the block above already shows it).
      setError(null)
      if (activeRunId.current) {
        if (statusRef.current !== 'running' && statusRef.current !== 'awaiting-input') {
          setStatus('running')
        }
        await window.claude.sendMessage(activeRunId.current, record)
      } else {
        setStatus('running')
        setStreamingText('')
        const started = await window.claude.startRun({
          prompt: record,
          cwd,
          resumeSessionId: sessionIdRef.current ?? undefined,
          settings,
          remoteControl
        })
        activeRunId.current = started.runId
        setRunId(started.runId)
      }
    },
    []
  )

  const cancel = useCallback(() => {
    if (activeRunId.current) window.claude.cancelRun(activeRunId.current)
  }, [])

  const backgroundRunning = useCallback(() => {
    if (activeRunId.current) void window.claude.backgroundRunningTasks(activeRunId.current)
  }, [])

  const respond = useCallback(
    (response: InputResponse) => {
      if (!pendingRequest) return
      void window.claude.respondInput(pendingRequest.requestId, response)
      // Plan approval flips the session out of plan mode (like the CLI).
      if (response.kind === 'permission' && response.setMode && activeRunId.current) {
        void window.claude.setRunPermissionMode(activeRunId.current, response.setMode)
      }
      setPendingRequest(null)
      setStatus('running')
    },
    [pendingRequest]
  )

  const killTask = useCallback(
    (taskId: string) => {
      // Optimistic removal; the runner's 'stopped' notification is idempotent.
      setBackgroundTasks((prev) => prev.filter((t) => t.taskId !== taskId))
      // Stop just this task (shell or subagent) — the session and any other
      // background work keep running.
      if (activeRunId.current) void window.claude.stopTask(activeRunId.current, taskId)
    },
    []
  )

  const snoozeTask = useCallback((taskId: string, durationMs: number) => {
    setBackgroundTasks((prev) =>
      prev.map((t) =>
        t.taskId === taskId ? { ...t, snoozedUntil: Date.now() + durationMs } : t
      )
    )
  }, [])

  const dismissTask = useCallback((taskId: string) => {
    setBackgroundTasks((prev) =>
      prev.map((t) => (t.taskId === taskId ? { ...t, dismissedWatchdog: true } : t))
    )
  }, [])

  return {
    status,
    messages,
    streamingText,
    queuedPrompts,
    sessionId,
    runId,
    error,
    commands,
    pendingRequest,
    backgroundActive,
    backgroundTasks,
    usage,
    setMessages,
    start,
    ensureSession,
    cancel,
    backgroundRunning,
    runShell,
    respond,
    killTask,
    snoozeTask,
    dismissTask
  }
}
