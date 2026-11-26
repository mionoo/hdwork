import { useEffect, useRef, useState } from "react"
import { ArrowLeft, ArrowRight, Search, X } from "lucide-react"
import { Link, useLocation, useSearchParams } from "react-router-dom"
import { Button, buttonVariants } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import OrderStatusBadge from "@/components/OrderStatusBadge"
import { searchOrders, type OrderSearchPage, type OrderTelegramSender } from "@/services/order.service"

const matchLabels: Record<string, string> = {
  id: "ID order",
  ticket: "Nomor tiket",
  service: "Nomor layanan",
  old_serial: "SN ONT lama",
  new_serial: "SN ONT baru",
  sto: "STO",
  valin: "VALIN ID",
  group: "Grup asal",
  owner: "Nama petugas",
  description: "Keterangan",
  message: "Pesan asli",
}

const orderDate = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeZone: "Asia/Jakarta" })
const orderTime = new Intl.DateTimeFormat("id-ID", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Jakarta",
})

function OrderCreatedAt({ value }: { value: string }) {
  const date = new Date(value)
  if (!value || !Number.isFinite(date.getTime())) return <span className="text-muted-foreground">—</span>
  return (
    <time dateTime={date.toISOString()} className="block whitespace-nowrap tabular-nums">
      <span className="block">{orderDate.format(date)}</span>
      <span className="block text-xs text-muted-foreground">{orderTime.format(date)} WIB</span>
    </time>
  )
}

function TelegramSender({ sender }: { sender?: OrderTelegramSender }) {
  const handle = sender?.username
    ? `@${sender.username}`
    : sender?.id ? `${sender.kind === "chat" ? "ID chat" : "ID Telegram"} ${sender.id}` : null
  return (
    <div className="wrap-anywhere">
      {sender?.name && <p>{sender.name}</p>}
      {handle && <p className={sender?.name ? "text-xs text-muted-foreground" : undefined}>{handle}</p>}
      {!sender?.name && !handle && <span className="text-muted-foreground">—</span>}
    </div>
  )
}

export default function OrderSearch({ token }: { token: string | null }) {
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const input = useRef<HTMLInputElement>(null)
  const raw = (params.get("q") ?? "").slice(0, 128)
  const query = raw.trim()
  const valid = query.length >= 3 || /^#[1-9]\d{0,15}$/.test(query)
  const pageParam = params.get("page") ?? ""
  const requestedPage = /^[1-9]\d*$/.test(pageParam) ? Number(pageParam) : 1
  const page = Number.isSafeInteger((requestedPage - 1) * 20) ? requestedPage : 1
  const [attempt, setAttempt] = useState(0)
  const key = JSON.stringify([query, page, attempt])
  const [result, setResult] = useState<{ key: string; data?: OrderSearchPage; error?: string }>()

  useEffect(() => {
    if (!token || !valid) return
    const controller = new AbortController()
    const timer = window.setTimeout(async () => {
      try {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])
        const data = await searchOrders(token, query, page, signal)
        if (!controller.signal.aborted) setResult({ key, data })
      } catch (error) {
        if (!controller.signal.aborted) setResult({
          key,
          error: error instanceof Error && error.name !== "TimeoutError"
            ? error.message
            : "Pencarian terlalu lama. Coba lagi.",
        })
      }
    }, 350)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [token, valid, query, page, key])

  function changeQuery(value: string) {
    const next = new URLSearchParams(params)
    if (value.trim()) next.set("q", value)
    else next.delete("q")
    next.delete("page")
    setParams(next, { replace: true, preventScrollReset: true })
  }

  function changePage(nextPage: number) {
    const next = new URLSearchParams(params)
    if (nextPage === 1) next.delete("page")
    else next.set("page", String(nextPage))
    setParams(next, { replace: true, preventScrollReset: true })
    input.current?.focus({ preventScroll: true })
  }

  const current = result?.key === key ? result : undefined
  const data = current?.data

  return (
    <Card>
      <CardHeader>
        <CardTitle><label htmlFor="order-search">Cari semua order</label></CardTitle>
        <p id="order-search-scope" className="text-sm text-muted-foreground">
          Order aktif dan selesai dari semua grup yang bisa Anda akses.
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-0 flex-1 basis-56">
            <Search aria-hidden="true" className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input id="order-search" ref={input} type="search" className="h-10 pl-9"
              value={raw} maxLength={128}
              aria-describedby="order-search-scope"
              placeholder="Tiket, nomor layanan, SN ONT, atau keterangan"
              onChange={(event) => changeQuery(event.currentTarget.value)}
              onKeyDown={(event) => { if (event.key === "Escape") changeQuery("") }} />
          </div>
          {raw && <Button type="button" variant="outline" className="h-10" onClick={() => { changeQuery(""); input.current?.focus() }}>
            <X aria-hidden="true" /> Hapus pencarian
          </Button>}
        </div>
        {query && <section className="space-y-3" aria-labelledby="order-search-results">
          <h2 id="order-search-results" className="text-base font-semibold">Hasil pencarian · Semua grup</h2>
          {!valid && <p role="status" className="text-sm text-muted-foreground">Ketik minimal 3 karakter atau ID order seperti #42.</p>}
          {valid && !current && <p role="status" className="text-sm text-muted-foreground">Mencari order…</p>}
          {current?.error && <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-destructive">{current.error}</p>
            <Button variant="outline" onClick={() => setAttempt((value) => value + 1)}>Coba lagi</Button>
          </div>}
          {data && <>
            <p role="status" className="text-sm text-muted-foreground">
              {data.orders.length ? `Halaman ${page} · ${data.orders.length} hasil` : "Tidak ada order yang cocok di halaman ini."}
            </p>
            {data.orders.length > 0 && <div className="sm:overflow-x-auto">
              <table role="table" className="block w-full text-left text-sm sm:table">
                <thead className="sr-only sm:not-sr-only"><tr className="border-b">
                  <th scope="col" className="p-3">Order</th>
                  <th scope="col" className="p-3">Grup asal</th>
                  <th scope="col" className="p-3">Status</th>
                  <th scope="col" className="p-3">Dibuat</th>
                  <th scope="col" className="p-3">Pengirim Telegram</th>
                  <th scope="col" className="p-3">Cocok di</th>
                  <th scope="col" className="p-3">Aksi</th>
                </tr></thead>
                <tbody role="rowgroup" className="block border-t sm:table-row-group sm:border-t-0">
                  {data.orders.map((order) => <tr role="row" key={order.id}
                    className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-2 gap-y-2 border-b py-3 sm:table-row sm:py-0">
                  <td role="cell" className="wrap-anywhere sm:p-3 sm:whitespace-nowrap">
                    <p className="font-medium">#{order.id} · {order.order_type}</p>
                    {[...new Set([order.ticket_number, order.service_number].filter(Boolean))].map((value) =>
                      <p key={value} className="text-muted-foreground">{value}</p>,
                    )}
                  </td>
                  <td role="cell" className="col-span-2 text-muted-foreground sm:p-3 sm:text-foreground">{order.telegram_group}</td>
                  <td role="cell" className="col-start-2 row-start-1 justify-self-end whitespace-nowrap sm:p-3"><OrderStatusBadge status={order.status} /></td>
                  <td role="cell" className="col-span-2 sm:p-3">
                    <p aria-hidden="true" className="text-xs text-muted-foreground sm:hidden">Dibuat</p>
                    <OrderCreatedAt value={order.created_at} />
                  </td>
                  <td role="cell" className="col-span-2 sm:p-3">
                    <p aria-hidden="true" className="text-xs text-muted-foreground sm:hidden">Pengirim Telegram</p>
                    <TelegramSender sender={order.telegram_sender} />
                  </td>
                  <td role="cell" className="self-center sm:max-w-56 sm:min-w-32 sm:p-3">
                    <p className="text-xs text-muted-foreground">{matchLabels[order.match_field]}</p>
                    <p className="line-clamp-2 wrap-anywhere">{order.match_value}</p>
                  </td>
                  <td role="cell" className="self-center sm:p-3">
                    <Link to={`/orders/${order.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}
                      state={{ orderSearchReturn: location.pathname + location.search }}
                      aria-label={`Detail order #${order.id}`}>Detail</Link>
                  </td>
                </tr>)}</tbody>
              </table>
            </div>}
            {(page > 1 || data.has_more) && <nav aria-label="Halaman hasil pencarian" className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={page === 1} onClick={() => changePage(page - 1)}>
                <ArrowLeft aria-hidden="true" /> Sebelumnya
              </Button>
              <Button variant="outline" disabled={!data.has_more} onClick={() => changePage(page + 1)}>
                Berikutnya <ArrowRight aria-hidden="true" />
              </Button>
            </nav>}
          </>}
        </section>}
      </CardContent>
    </Card>
  )
}
