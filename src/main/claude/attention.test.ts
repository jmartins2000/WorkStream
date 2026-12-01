import { describe, expect, it } from 'vitest'
import { buildNeedsUserPrompt, parseNeedsUserReply } from './attention.js'

describe('attention (turn ended with background work running)', () => {
  it('only a clear NO keeps the user in their media tab', () => {
    expect(parseNeedsUserReply('NO')).toBe(false)
    expect(parseNeedsUserReply(' no.\n')).toBe(false)
    expect(parseNeedsUserReply('YES')).toBe(true)
    expect(parseNeedsUserReply('Not sure')).toBe(true)
    expect(parseNeedsUserReply('')).toBe(true)
  })

  it('keeps the start and end of a very long message', () => {
    const prompt = buildNeedsUserPrompt('START' + 'x'.repeat(20_000) + 'END')
    expect(prompt).toContain('START')
    expect(prompt).toContain('END')
    expect(prompt.length).toBeLessThan(8_000)
  })
})
