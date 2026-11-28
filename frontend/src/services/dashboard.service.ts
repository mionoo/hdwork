import { API_URL } from "@/config/api"

export type DashboardSummary = {
  waiting: number
  in_progress: number
  escalated: number
  done_today: number
  active_orders?: number
  active_order_limit?: number
  point_today?: number
  active_hds?: number
  total_hds?: number
  not_clocked_in?: number
  city_id?: number | null
  city_name?: string
}

export type DashboardCity = { id: number; name: string }

export type TeamMember = {
  id: number
  name: string
  username: string
  city_name: string
  segments: string
  attendance_status: "NOT_CLOCKED_IN" | "CLOCKED_OUT" | "BREAK" | "ON_DESK"
  active_orders: number
}

export type AdminReport = {
  total_orders: number
  done_orders: number
  escalated_orders: number
  average_resolution_minutes: number
  daily: Array<{ work_date: string; total: number; done: number; escalated: number }>
  performers: Array<{ name: string; completed_orders: number }>
}

async function dashboardRequest<T>(token: string, path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`${API_URL}/dashboard/${path}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal,
  })

  const result = await response.json()

  if (!response.ok) {
    throw new Error(result.message || "Gagal mengambil data dashboard")
  }

  return result.data as T
}

export function getDashboardSummary(
  token: string,
  cityId = "",
): Promise<DashboardSummary> {
  return dashboardRequest(
    token,
    `summary${cityId ? `?city_id=${cityId}` : ""}`,
  )
}

export function getDashboardCities(token: string): Promise<DashboardCity[]> {
  return dashboardRequest(token, "cities")
}

export function getTeamMembers(token: string, cityId = ""): Promise<TeamMember[]> {
  return dashboardRequest(token, `team${cityId ? `?city_id=${cityId}` : ""}`)
}

export function getAdminReport(token: string, cityId = ""): Promise<AdminReport> {
  return dashboardRequest(token, `reports${cityId ? `?city_id=${cityId}` : ""}`)
}

export type WorkPeriod = "day" | "week" | "month"

export type WorkResults = {
  scope: "personal" | "team"
  city_name: string
  start: number
  end: number
  total: number
  points: number
  buckets: { start: number; end: number; total: number }[]
  by_type: { code: string; total: number }[]
  filtered_total: number
  orders: {
    id: number; type: string; ticket_number: string | null; service_number: string | null
    telegram_group: string; completed_at: number; points: number; can_open: boolean
  }[]
  staff: { id: number | null; name: string; total: number; points: number }[]
  page_size: number
}

export function getWorkResults(
  token: string,
  filters: { period: WorkPeriod; cityId: string; type: string; page: number },
  signal: AbortSignal,
): Promise<WorkResults> {
  const params = new URLSearchParams({ period: filters.period, page: String(filters.page) })
  if (filters.cityId) params.set("city_id", filters.cityId)
  if (filters.type) params.set("type", filters.type)
  return dashboardRequest(token, `work-results?${params}`, signal)
}
