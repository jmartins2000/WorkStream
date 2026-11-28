import { describe, expect, it } from 'vitest'
import { guardPreflightRedirect } from './preflightGuard.js'

const answer = (method: string, response: { cancel?: boolean; redirectURL?: string }): unknown => {
  let result: unknown
  guardPreflightRedirect<{ method: string }>((_details, callback) => callback(response))(
    { method },
    (r) => (result = r)
  )
  return result
}

describe('preflight redirect guard', () => {
  it('turns a redirect of a preflight into a cancel', () => {
    expect(answer('OPTIONS', { redirectURL: 'data:text/plain;base64,' })).toEqual({ cancel: true })
  })

  it('leaves redirects of ordinary requests alone', () => {
    const redirect = { redirectURL: 'data:text/plain;base64,' }
    expect(answer('GET', redirect)).toEqual(redirect)
    expect(answer('POST', redirect)).toEqual(redirect)
  })

  it('passes through allow and cancel answers for preflights', () => {
    expect(answer('OPTIONS', {})).toEqual({})
    expect(answer('OPTIONS', { cancel: true })).toEqual({ cancel: true })
  })
})
