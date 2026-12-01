# Claude Code parity roadmap

Tracking how close the in-app cockpit is to the full Claude Code CLI. Goal:
everything from the CLI that makes sense in a desktop GUI, backed by the
Agent SDK. Legend: ✅ done · 🟡 partial · ⬜ planned · 🚫 not applicable to a GUI.

## Conversation & transcript
- ✅ Send prompt, stream response (token-by-token)
- ✅ Markdown rendering (code blocks, lists, tables, links)
- ✅ Tool calls shown as compact chips; runs of routine calls (read / search /
  list / shell) fold into one CLI-style summary line, expandable. File edits,
  subagents, MCP tools and questions always stay visible
- ✅ Thinking blocks (collapsible)
- ✅ Noise curation (task-notifications, command echoes, caveats hidden)
- 🟡 Tool result / output display (expandable in history; live runs pending)
- ⬜ Diffs for Edit/Write (syntax-highlighted)
- ✅ Copy message to clipboard
- ✅ Image paste / attach — paste (Cmd+V) or drop images into the prompt box;
  thumbnails with remove, sent as image blocks, shown in the conversation and
  in history. Large or unusual formats are scaled/re-encoded first

## Sessions
- ✅ List projects & sessions from the shared `~/.claude` store
- ✅ Resume a session, real (/rename) titles, git branch
- ✅ Rename session (`/rename`)
- ✅ Delete session
- ✅ Fork / branch session (`/branch`, `forkSession`)
- ✅ Export transcript (`/export`) to markdown
- ⬜ Search sessions / command history
- ⬜ New-session naming

## Running & control
- ✅ Slash-command autocomplete (from session `init`)
- ✅ Interactive questions (AskUserQuestion) + answers
- ✅ Tool permission prompts (allow once / always / deny)
- ✅ Cancel / interrupt a run
- ✅ Model selector (`/model`) — list inherited from Claude Code for the account,
  with versions ("Default (Opus 5.5)", "Sonnet 5.5", …)
- ✅ Effort / thinking level (`/effort`: low…max; default medium)
- ✅ Output style selector (`/output-style`) — list from Claude Code, default
  Concise, switchable mid-session (applies from the next turn)
- ✅ Permission mode selector (default, acceptEdits, plan, bypassPermissions)
- ✅ Streaming-input session — the runner stays alive across turns/results
- ✅ Background task auto-continue: Bash `run_in_background` keeps the session
  open; the agent resumes and reports when it finishes, and pause-on-finish
  re-fires (pulls you back from Stremio). A turn that ends while a task is
  still running calls you back only if its closing message asks you to do
  something (a quick yes/no check by a small model); otherwise you stay put. Shows a "Background task running…" status.
- ✅ Mid-run model / mode switch — model & permission mode selectors stay live
  during a run and call `setModel`/`setPermissionMode` on the streaming query
  (effort remains start-time-only; the SDK has no mid-run setter for it)
- ✅ Message queuing while running — send a prompt mid-run and it's pushed into
  the live streaming session; the agent picks it up after the tool call in
  flight returns (CLI-style). Send stays enabled alongside Stop while Claude works.
- ✅ Background what's running (Ctrl+B) — a Background button / "Send now" on a
  queued message moves the running command or subagent to the background, so
  the agent carries on and picks up the message at once; the task keeps
  running and reports in when it finishes.
- ✅ Plan mode workflow — ExitPlanMode renders a dedicated plan review (full
  markdown) with Approve & execute / Approve with auto-accept edits / Keep
  planning; approval flips the live session out of plan mode
- ✅ Remote Control — settings toggle starts new sessions with the
  `remoteControlAtStartup` bridge so they appear on claude.ai/code; local
  command output (e.g. `/remote-control`'s link) now renders in the transcript
- ✅ Shell commands (`!command`) — a prompt starting with `!` runs in the user's
  login shell from the session cwd; output shows in the transcript and Claude
  is woken with it (like the CLI). Shell blocks also render in history
- ⬜ Background tasks panel (`/tasks`) — list/controls view; auto-continue already works

## Context & cost
- ✅ Per-run cost + token usage (`/cost`, `/usage`) from the result message
- ✅ Context window usage meter (`/context`) — Session panel shows total/max,
  percentage bar and the per-category breakdown from `getContextUsage()`
- ✅ Compact conversation (`/compact`) — cockpit-bar button; compact boundaries
  render as system notes in the transcript
- ✅ Memory / CLAUDE.md viewing & editing (`/memory`) — modal editor for the
  project and user files

## Tools & integrations
- ✅ All built-in tools run via the SDK (Bash, Read, Edit, Write, Grep, …)
- ✅ Read-only tools auto-allowed to cut prompt noise
- ⬜ Todo / task list panel (TaskCreate/TaskList)
- 🟡 MCP servers status (`/mcp`) — Session panel lists servers with status,
  scope, tool counts and errors; per-server toggle/auth still pending
- ✅ Subagents view (`/agents`) — Session panel lists available agents
- ✅ Custom skills / commands surfaced explicitly (`/skills`) — Session panel
  lists every command with description + argument hint, filterable
- ⬜ Hooks (settings-driven)

## Config & UX
- ✅ Settings panel (`/config`) — theme, default model/effort/permission mode/
  output style for new conversations, remote-control toggle, watchdog timing,
  call-back chime on/off
- ⬜ Permission rules editor (`/permissions`)
- ⬜ Checkpoints / rewind (`/rewind`)
- 🟡 Keyboard shortcuts (Esc interrupts a run; more planned)
- 🚫 Terminal-only: fullscreen TUI, vim mode, status line, voice, IDE
  integrations, `/teleport`, `/desktop`, color/theme of the prompt bar

## Notes
- The runner now uses the SDK's **streaming-input mode** (async-generator
  prompt) and keeps one live session per conversation, which is what unlocked
  background-task auto-continuation. The remaining "advanced control" items
  (mid-run switches, queuing, images, plan mode) build on this same foundation —
  the SDK control methods (`setModel`, `setPermissionMode`, `interrupt`,
  priority queuing on input messages) are now reachable.
- This file is the source of truth for parity progress — update it as items land.
