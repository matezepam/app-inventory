export const priorities = ['low', 'medium', 'high'] as const
export const statuses = ['pending', 'in-transit', 'received'] as const
export const colors = ['Black', 'White', 'Blue', 'Yellow', 'Red', 'Green', 'Gray', 'Beige', 'Brown', 'Pink']
export const categories = ['Tops', 'Bottoms', 'Outerwear', 'Dresses', 'Accessories', 'Footwear']

export const photoSlots = [
  { key: 'front', label: 'Front' },
  { key: 'back', label: 'Back' },
  { key: 'detail', label: 'Detail' },
  { key: 'on-model', label: 'On model' }
] as const
export type PhotoSlot = typeof photoSlots[number]['key']
export type Photos = Partial<Record<PhotoSlot, string>>

export type Draft = {
  name: string
  observations?: string
  sku: string
  category: string
  color: string
  size: string
  stock: number
  priority: typeof priorities[number]
  status: typeof statuses[number]
  images: Photos
  image?: string | null
  attributes: Record<string, unknown>
}
export type Product = Draft & { id: string; version: number; created: string; deleted: boolean }
export type Action = 'create' | 'edit' | 'delete' | 'revert'
export type ReviewRequest =
  | { action: 'create'; data: Draft }
  | { action: 'edit'; id: string; version: number; data: Draft }
  | { action: 'delete'; id: string; version: number }
  | { action: 'revert'; event: string }
export type Review = { token: string; action: Action; product: string; before: Product | null; after: Draft | null }
export type Employee = { id: string; username: string; name: string; role: "admin" | "manager"; active: boolean }
export type Session = { csrf: string; employee: Employee | null }
export type Event = { actor?: Pick<Employee, "id" | "name" | "username">; id: string; product: string; action: Action; happened: string; before: Product | null; after: Product }
export type Page<T> = { items: T[]; total: number; limit: number }
export type Summary = { products: number; units: number; low: number; transit: number }

let csrf = ''
let sessionRequest: Promise<Session> | undefined
export function productPhotos(product: Draft | null): Photos {
  return product?.images ?? (product?.image ? { front: product.image } : {})
}

export const endpoint = (path: string) => `/api${path}`

export function getSession(): Promise<Session> {
  sessionRequest ??= api<Session>('/session').then(session => {
    csrf = session.csrf
    return session
  }).finally(() => { sessionRequest = undefined })
  return sessionRequest
}

export async function signIn(username: string, password: string, website = '') {
  await api<void>('/login', { method: 'POST', body: new URLSearchParams({ username, password, website }) })
  return getSession()
}

export const label = (value: string) => value.replaceAll('-', ' ').replace(/^./, letter => letter.toUpperCase())
export const slug = (value: string) => value.trim().toLowerCase().replace(/\s+/g, '-')

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers)
  if (options?.method && options.method !== 'GET') headers.set('X-CSRF-TOKEN', csrf)
  const response = await fetch(endpoint(path), { ...options, headers, cache: 'no-store' })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    if (response.status === 401 && path !== '/login') window.dispatchEvent(new globalThis.Event('session-expired'))
    throw new Error(body?.message ?? `Request failed (${response.status}).`)
  }
  if (!response.headers.get('content-type')?.includes('application/json')) return undefined as T
  return response.json() as Promise<T>
}

export function post<T>(path: string, body?: unknown) {
  return api<T>(path, {
    method: 'POST',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body)
  })
}

const storeDate = new Intl.DateTimeFormat('en-EC', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Guayaquil'
})

export const productDate = (time: string) => storeDate.format(new Date(time))
