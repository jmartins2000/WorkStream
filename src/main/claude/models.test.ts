import { describe, expect, it, vi } from 'vitest'

vi.mock('./runner.js', () => ({ packagedClaudeExecutable: () => undefined }))
vi.mock('./sessions.js', () => ({ claudeConfigDir: () => '/nonexistent' }))
const { toModelOptions } = await import('./models.js')

describe('model options from Claude Code', () => {
  it('names the model behind "default" and keeps the others as given', () => {
    const options = toModelOptions([
      { value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.5 · Best for everyday, complex tasks' },
      { value: 'sonnet', displayName: 'Sonnet 5.5', description: 'Most efficient for simpler tasks' },
      { value: 'sonnet', displayName: 'duplicate', description: '' }
    ])
    expect(options).toEqual([
      { value: 'default', label: 'Default (Opus 5.5)', description: 'Best for everyday, complex tasks' },
      { value: 'sonnet', label: 'Sonnet 5.5', description: 'Most efficient for simpler tasks' }
    ])
  })

  it('labels Default with the model configured in Claude Code settings', () => {
    const rows = [
      { value: 'default', displayName: 'Default (recommended)', description: 'Opus 5.5 · Best' },
      { value: 'fable', resolvedModel: 'claude-fable-5-2', displayName: 'Fable 5.2', description: '' }
    ]
    expect(toModelOptions(rows, 'fable')[0].label).toBe('Default (Fable 5.2)')
    expect(toModelOptions(rows, 'claude-fable-5-2')[0].label).toBe('Default (Fable 5.2)')
    expect(toModelOptions(rows, 'some-custom-id')[0].label).toBe('Default (some-custom-id)')
  })

  it('falls back to a plain "Default" when the description is missing', () => {
    expect(toModelOptions([{ value: 'default', displayName: 'Default', description: '' }])[0].label).toBe('Default')
  })
})
