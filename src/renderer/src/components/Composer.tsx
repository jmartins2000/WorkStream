import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent
} from 'react'
import type { ImageAttachment } from '../../../shared/types'
import { imageFilesFrom, imageSrc, toImageAttachment } from '../images'

interface ComposerProps {
  /** True while this composer's cockpit is the pane in front. Each time it
   *  becomes true the input takes focus, so the user can type straight away
   *  when they are brought back from a media tab. */
  active?: boolean
  running: boolean
  disabled: boolean
  commands: string[]
  onSend: (prompt: string, images: ImageAttachment[]) => void
  onCancel: () => void
  /** Move the running command to the background (the CLI's Ctrl+B). */
  onBackground?: () => void
}

/** Normalize a slash-command name to a bare name without the leading slash. */
function bareName(command: string): string {
  return command.startsWith('/') ? command.slice(1) : command
}

/**
 * Prompt input with slash-command autocomplete. Enter sends, Shift+Enter newline.
 *
 * Sending stays available while Claude is working (like the CLI): the message
 * is queued into the live streaming session. While running, the single action
 * button shows Stop — mid-run sends go through Enter.
 */
export function Composer({
  active = true,
  running,
  disabled,
  commands,
  onSend,
  onCancel,
  onBackground
}: ComposerProps): JSX.Element {
  const [value, setValue] = useState('')
  const [images, setImages] = useState<ImageAttachment[]>([])
  const inputRef = useRef<HTMLTextAreaElement>(null)

  // Attach the image files of a paste or drop. Returns true when there were
  // any, so the caller can stop the default handling (which would otherwise
  // insert the file's name or nothing at all).
  const attachImages = (transfer: DataTransfer | null): boolean => {
    const files = imageFilesFrom(transfer)
    if (files.length === 0) return false
    void Promise.all(files.map((file) => toImageAttachment(file).catch(() => null))).then(
      (attached) =>
        setImages((current) => [
          ...current,
          ...attached.filter((image): image is ImageAttachment => image !== null)
        ])
    )
    return true
  }
  // The document-level paste handler below is registered once per activation;
  // it reaches the current attach function through this ref.
  const attachImagesRef = useRef(attachImages)
  attachImagesRef.current = attachImages

  // Take focus whenever the cockpit comes to the front (call-back from a media
  // tab, clicking the Claude tab, app launch). Waits a frame so the pane is
  // visible — a hidden element can't be focused. Skipped while Claude is
  // waiting on a question/approval: that panel is what needs the user then.
  useEffect(() => {
    if (!active || disabled) return
    const frame = requestAnimationFrame(() => inputRef.current?.focus())
    return () => cancelAnimationFrame(frame)
  }, [active, disabled])

  // Keep the prompt box reachable without clicking it. After being called
  // back the user reads and clicks around the conversation, which drops focus
  // — and then dictation tools (e.g. Wispr) find no text field to paste into.
  //  - A plain click in the conversation (nothing selected, no field focused)
  //    hands focus back here. A drag that selects text leaves focus alone so
  //    Cmd+C still copies the selection.
  //  - Pasting or typing while no field is focused goes into the prompt.
  useEffect(() => {
    if (!active || disabled) return
    const isField = (el: Element | null): boolean =>
      el instanceof HTMLElement &&
      (el.tagName === 'INPUT' ||
        el.tagName === 'TEXTAREA' ||
        el.tagName === 'SELECT' ||
        el.isContentEditable)
    const noFieldFocused = (): boolean => !isField(document.activeElement)
    // Modal panels (settings, memory editor, session info) own their own focus.
    const inConversation = (target: EventTarget | null): boolean =>
      target instanceof Element && target.closest('.cockpit__main') !== null

    const onMouseUp = (event: MouseEvent): void => {
      if (!inConversation(event.target)) return
      // After the click's own handlers (buttons, links) have run.
      setTimeout(() => {
        const selection = window.getSelection()
        if (noFieldFocused() && (!selection || selection.isCollapsed)) inputRef.current?.focus()
      }, 0)
    }

    const onPaste = (event: ClipboardEvent): void => {
      if (!noFieldFocused()) return
      if (attachImagesRef.current(event.clipboardData)) {
        event.preventDefault()
        inputRef.current?.focus()
        return
      }
      const text = event.clipboardData?.getData('text/plain')
      if (!text) return
      event.preventDefault()
      setValue((current) => current + text)
      inputRef.current?.focus()
    }

    const onKeyDown = (event: globalThis.KeyboardEvent): void => {
      // A printable key with no field focused: focus the prompt so the
      // character lands in it. Shortcuts (Cmd/Ctrl/Alt) are left alone.
      if (event.key.length !== 1 || event.metaKey || event.ctrlKey || event.altKey) return
      if (noFieldFocused()) inputRef.current?.focus()
    }

    document.addEventListener('mouseup', onMouseUp)
    document.addEventListener('paste', onPaste)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mouseup', onMouseUp)
      document.removeEventListener('paste', onPaste)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [active, disabled])

  // Auto-grow: start at a single line and expand with content, capped so long
  // prompts scroll instead of swallowing the transcript.
  useLayoutEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.style.height = 'auto' // reset so shrinking works too
    const max = Math.round(window.innerHeight * 0.3)
    el.style.height = `${Math.min(el.scrollHeight, max)}px`
    el.style.overflowY = el.scrollHeight > max ? 'auto' : 'hidden'
  }, [value])

  // Show command suggestions while typing a leading slash token (no space yet).
  const suggestions = useMemo(() => {
    if (!value.startsWith('/') || value.includes(' ')) return []
    const query = value.slice(1).toLowerCase()
    return commands
      .map(bareName)
      .filter((name) => name.toLowerCase().startsWith(query))
      .slice(0, 8)
  }, [value, commands])

  // `!` switches the composer into shell mode (like the CLI's bash mode): the
  // text runs as a command instead of being sent to Claude. Make that obvious
  // before Enter is pressed.
  const shellMode = value.startsWith('!')

  const submit = (): void => {
    const trimmed = value.trim()
    if ((!trimmed && images.length === 0) || disabled) return
    // Shell commands take no attachments; keep them for the next message.
    if (trimmed.startsWith('!')) {
      onSend(trimmed, [])
      setValue('')
      return
    }
    onSend(trimmed, images)
    setValue('')
    setImages([])
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      submit()
    }
    // Ctrl+B, as in the CLI: background whatever is running.
    if (event.key === 'b' && event.ctrlKey && !event.metaKey && running && onBackground) {
      event.preventDefault()
      onBackground()
    }
  }

  return (
    <div className={'composer' + (shellMode ? ' composer--shell' : '')}>
      {suggestions.length > 0 && (
        <ul className="command-menu">
          {suggestions.map((name) => (
            <li key={name}>
              <button
                type="button"
                className="command-menu__item"
                onClick={() => setValue(`/${name} `)}
              >
                /{name}
              </button>
            </li>
          ))}
        </ul>
      )}
      {shellMode && (
        <div className="composer__shell-hint">
          <span className="composer__shell-badge">Shell</span>
          Runs as a command in this session's folder. Claude then wakes up and reads the output.
        </div>
      )}
      {images.length > 0 && (
        <div className="composer__attachments">
          {images.map((image, index) => (
            <div key={index} className="composer__attachment">
              <img src={imageSrc(image)} alt={`Attached image ${index + 1}`} />
              <button
                type="button"
                className="composer__attachment-remove"
                title="Remove image"
                onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
      <div
        className="composer__row"
        onDragOver={(event) => {
          if (imageFilesFrom(event.dataTransfer).length > 0) event.preventDefault()
        }}
        onDrop={(event) => {
          if (attachImages(event.dataTransfer)) event.preventDefault()
        }}
      >
        <textarea
          ref={inputRef}
          className="composer__input"
          placeholder={
            running
              ? 'Claude is working — Enter queues a message, Ctrl+B backgrounds what is running…'
              : 'Message Claude…  (/ for commands, ! to run a shell command)'
          }
          value={value}
          onChange={(event) => setValue(event.target.value)}
          onPaste={(event) => {
            if (attachImages(event.clipboardData)) event.preventDefault()
          }}
          onKeyDown={handleKeyDown}
          rows={1}
        />
        <div className="composer__actions">
          {running && !shellMode ? (
            <>
              {onBackground && (
                <button
                  type="button"
                  className="btn btn--ghost"
                  onClick={onBackground}
                  title="Move the running command to the background so Claude carries on and picks up your message now (Ctrl+B)"
                >
                  Background
                </button>
              )}
              <button type="button" className="btn btn--danger" onClick={onCancel}>
                Stop
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn--primary"
              onClick={submit}
              disabled={disabled || (!value.trim() && images.length === 0)}
            >
              {shellMode ? 'Run' : 'Send'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
