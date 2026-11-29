export type ServiceStatus = { service: string; version: string; status: 'ok' }
export type StatusResult = { data: ServiceStatus; requestId: string | null }

export class ApiError extends Error {
  readonly status: number | null
  readonly requestId: string | null
  constructor(message: string, status: number | null = null, requestId: string | null = null) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.requestId = requestId
  }
}

export function normalizeApiBase(value: string): string {
  const url = new URL(value)
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Invalid VITE_API_BASE_URL')
  }
  if (url.pathname.replace(/\/+$/, '') !== '/api/v1') throw new Error('API URL must end in /api/v1')
  return url.toString().replace(/\/+$/, '')
}

function isServiceStatus(value: unknown): value is ServiceStatus {
  if (typeof value !== 'object' || value === null) return false
  const item = value as Record<string, unknown>
  return (
    typeof item.service === 'string' && typeof item.version === 'string' && item.status === 'ok'
  )
}

export async function fetchServiceStatus(
  base: string,
  signal?: AbortSignal,
  fetcher: typeof fetch = fetch,
  timeoutMs = 5000,
): Promise<StatusResult> {
  const controller = new AbortController()
  const abort = () => controller.abort(signal?.reason)
  if (signal?.aborted) abort()
  else signal?.addEventListener('abort', abort, { once: true })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, timeoutMs)
  try {
    const response = await fetcher(`${normalizeApiBase(base)}/status`, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
      cache: 'no-store',
    })
    const requestId = response.headers.get('X-Request-ID')
    if (!response.ok)
      throw new ApiError(`API returned HTTP ${response.status}.`, response.status, requestId)
    let data: unknown
    try {
      data = await response.json()
    } catch (error) {
      if (controller.signal.aborted) throw error
      throw new ApiError('API returned invalid JSON.', response.status, requestId)
    }
    if (!isServiceStatus(data))
      throw new ApiError('Unexpected API response.', response.status, requestId)
    return { data, requestId }
  } catch (error) {
    if (signal?.aborted) throw signal.reason ?? error
    if (timedOut) throw new ApiError('API request timed out. Try again.')
    if (error instanceof ApiError) throw error
    throw new ApiError(
      'Cannot reach the API. Check that the server is running and CORS is configured.',
    )
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}
