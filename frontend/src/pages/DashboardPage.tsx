import { useEffect, useState } from "react"
import { Link, useLocation, useSearchParams } from "react-router-dom"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useAuth } from "@/contexts/AuthContext"
import {
  getDashboardCities, getWorkResults,
  type DashboardCity, type WorkPeriod, type WorkResults,
} from "@/services/dashboard.service"

const periods = [
  { id: "day", label: "Harian", grain: "Per jam" },
  { id: "week", label: "Mingguan", grain: "Per hari" },
  { id: "month", label: "Bulanan", grain: "Per minggu" },
] as const
const number = new Intl.NumberFormat("id-ID")
const date = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" })
const weekday = new Intl.DateTimeFormat("id-ID", { weekday: "short", timeZone: "Asia/Jakarta" })
const time = new Intl.DateTimeFormat("id-ID", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Jakarta" })
const dayOfMonth = new Intl.DateTimeFormat("id-ID", { day: "numeric", timeZone: "Asia/Jakarta" })

function periodLabel(start: number, end: number, period: WorkPeriod) {
  const first = new Date(start * 1000)
  const last = new Date((end - 1) * 1000)
  return (period === "day" ? date.format(first) : date.formatRange(first, last)) + " · WIB"
}

function CompletionTrend({ data, period }: { data: WorkResults; period: WorkPeriod }) {
  const max = Math.max(1, ...data.buckets.map((bucket) => bucket.total))
  const dense = period === "day" && data.buckets.length > 9
  return (
    <Card>
      <CardHeader>
        <CardTitle>Order selesai</CardTitle>
        <p className="text-xs text-muted-foreground">{periods.find(({ id }) => id === period)?.grain} · WIB</p>
      </CardHeader>
      <CardContent>
        {data.total === 0 ? <p className="py-3 text-sm text-muted-foreground">Belum ada order selesai pada periode ini.</p> : (
          <ol aria-label="Jumlah order selesai per interval" className="flex gap-1 text-center sm:gap-2">
            {data.buckets.map((bucket, index) => {
              const from = new Date(bucket.start * 1000)
              const to = new Date((bucket.end - 1) * 1000)
              const label = period === "day" ? time.format(from).split(/[.:]/)[0]
                : period === "week" ? weekday.format(from)
                : dayOfMonth.format(from) === dayOfMonth.format(to) ? dayOfMonth.format(from)
                : `${dayOfMonth.format(from)}–${dayOfMonth.format(to)}`
              const hint = `${period === "day" ? time.format(from) : date.formatRange(from, to)} · ${bucket.total} order selesai`
              return (
                <li key={bucket.start} title={hint} className="min-w-0 flex-1">
                  <span className="sr-only">{hint}</span>
                  <div aria-hidden="true" className="relative flex h-24 items-end justify-center border-b">
                    <div className="relative w-full max-w-8 rounded-t-sm bg-primary" style={{ height: `${bucket.total / max * 72}%` }}>
                      <span className={`absolute bottom-full left-1/2 -translate-x-1/2 text-xs tabular-nums ${dense ? "hidden lg:block" : ""}`}>{bucket.total}</span>
                    </div>
                  </div>
                  <span aria-hidden="true" className={`mt-1 block text-xs text-muted-foreground ${dense && index % 4 !== 0 ? "invisible lg:visible" : ""}`}>{label}</span>
                </li>
              )
            })}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}

function StaffChart({ staff, type }: { staff: WorkResults["staff"]; type: string }) {
  const highest = Math.max(1, ...staff.map(({ total }) => total))
  return (
    <Card>
      <CardHeader>
        <CardTitle>Order selesai per naker</CardTitle>
        <p className="text-xs text-muted-foreground">{type || "Semua jenis"}</p>
      </CardHeader>
      <CardContent>
        {staff.length === 0 ? <p className="text-muted-foreground">Belum ada order selesai untuk pilihan ini.</p> : (
          <ol className="space-y-3" aria-label="Jumlah order selesai per naker">
            {staff.map((worker) => (
              <li key={worker.id ?? "unassigned"} className="grid grid-cols-[minmax(0,1fr)_minmax(4rem,2fr)_2.5rem] items-center gap-2 sm:gap-4">
                <span className="wrap-anywhere">{worker.name}</span>
                <div aria-hidden="true" className="h-3 rounded bg-muted">
                  <div className="h-full rounded bg-primary" style={{ width: `${worker.total / highest * 100}%` }} />
                </div>
                <span className="text-right font-medium tabular-nums">{number.format(worker.total)}</span>
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  )
}

function WorkDetails({ data, type, page, returnPath, onPage, onClear }: {
  data: WorkResults; type: string; page: number; returnPath: string; onPage: (page: number) => void; onClear: () => void
}) {
  const personal = data.scope === "personal"
  const pageCount = Math.max(1, Math.ceil(data.filtered_total / data.page_size))
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>{personal ? "Rincian order selesai" : "Rekap per petugas"}</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">
              {number.format(data.filtered_total)} order · {type || "Semua jenis"}
            </p>
          </div>
          {type && <Button variant="outline" onClick={onClear}>Semua jenis</Button>}
        </div>
      </CardHeader>
      <CardContent className="space-y-3">
        {data.filtered_total === 0 ? <p className="text-muted-foreground">Belum ada order selesai untuk pilihan ini.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="px-2 py-2">{personal ? "Order" : "Petugas HD"}</th>
                  <th scope="col" className="px-2 py-2">{personal ? "Diselesaikan" : "Order selesai"}</th>
                  <th scope="col" className="px-2 py-2 text-right">{personal ? "Aksi" : "Poin"}</th>
                </tr>
              </thead>
              <tbody>
                {personal ? data.orders.map((order) => {
                  const completed = new Date(order.completed_at * 1000)
                  const identifiers = [...new Set([order.ticket_number, order.service_number].filter(Boolean))]
                  return <tr key={order.id} className="border-b">
                    <td className="px-2 py-3">
                      <span className="font-medium">#{order.id}</span>
                      <span className="ml-1 text-xs text-muted-foreground">{order.type}</span>
                      {identifiers.map((identifier) => <p key={identifier}
                        className="wrap-anywhere text-xs text-muted-foreground">{identifier}</p>)}
                      <p className="text-xs text-muted-foreground">{order.telegram_group}</p>
                    </td>
                    <td className="px-2 py-3 whitespace-nowrap">
                      <time dateTime={completed.toISOString()}>{date.format(completed)}<br />
                        <span className="text-xs text-muted-foreground">{time.format(completed)} WIB</span>
                      </time>
                    </td>
                    <td className="px-2 py-3 text-right">
                      {order.can_open ? <Link to={`/orders/${order.id}`} state={{ dashboardReturn: returnPath }}
                        aria-label={`Detail order #${order.id}`}
                        className={buttonVariants({ variant: "outline", size: "sm" })}>Detail</Link>
                        : <span className="text-muted-foreground" aria-label="Detail tidak tersedia">—</span>}
                    </td>
                  </tr>
                }) : data.staff.map((worker) => <tr key={worker.id ?? "unassigned"} className="border-b">
                  <td className="px-2 py-3 wrap-anywhere">{worker.name}</td>
                  <td className="px-2 py-3 tabular-nums">{number.format(worker.total)}</td>
                  <td className="px-2 py-3 text-right tabular-nums">{number.format(worker.points)}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        )}
        {personal && (page > 1 || pageCount > 1) && <nav aria-label="Halaman rincian order" className="flex flex-wrap items-center gap-2">
          <Button variant="outline" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            <ChevronLeft aria-hidden="true" /> Sebelumnya
          </Button>
          <span className="text-xs text-muted-foreground">{page} / {pageCount}</span>
          <Button variant="outline" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
            Berikutnya <ChevronRight aria-hidden="true" />
          </Button>
        </nav>}
      </CardContent>
    </Card>
  )
}

export default function DashboardPage() {
  const { user, token } = useAuth()
  const isSuperAdmin = user?.role === "SUPER_ADMIN"
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const period = periods.find(({ id }) => id === params.get("period"))?.id ?? "day"
  const cityParam = params.get("city") ?? ""
  const cityId = isSuperAdmin && /^[1-9]\d*$/.test(cityParam) && Number.isSafeInteger(Number(cityParam)) ? cityParam : ""
  const typeParam = params.get("type") ?? ""
  const type = /^[A-Z0-9_]{1,32}$/.test(typeParam) ? typeParam : ""
  const pageParam = params.get("page") ?? ""
  const desiredPage = Number(pageParam)
  const page = /^[1-9]\d*$/.test(pageParam) && Number.isSafeInteger(20 * (desiredPage - 1)) ? desiredPage : 1
  const [cities, setCities] = useState<DashboardCity[]>([])
  const [cityError, setCityError] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const baseKey = `${user?.id}:${period}:${cityId}`
  const requestKey = `${baseKey}:${type}:${page}:${attempt}`
  const [result, setResult] = useState<{ baseKey: string; requestKey: string; data: WorkResults }>()
  const [failure, setFailure] = useState<{ key: string; message: string }>()
  const data = result?.baseKey === baseKey ? result.data : undefined
  const current = result?.requestKey === requestKey ? result.data : undefined
  const error = failure?.key === requestKey ? failure.message : undefined

  useEffect(() => {
    if (!token || !isSuperAdmin) return
    let active = true
    getDashboardCities(token).then((items) => { if (active) setCities(items) })
      .catch(() => { if (active) setCityError(true) })
    return () => { active = false }
  }, [token, isSuperAdmin])

  useEffect(() => {
    if (!token) return
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
    getWorkResults(token, { period, cityId, type, page }, signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          const lastPage = Math.max(1, Math.ceil(data.filtered_total / data.page_size))
          if (page > lastPage) changePage(lastPage)
          else setResult({ baseKey, requestKey, data })
        }
      })
      .catch((cause) => {
        if (!controller.signal.aborted) setFailure({
          key: requestKey,
          message: signal.aborted ? "Data terlalu lama dimuat." : cause instanceof Error ? cause.message : "Hasil pekerjaan gagal dimuat.",
        })
      })
    return () => controller.abort()
  }, [token, period, cityId, type, page, baseKey, requestKey])

  function changeFilter(key: "period" | "city" | "type" | "page", value: string) {
    setParams((current) => {
      const next = new URLSearchParams(current)
      if (value) next.set(key, value)
      else next.delete(key)
      if (key !== "page") next.delete("page")
      return next
    }, { replace: true, preventScrollReset: true })
  }

  function changePage(nextPage: number) {
    changeFilter("page", nextPage > 1 ? String(nextPage) : "")
  }

  function pickType(code: string) {
    changeFilter("type", type === code ? "" : code)
  }

  return (
    <div className="min-h-screen bg-muted p-4 sm:p-6">
      <main className="mx-auto max-w-6xl space-y-4">
        <header className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">Hasil pekerjaan</h1>
            <p className="mt-1 text-muted-foreground">
              {user?.role === "HD" ? user.name : data?.city_name ? `Tim HD · ${data.city_name}` : "Tim HD"}
            </p>
          </div>
          {isSuperAdmin && <div>
            <label htmlFor="dashboard-city" className="sr-only">Pilih kota</label>
            <select id="dashboard-city" className="h-9 rounded-lg border bg-background px-3 text-sm"
              value={cityId} onChange={(event) => changeFilter("city", event.currentTarget.value)}>
              <option value="">Semua kota</option>
              {cities.map((city) => <option key={city.id} value={city.id}>{city.name}</option>)}
            </select>
            {cityError && <p role="status" className="mt-1 text-xs text-muted-foreground">Daftar kota belum tersedia.</p>}
          </div>}
        </header>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label="Periode" className="flex flex-wrap gap-1.5">
            {periods.map(({ id, label }) => <Button type="button" key={id} aria-pressed={period === id}
              variant={period === id ? "default" : "outline"} onClick={() => changeFilter("period", id === "day" ? "" : id)}>{label}</Button>)}
          </div>
          {data && <p role="status" className="text-sm text-muted-foreground">{periodLabel(data.start, data.end, period)}</p>}
        </div>

        {data && <>
          <section aria-label="Ringkasan hasil pekerjaan"
            className={data.scope === "team" ? "grid grid-cols-2 gap-3" : undefined}>
            <Card><CardContent>
              <h2 className="text-sm text-muted-foreground">{data.scope === "team" ? "Order selesai" : "Total order selesai"}</h2>
              <p className="mt-1 text-3xl font-semibold tabular-nums">{number.format(data.total)}</p>
            </CardContent></Card>
            {data.scope === "team" && <Card><CardContent>
              <h2 className="text-sm text-muted-foreground">Poin tim</h2>
              <p className="mt-1 text-3xl font-semibold tabular-nums">{number.format(data.points)}</p>
            </CardContent></Card>}
          </section>
          <CompletionTrend data={data} period={period} />
          <Card>
            <CardHeader><CardTitle>Jenis order yang selesai</CardTitle></CardHeader>
            <CardContent>
              <div role="group" aria-label="Jenis order" className="grid grid-cols-3 gap-2">
                {data.by_type.map(({ code, total }) =>
                  <Button type="button" key={code} aria-pressed={type === code} variant={type === code ? "default" : "outline"}
                    className="h-auto min-w-0 flex-col items-start gap-0 py-2" onClick={() => pickType(code)}>
                    <span className="w-full truncate text-left text-xs">{code}</span>
                    <span className="text-xl font-semibold tabular-nums">{number.format(total)}</span>
                  </Button>,
                )}
              </div>
            </CardContent>
          </Card>
        </>}

        {error ? <div role="alert" className="flex flex-wrap items-center gap-2">
          <p className="text-sm text-destructive">{error}</p>
          <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>Coba lagi</Button>
        </div> : !current ? <Card><CardContent>
          <p role="status" className="text-sm text-muted-foreground">Memuat hasil pekerjaan…</p>
        </CardContent></Card> : <>
          {current.scope === "team" && <StaffChart staff={current.staff} type={type} />}
          <WorkDetails data={current} type={type} page={page} returnPath={location.pathname + location.search} onPage={changePage} onClear={() => pickType(type)} />
        </>}
      </main>
    </div>
  )
}
