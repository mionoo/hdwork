import { API_URL } from "@/config/api"

export type Order = {
  id: number
  has_results?: boolean | number
  ticket_number: string | null
  service_number: string | null
  sto: string | null
  description: string | null
  telegram_username: string | null

  telegram_group_id: number
  telegram_group: string
  telegram_group_category: "LOGIC" | "PENGAWALAN"

  city_id: number
  city_name: string

  segment_id: number
  segment_code: string

  order_type: string
  point_value: number

  status:
    | "WAITING"
    | "IN_PROGRESS"
    | "ESCALATED"
    | "DONE"

  performance_owner_id: number | null
  performance_owner_name: string | null

  created_at: string
  completed_at: string | null
  unread_reply_count?: number
}

export type OrderRawMessage = {
  id: number
  telegram_group: string
  raw_message: string | null
  source_photos?: Array<{ id: number }>
  telegram_conversation?: TelegramOrderReply[]
}

type OrdersResponse = {
  success: boolean
  total: number
  data: Order[]
}

export async function getOrders(
  token: string,
  filters: {
    activeOnly?: boolean
    cityId?: string
    segmentId?: string
    groupId?: string
    groupIds?: number[]
  } = {},
  signal?: AbortSignal,
): Promise<Order[]> {
  const query = new URLSearchParams()

  if (filters.activeOnly) query.set("active_only", "1")
  if (filters.cityId) query.set("city_id", filters.cityId)
  if (filters.segmentId) query.set("segment_id", filters.segmentId)
  if (filters.groupId) query.set("telegram_group_id", filters.groupId)
  if (filters.groupIds?.length) query.set("telegram_group_ids", filters.groupIds.join(","))

  const queryString = query.toString()

  const response = await fetch(
    `${API_URL}/orders${queryString ? `?${queryString}` : ""}`,
    {
      signal,
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  )

  const result: OrdersResponse =
    await response.json()

  if (!response.ok) {
    throw new Error(response.status === 403 && filters.groupIds
      ? "Akses grup berubah. Muat ulang halaman untuk memperbarui pilihan."
      : "Gagal mengambil data order")
  }

  return result.data
}

export async function getOrderRawMessage(
  token: string,
  orderId: number,
): Promise<OrderRawMessage> {
  const response = await fetch(
    `${API_URL}/orders/${orderId}`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  )

  const result = await response.json()

  if (!response.ok) {
    throw new Error(result.message || "Gagal mengambil pesan asli")
  }

  return result.data
}

export type OrderAssignment = {
  id: number
  user_id: number
  user_name: string
  assigned_at: string
  released_at: string | null
  release_reason: string | null
}

export type OrderEvent = {
  id: number
  event_type: string
  actor_type: string
  actor_user_id: number | null
  actor_name: string | null
  target_user_id: number | null
  target_name: string | null
  created_at: string
}

export type OrderNote = {
  id: number
  event_id: number | null
  user_id: number
  user_name: string
  note_type: string
  content: string
  created_at: string
}

export type OrderResultFile = {
  id: number
  file_name: string
  file_url: string
  mime_type: string | null
  file_size: number | null
  telegram_file_id: string | null
  created_at: string
}

export type TelegramDeliveryStatus = "pending" | "sending" | "sent" | "failed" | "unknown"

type TelegramDelivery = {
  delivered?: boolean
  pending?: boolean
  delivery_status?: TelegramDeliveryStatus
}

export function orderDeliveryNotice(saved: string, delivery?: TelegramDelivery | null) {
  if (delivery?.delivered === true) return { warning: false, message: `${saved}. Hasil terkirim ke Telegram.` }
  if (delivery?.pending || delivery?.delivery_status === "pending" || delivery?.delivery_status === "sending") {
    return { warning: false, message: `${saved}. Pengiriman Telegram masuk antrean.` }
  }
  if (delivery) return { warning: true, message: `${saved}. Pengiriman Telegram belum terkonfirmasi. Periksa grup sebelum mengirim ulang.` }
  return { warning: false, message: `${saved}.` }
}

export type OrderResult = {
  id: number
  user_id: number
  user_name: string
  content: string | null
  telegram_chat_id: number | null
  telegram_message_id: number | null
  telegram_delivery_status?: TelegramDeliveryStatus | null
  created_at: string
  files: OrderResultFile[]
}

export type TelegramOrderReply = {
  id: number
  sender_name: string
  content: string | null
  reply_excerpt: string | null
  sent_at: string
  album_id: string | null
  media_kind: string | null
  file_name: string | null
  file_size: number | null
  is_outbound?: 0 | 1
}

export function latestIncomingReplyId(replies: TelegramOrderReply[] = []): string | null {
  const latestId = replies.reduce((latest, reply) =>
    reply.is_outbound ? latest : Math.max(latest, Number(reply.id)), 0)
  return latestId > 0 ? String(latestId) : null
}

export async function markTelegramConversationRead(token: string, orderId: number, throughId: string) {
  const response = await fetch(`${API_URL}/orders/${orderId}/conversation/read`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ through_id: throughId }),
  })
  if (!response.ok) throw new Error("Status baca belum dapat disimpan. Buka percakapan lagi untuk mencoba ulang.")
}

export async function sendTelegramOrderReply(token: string, orderId: number, messageId: number, content: string, file: File | null) {
  const body = new FormData()
  body.append("content", content)
  if (file) body.append("file", file)
  const response = await fetch(`${API_URL}/orders/${orderId}/conversation/${messageId}/reply`, {
    method: "POST", headers: { Authorization: `Bearer ${token}` }, body,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.success) {
    throw new Error(result?.message || "Pengiriman belum dapat dikonfirmasi. Periksa grup Telegram sebelum mengirim ulang.")
  }
  return result.data as { replies?: TelegramOrderReply[]; warning?: string; delivery_id?: string }
}

export async function getTelegramReplyDelivery(token: string, orderId: number, deliveryId: string, signal: AbortSignal) {
  const response = await fetch(`${API_URL}/orders/${orderId}/conversation-deliveries/${deliveryId}`, {
    headers: { Authorization: `Bearer ${token}` }, signal,
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.success) throw new Error(result?.message || "Status balasan tidak dapat dimuat.")
  return result.data as { delivery_status: TelegramDeliveryStatus; replies?: TelegramOrderReply[]; warning?: string }
}

export type OrderDetail = {
  order: Order & {
    old_ont_serial?: string | null
    new_ont_serial?: string | null
    valin_id?: string | null
    raw_message?: string
    source_photos?: Array<{ id: number }>
  }

  assignments: OrderAssignment[]
  events: OrderEvent[]
  notes: OrderNote[]
  results: OrderResult[]
  telegram_conversation?: TelegramOrderReply[]
}

export type ReassignTarget = {
  id: number
  name: string
  username: string
  active_orders: number
}

export async function getOrderDetail(
  token: string,
  orderId: number,
): Promise<OrderDetail> {
  const response = await fetch(
    `${API_URL}/orders/${orderId}/detail`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  )

  const result = await response.json()

  if (!response.ok) {
    throw new Error(
      result.message ||
        "Gagal mengambil detail order",
    )
  }

  return result.data
}

export async function claimOrder(
  token: string,
  orderId: number,
) {
  const response = await fetch(
    `${API_URL}/orders/${orderId}/claim`,
    {
      method: "POST",

      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
    },
  )

  const result = await response.json()

  if (!response.ok) {
    throw new Error(
      result.message || "Gagal claim order",
    )
  }

  return result.data
}

export async function getReassignTargets(
  token: string,
  orderId: number,
): Promise<ReassignTarget[]> {
  const response = await fetch(
    `${API_URL}/orders/${orderId}/reassign-targets`,
    {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  )

  const result = await response.json()

  if (!response.ok) {
    throw new Error(
      result.message || "Gagal mengambil daftar HD tujuan",
    )
  }

  return result.data
}

export async function reassignOrder(
  token: string,
  orderId: number,
  targetUserId: number,
  reason: string,
) {
  const response = await fetch(
    `${API_URL}/orders/${orderId}/reassign`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        target_user_id: targetUserId,
        reason,
      }),
    },
  )

  const result = await response.json()

  if (!response.ok) {
    throw new Error(result.message || "Gagal reassign order")
  }

  return result.data
}

export async function escalateOrder(
  token: string,
  orderId: number,
  reason: string,
) {
  const response = await fetch(
    `${API_URL}/orders/${orderId}/escalate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ reason }),
    },
  )

  const result = await response.json()

  if (!response.ok) {
    throw new Error(result.message || "Gagal escalate order")
  }

  return result.data
}

export async function sendResult(
  token: string,
  orderId: number,
  content: string,
  files: File[],
) {
  const formData = new FormData()

  if (content) formData.append("content", content)
  files.forEach((file) => formData.append("files", file))

  const response = await fetch(
    `${API_URL}/orders/${orderId}/results`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    },
  )

  const result = await response.json()

  if (!response.ok) {
    throw new Error(result.message || "Gagal menyimpan result")
  }

  return { ...result.data, message: result.message }
}

export async function completeOrder(
  token: string,
  orderId: number,
  content = "",
  files: File[] = [],
) {
  const formData = new FormData()

  if (content) formData.append("content", content)
  files.forEach((file) => formData.append("files", file))

  const response = await fetch(
    `${API_URL}/orders/${orderId}/complete`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: formData,
    },
  )

  const result = await response.json()

  if (!response.ok) {
    throw new Error(result.message || "Gagal menyelesaikan order")
  }

  return { ...result.data, message: result.message }
}

export type OrderTelegramSender = {
  kind: "user" | "chat"
  name: string | null
  username: string | null
  id: string | null
}

export type OrderSearchResult = Pick<Order,
  "id" | "ticket_number" | "service_number" | "status" | "order_type" | "telegram_group" | "created_at"
> & { match_field: string; match_value: string | null; telegram_sender?: OrderTelegramSender }

export type OrderSearchPage = { orders: OrderSearchResult[]; has_more: boolean }

export async function searchOrders(token: string, term: string, page: number, signal: AbortSignal): Promise<OrderSearchPage> {
  const params = new URLSearchParams({ q: term, page: String(page) })
  const response = await fetch(`${API_URL}/orders/search?${params}`, {
    signal,
    headers: { Authorization: `Bearer ${token}` },
  })
  const result = await response.json()
  if (!response.ok) throw new Error(result.message || "Pencarian order gagal.")
  return result.data
}
