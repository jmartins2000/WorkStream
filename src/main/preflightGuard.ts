/**
 * Guard against an Electron crash: answering a CORS preflight with a redirect.
 *
 * `webRequest.onBeforeRequest` listeners may answer with `{ redirectURL }`.
 * For a CORS preflight (an OPTIONS request the browser sends on its own before
 * a cross-origin request with custom headers) Electron 42 has no client to
 * deliver that redirect to and dereferences a null pointer in
 * `ProxyingURLLoaderFactory::InProgressRequest::HandleBeforeRequestRedirect`,
 * taking the whole app down (the non-header-client path checks
 * `for_cors_preflight_`; the header-client path, used here, does not).
 *
 * It hit in practice on a signed-in YouTube: its requests carry auth headers,
 * so they are preflighted, and the ad blocker answers some ad hosts with a
 * redirect to an empty `data:` resource.
 *
 * A preflight cannot be redirected anyway (browsers treat that as a failure),
 * so cancelling it has the same effect for the page — the request is blocked —
 * without the crash. Kept free of Electron imports so it is unit-testable.
 */

interface BeforeRequestDetails {
  method: string
}

interface BeforeRequestResponse {
  cancel?: boolean
  redirectURL?: string
}

type BeforeRequestListener<D extends BeforeRequestDetails> = (
  details: D,
  callback: (response: BeforeRequestResponse) => void
) => void

/** Wrap an onBeforeRequest listener so it never redirects a preflight. */
export function guardPreflightRedirect<D extends BeforeRequestDetails>(
  listener: BeforeRequestListener<D>
): BeforeRequestListener<D> {
  return (details, callback) => {
    if (details.method !== 'OPTIONS') {
      listener(details, callback)
      return
    }
    listener(details, (response) => {
      callback(response?.redirectURL ? { cancel: true } : response)
    })
  }
}
