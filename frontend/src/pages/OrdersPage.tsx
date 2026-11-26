import { useUploadFiles } from "@/hooks/useUploadFiles"
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { MessageSquare } from "lucide-react"
import { io } from "socket.io-client"
import { API_BASE_URL } from "@/config/api"

import { useNavigate, useSearchParams } from "react-router-dom"

import { Button } from "@/components/ui/button"
import OrderCompletionStatus from "@/components/OrderCompletionStatus"
import OrderSearch from "@/components/OrderSearch"
import OrderStatusBadge from "@/components/OrderStatusBadge"
import OrderSourcePhotos from "@/components/OrderSourcePhotos"
import OrderTelegramConversation from "@/components/OrderTelegramConversation"
import OrderNotificationSettings from "@/components/OrderNotificationSettings"
import {
  activateOrderSound, orderSoundReady, playOrderSound, readOrderSoundSettings, saveOrderSoundSettings,
  type OrderSoundSettings,
} from "@/lib/order-notification-sound"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Textarea } from "@/components/ui/textarea"
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"

import { useOrderCompletion } from "@/contexts/OrderCompletionContext"
import { useAuth } from "@/contexts/AuthContext"

import {
  claimOrder,
  getOrderRawMessage,
  getOrderDetail,
  getOrders,
  latestIncomingReplyId,
  markTelegramConversationRead,
  sendResult,
  orderDeliveryNotice,
  type Order,
  type OrderRawMessage,
} from "@/services/order.service"

function formatDateTime(value: string) {
  return new Intl.DateTimeFormat("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value))
}

export default function OrdersPage({ room, onLeaveRoom, controls, picker, monitoredGroups, monitorEmptyMessage }: {
  room?: { id: number; name: string; context: string }
  onLeaveRoom?: () => void
  controls: ReactNode
  picker?: ReactNode
  monitoredGroups?: { id: number; name: string }[]
  monitorEmptyMessage?: string
}) {
  const { token, user } = useAuth()
  const { pending, entries, retry, complete: completeTrackedOrder, acknowledge, applyUpdates, revision } = useOrderCompletion()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const searching = Boolean(params.get("q")?.trim())

  const [orders, setOrders] =
    useState<Order[]>([])

  const [loading, setLoading] =
    useState(true)

  const [error, setError] =
    useState("")

  const [loadError, setLoadError] = useState("")

  const [successMessage, setSuccessMessage] = useState("")
  const [deliveryWarning, setDeliveryWarning] = useState("")

  const claimRequests = useRef(new Set<number>())
  const [claimingOrderIds, setClaimingOrderIds] = useState(new Set<number>())

  const [messageLoadingId, setMessageLoadingId] = useState<number | null>(null)

  const [selectedMessage, setSelectedMessage] = useState<OrderRawMessage | null>(null)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)

  const [quickResultOrder, setQuickResultOrder] = useState<Order | null>(null)
  const [quickResultContent, setQuickResultContent] = useState("")
  const [quickResultFiles, setQuickResultFiles] = useState<File[]>([])
  const [quickResultError, setQuickResultError] = useState("")
  const [quickCompleteOrder, setQuickCompleteOrder] = useState<Order | null>(null)
  const [quickCompleteDetail, setQuickCompleteDetail] = useState<{ results: unknown[] } | null>(null)
  const [quickCompleteContent, setQuickCompleteContent] = useState("")
  const [quickCompleteFiles, setQuickCompleteFiles] = useState<File[]>([])
  const [quickCompleteError, setQuickCompleteError] = useState("")
  const quickUpload = useUploadFiles()
  const [quickActionLoading, setQuickActionLoading] = useState(false)
  const listRequest = useRef<{
    controller: AbortController
    refreshQueued: boolean
    task: Promise<void>
  } | null>(null)
  const messageRequestVersion = useRef(0)
  const knownOrderIds = useRef<Set<number> | null>(null)
  const selectedMessageRef = useRef(selectedMessage)
  selectedMessageRef.current = selectedMessage
  const [soundSettings, setSoundSettings] = useState(() => readOrderSoundSettings(user?.id ?? 0))
  const soundSettingsRef = useRef(soundSettings)
  soundSettingsRef.current = soundSettings
  const [soundReady, setSoundReady] = useState(orderSoundReady)
  const scope = room ? String(room.id) : monitoredGroups?.map((group) => group.id).join(",")

  function loadOrders(): Promise<void> | undefined {
    if (!token || !scope) return
    if (listRequest.current) {
      listRequest.current.refreshQueued = true
      return listRequest.current.task
    }

    const controller = new AbortController()
    const request = {
      controller,
      refreshQueued: false,
      task: Promise.resolve(),
    }
    listRequest.current = request
    const filters = room ? { groupId: scope } : { groupIds: scope.split(",").map(Number) }

    request.task = (async () => {
      do {
        request.refreshQueued = false
        const startedAt = revision()
        const timeout = AbortSignal.timeout(15000)
        try {
          const data = await getOrders(token, { ...filters, activeOnly: true },
            AbortSignal.any([controller.signal, timeout]))
          if (controller.signal.aborted) return
          const known = knownOrderIds.current
          const newOrder = known && data.some((order) => !known.has(order.id) && order.status !== "DONE")
          knownOrderIds.current = new Set(data.map((order) => order.id))
          setOrders(applyUpdates(data, startedAt))
          setLoadError("")
          if (newOrder) {
            try { playOrderSound(soundSettingsRef.current) }
            catch { setSoundReady(false) }
          }
        } catch (error) {
          if (controller.signal.aborted) return
          setLoadError(timeout.aborted ? "Daftar order terlalu lama dimuat."
            : error instanceof Error ? error.message : "Gagal mengambil order")
        } finally {
          if (!controller.signal.aborted) setLoading(false)
        }
      } while (request.refreshQueued && !controller.signal.aborted)
    })().finally(() => {
      if (listRequest.current === request) listRequest.current = null
    })
    return request.task
  }

  useEffect(() => {
    knownOrderIds.current = null
    setOrders([])
    setLoadError("")
    setLoading(true)
    void loadOrders()
    return () => {
      listRequest.current?.controller.abort()
      listRequest.current = null
    }
  }, [token, scope])

  const previousPendingIds = useRef(new Set(pending.map((entry) => entry.order.id)))
  useEffect(() => {
    const currentIds = new Set(pending.map((entry) => entry.order.id))
    const settled = [...previousPendingIds.current].some((id) => !currentIds.has(id))
    previousPendingIds.current = currentIds
    if (settled) void loadOrders()
  }, [pending, token, scope])

  useEffect(() => {
    if (!token || !scope) return

    const socket = io(API_BASE_URL, { auth: { token } })
    let connectedBefore = false
    const refreshOrders = () => {
      void loadOrders()
      const selectedId = selectedMessageRef.current?.id
      if (selectedId) {
        const version = ++messageRequestVersion.current
        void getOrderRawMessage(token, selectedId).then((message) => {
          if (version === messageRequestVersion.current && selectedMessageRef.current?.id === selectedId) {
            setSelectedMessage(message)
          }
        }).catch(() => {
          if (version === messageRequestVersion.current && selectedMessageRef.current?.id === selectedId) {
            setError("Percakapan belum dapat diperbarui. Buka kembali pesan order.")
          }
        })
      }
    }

    socket.on("orders:changed", refreshOrders)
    socket.on("connect", () => {
      // The initial fetch already started. Reconnects refresh missed updates.
      if (connectedBefore) void loadOrders()
      connectedBefore = true
    })

    return () => {
      socket.disconnect()
    }
  }, [token, scope])

  const openedOrderId = selectedMessage?.id
  const latestReplyId = latestIncomingReplyId(selectedMessage?.telegram_conversation)
  useEffect(() => {
    if (!token || !openedOrderId || !latestReplyId) return
    let cancelled = false
    markTelegramConversationRead(token, openedOrderId, latestReplyId).then(() => {
      if (!cancelled) void loadOrders()
    }).catch((failure) => { if (!cancelled) setError(failure.message) })
    return () => { cancelled = true }
  }, [token, openedOrderId, latestReplyId, scope])

  function saveSound(settings: OrderSoundSettings) {
    setSoundSettings(settings)
    if (user) saveOrderSoundSettings(user.id, settings)
  }

  async function handleClaim(order: Order) {
    if (!token || !user || claimRequests.current.has(order.id)) return
    claimRequests.current.add(order.id)

    try {
      setClaimingOrderIds(new Set(claimRequests.current))
      setError("")
      setSuccessMessage("")

      const claimed = await claimOrder(token, order.id)
      const updated = {
        ...order, status: claimed.status as Order["status"],
        performance_owner_id: Number(claimed.user_id), performance_owner_name: claimed.user_name || user.name,
      }
      acknowledge(updated)
      setOrders((current) => current.map((item) => item.id === order.id ? updated : item))
      if (selectedOrder?.id === order.id) setSelectedOrder(updated)

      setSuccessMessage(`Order #${order.id} berhasil di-claim`)
      void loadOrders()
    } catch (error) {
      setError(error instanceof Error ? error.message : "Gagal claim order")
    } finally {
      claimRequests.current.delete(order.id)
      setClaimingOrderIds(new Set(claimRequests.current))
    }
  }

  async function handleOpenMessage(order: Order) {
    if (!token) return
    const version = ++messageRequestVersion.current

    try {
      setMessageLoadingId(order.id)
      setError("")

      setSelectedOrder(order)
      const message = await getOrderRawMessage(token, order.id)
      if (version === messageRequestVersion.current) setSelectedMessage(message)
    } catch (error) {
      setSelectedOrder(null)
      setError(error instanceof Error ? error.message : "Gagal mengambil pesan asli")
    } finally {
      setMessageLoadingId(null)
    }
  }

  function addQuickFiles(files: File[], mode: "result" | "complete") {
    if (quickUpload.isPreparing()) return
    const current = mode === "result" ? quickResultFiles : quickCompleteFiles
    const setFiles = mode === "result" ? setQuickResultFiles : setQuickCompleteFiles
    const setFileError = mode === "result" ? setQuickResultError : setQuickCompleteError
    const validFiles = files.filter((file) => file.size <= 10 * 1024 * 1024)
    const availableSlots = 10 - current.length

    if (validFiles.length !== files.length) setFileError("Ukuran setiap file maksimal 10 MB")
    else if (files.length > availableSlots) setFileError("Maksimal 10 file dalam satu result")
    else setFileError("")

    void quickUpload.capture(validFiles.slice(0, Math.max(availableSlots, 0)), (snapshots) => {
      setFiles((currentFiles) => [...currentFiles, ...snapshots].slice(0, 10))
    }, setFileError)
  }

  function openQuickResult(order: Order) {
    setQuickResultContent("")
    setQuickResultFiles([])
    setQuickResultError("")
    setQuickResultOrder(order)
  }

  async function handleQuickResult(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || !quickResultOrder || quickUpload.isPreparing()) return
    if (!quickResultContent.trim() && quickResultFiles.length === 0) {
      setQuickResultError("Isi hasil pekerjaan atau pilih minimal satu file")
      return
    }

    try {
      setQuickActionLoading(true)
      setQuickResultError("")
      const result = await sendResult(token, quickResultOrder.id, quickResultContent.trim(), quickResultFiles)
      const updated = { ...quickResultOrder, has_results: true }
      acknowledge(updated)
      setOrders((current) => current.map((item) => item.id === updated.id ? updated : item))
      if (selectedOrder?.id === updated.id) setSelectedOrder(updated)
      setQuickResultOrder(null)
      const notice = orderDeliveryNotice(`Hasil order #${quickResultOrder.id} tersimpan`, result.telegram_delivery)
      setDeliveryWarning(notice.warning ? notice.message : "")
      setSuccessMessage(notice.warning ? "" : notice.message)
      void loadOrders()
    } catch (error) {
      setQuickResultError(error instanceof Error ? error.message : "Gagal mengirim result")
    } finally {
      setQuickActionLoading(false)
    }
  }

  async function openQuickComplete(order: Order) {
    if (!token) return
    try {
      setQuickActionLoading(true)
      setQuickCompleteError("")
      setQuickCompleteContent("")
      setQuickCompleteFiles([])
      setQuickCompleteDetail(typeof order.has_results === "undefined"
        ? await getOrderDetail(token, order.id)
        : { results: order.has_results ? [{}] : [] })
      setQuickCompleteOrder(order)
    } catch (error) {
      setError(error instanceof Error ? error.message : "Gagal memuat data order")
    } finally {
      setQuickActionLoading(false)
    }
  }

  function handleQuickComplete(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!token || !quickCompleteOrder || !quickCompleteDetail) return
    const needsResult = quickCompleteDetail.results.length === 0
    if (quickUpload.isPreparing()) return
    if (needsResult && !quickCompleteContent.trim() && quickCompleteFiles.length === 0) {
      setQuickCompleteError("Isi hasil pekerjaan atau pilih minimal satu file")
      return
    }

    try {
      setQuickCompleteError("")
      setSuccessMessage("")
      setDeliveryWarning("")
      completeTrackedOrder(quickCompleteOrder, needsResult ? quickCompleteContent.trim() : "", needsResult ? quickCompleteFiles : [])
      setQuickCompleteOrder(null)
      setQuickCompleteDetail(null)
      setSelectedMessage(null)
      setSelectedOrder(null)
    } catch (error) {
      setQuickCompleteError(error instanceof Error ? error.message : "Gagal menyelesaikan order")
    }
  }

  const groupIds = new Set(scope?.split(",").map(Number) ?? [])
  const completionsInScope = new Map(entries.filter((entry) => groupIds.has(Number(entry.order.telegram_group_id)))
    .map((entry) => [entry.order.id, entry]))
  const displayedOrders = applyUpdates(orders, -1)
  for (const entry of completionsInScope.values()) {
    if (displayedOrders.some((order) => order.id === entry.order.id)) continue
    // Active-only refreshes omit completed orders. Insert them back in date order.
    const position = displayedOrders.findIndex((order) => Date.parse(order.created_at) < Date.parse(entry.order.created_at))
    displayedOrders.splice(position < 0 ? displayedOrders.length : position, 0, entry.order)
  }
  const visibleOrders = displayedOrders.filter((order) => order.status !== "DONE" || completionsInScope.has(order.id))
  const activeOrders = visibleOrders.filter((order) => completionsInScope.get(order.id)?.state !== "completed")
  const countsByGroup = new Map<number, number>()
  if (monitoredGroups) {
    for (const order of activeOrders) {
      const groupId = Number(order.telegram_group_id)
      countsByGroup.set(groupId, (countsByGroup.get(groupId) ?? 0) + 1)
    }
  }
  function canQuickAction(selected: Order) {
    const order = activeOrders.find((item) => item.id === selected.id)
    return order && !completionsInScope.has(order.id) && user?.role === "HD"
      && order.performance_owner_id === user.id
      && (order.status === "IN_PROGRESS" || order.status === "ESCALATED")
  }

  return (
    <div className="min-h-screen bg-muted p-4 sm:p-6">
      <div className="mx-auto max-w-7xl space-y-6">

        <div className="sticky top-0 z-20 -mx-4 border-b bg-muted/95 px-4 py-3 sm:-mx-6 sm:px-6 backdrop-blur supports-[backdrop-filter]:bg-muted/75">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-3xl font-semibold wrap-anywhere">Orders{room ? ` · ${room.name}` : monitoredGroups ? " · Pantau grup" : ""}</h1>
              <p className="text-muted-foreground">{room?.context ?? (monitoredGroups ? "Lihat antrean order dari beberapa grup sekaligus." : "Cari riwayat atau pilih ruang untuk melihat antrean aktif.")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <OrderNotificationSettings settings={soundSettings} ready={soundReady} onSave={saveSound}
                onActivate={async () => { await activateOrderSound(); setSoundReady(true) }} />
              {controls}
              {onLeaveRoom && <Button variant="outline" onClick={onLeaveRoom}>Keluar ruang</Button>}
            </div>
          </div>
        </div>

        {error && (
          <p role="alert" className="text-destructive">
            {error}
          </p>
        )}
        {!searching && loadError && <p role="alert" className="text-destructive">{loadError} <button type="button" className="underline" onClick={() => void loadOrders()}>Coba lagi</button></p>}

        {successMessage && (
          <p className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-600 dark:text-emerald-400">
            {successMessage}
          </p>
        )}

        {deliveryWarning && (
          <p role="alert" className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
            {deliveryWarning}
          </p>
        )}

        <OrderSearch token={token} />
        {picker}
        {!searching && !scope && <p className="text-sm text-muted-foreground">{monitorEmptyMessage}</p>}
        {!searching && scope && loading && <p role="status" className="text-sm text-muted-foreground">Memuat order…</p>}

        {!searching && scope && !loading && <Card>
          <CardHeader>
            <CardTitle>
              Order List
            </CardTitle>
          </CardHeader>

          <CardContent>
            {!loadError && <p className="mb-3 text-sm text-muted-foreground" role="status">Menampilkan {activeOrders.length} order aktif</p>}
            {monitoredGroups && <ul aria-label="Grup dipantau" className="mb-3 flex flex-wrap gap-2">
              {monitoredGroups.map((group) => (
                <li key={group.id} className="rounded-md border bg-muted px-2.5 py-1 text-sm wrap-anywhere">
                  {group.name}{!loadError && <span className="text-muted-foreground"> · {countsByGroup.get(group.id) ?? 0} order</span>}
                </li>
              ))}
            </ul>}
            <div className="overflow-x-auto">

              <table className="w-full text-sm">

                <thead>
                  <tr className="border-b text-left">

                    <th className="p-3">
                      ID
                    </th>

                    <th className="p-3">
                      Type
                    </th>

                    <th className="p-3">
                      Service
                    </th>

                    {monitoredGroups && <th scope="col" className="p-3">Grup asal</th>}

                    <th className="p-3">
                      Jenis Grup
                    </th>

                    <th className="p-3">
                      Segment
                    </th>

                    <th className="p-3">
                      Status
                    </th>

                    <th className="p-3">
                      Dibuat
                    </th>

                    <th className="p-3">
                      Owner
                    </th>

                    <th className="p-3">
                      Action
                    </th>

                  </tr>
                </thead>

                <tbody>

                  {visibleOrders.map((order) => {
                    const completion = completionsInScope.get(order.id)
                    const isMyOrder = user?.role === "HD"
                      && order.performance_owner_id != null
                      && Number(order.performance_owner_id) === Number(user.id)

                    return (
                    <tr
                      key={order.id}
                      className={isMyOrder ? "border-b bg-primary/10" : "border-b"}
                    >

                      <td className="p-3">
                        {order.id}
                      </td>

                      <td className="p-3">
                        {order.order_type}
                      </td>

                      <td className="p-3">
                        {order.service_number ||
                          "-"}
                      </td>

                      {monitoredGroups && <td className="p-3">{order.telegram_group}</td>}

                      <td className="p-3">
                        {order.telegram_group_category === "LOGIC" ? "Logic" : "Pengawalan"}
                      </td>

                      <td className="p-3">
                        {order.segment_code}
                      </td>

                      <td className="p-3">
                        {completion
                          ? <OrderCompletionStatus entry={completion} />
                          : <OrderStatusBadge status={order.status} />}
                      </td>

                      <td className="p-3 whitespace-nowrap text-muted-foreground">
                        {formatDateTime(order.created_at)}
                      </td>

                      <td className="p-3">
                        <div className="flex flex-col gap-1">
                          <span className={isMyOrder ? "font-semibold" : undefined}>
                            {order.performance_owner_name || "-"}
                          </span>
                          {isMyOrder && (
                            <span className="whitespace-nowrap text-xs font-medium text-primary">
                              Anda menangani
                            </span>
                          )}
                        </div>
                      </td>

                      <td className="p-3">
                        <div className="flex items-center gap-2">
                        {completion?.state === "failed" && (
                          <Button size="sm" variant="outline" aria-label={`Coba lagi order #${order.id}`} onClick={() => retry(order.id)}>
                            Coba lagi
                          </Button>
                        )}
                        {!completion && user?.role === "HD" && order.status === "WAITING" && (
                          <Button
                            size="sm"
                            disabled={claimingOrderIds.has(order.id)}
                            onClick={() => handleClaim(order)}
                          >
                            {claimingOrderIds.has(order.id) ? "Menyimpan…" : "Claim"}
                          </Button>
                        )}
                        <Button
                          size="icon-sm"
                          variant="outline"
                          disabled={messageLoadingId === order.id}
                          onClick={() => handleOpenMessage(order)}
                          aria-label={`Lihat pesan order #${order.id}${Number(order.unread_reply_count) > 0 ? `, ${order.unread_reply_count} balasan baru` : ""}`}
                          title={Number(order.unread_reply_count) > 0 ? `${order.unread_reply_count} balasan baru` : "Lihat pesan asli"}
                          className="relative"
                        >
                          <MessageSquare />
                          {Number(order.unread_reply_count) > 0 && (
                            <span aria-hidden="true" className="absolute -top-2 -right-2 flex min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[11px] leading-4 font-semibold text-primary-foreground">
                              {Number(order.unread_reply_count) > 9 ? "9+" : order.unread_reply_count}
                            </span>
                          )}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            navigate(
                              `/orders/${order.id}`,
                              { state: { roomId: room?.id, monitoring: Boolean(monitoredGroups) } },
                            )
                          }
                        >
                          Detail
                        </Button>
                        </div>

                      </td>

                    </tr>
                    )
                  })}

                </tbody>
              </table>

              {!loadError && visibleOrders.length === 0 && (
                <div className="py-8 text-center text-muted-foreground">
                  {monitoredGroups ? "Tidak ada order aktif di grup yang dipilih." : "Tidak ada order aktif di ruang ini"}
                </div>
              )}

            </div>
          </CardContent>
        </Card>}

      </div>

      <Dialog
        open={Boolean(selectedMessage)}
        onOpenChange={(open) => {
          if (!open) {
            messageRequestVersion.current += 1
            setSelectedMessage(null)
            setSelectedOrder(null)
          }
        }}
      >
        <DialogContent className="ml-auto flex h-full max-w-lg flex-col rounded-l-xl rounded-r-none">
          <DialogHeader>
            <DialogTitle>Pesan Asli Telegram</DialogTitle>
            <DialogDescription>
              Order #{selectedMessage?.id} · {selectedMessage?.telegram_group}
            </DialogDescription>
          </DialogHeader>

          <div className="mt-5 min-h-0 flex-1 overflow-y-auto">
            <p className="mb-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
              Raw message
            </p>
            <pre className="max-h-60 overflow-auto rounded-lg border bg-muted p-4 font-mono text-sm whitespace-pre-wrap break-words">
              {selectedMessage?.raw_message || "Pesan asli tidak tersedia."}
            </pre>
            {selectedMessage && <OrderSourcePhotos orderId={selectedMessage.id} photos={selectedMessage.source_photos} token={token} />}
            {selectedMessage && (
              <div className="mt-5 px-px pb-px">
                <OrderTelegramConversation key={selectedMessage.id} orderId={selectedMessage.id}
                  replies={selectedMessage.telegram_conversation} token={token}
                  canReply={Boolean(selectedOrder && canQuickAction(selectedOrder))} />
              </div>
            )}
          </div>

          {selectedOrder && canQuickAction(selectedOrder) && (
            <div className="mt-5 flex gap-2 border-t pt-4">
              <Button className="flex-1" onClick={() => openQuickResult(selectedOrder)}>
                Kirim Hasil
              </Button>
              <Button className="flex-1" variant="outline" onClick={() => openQuickComplete(selectedOrder)}>
                Complete Order
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(quickResultOrder)}
        onOpenChange={(open) => {
          if (!open && !quickActionLoading && !quickUpload.preparing) setQuickResultOrder(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Kirim Hasil · Order #{quickResultOrder?.id}</DialogTitle>
            <DialogDescription>
              Hasil akan disimpan dan dikirim ke grup Telegram asal order.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={handleQuickResult}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files)
              if (files.length) {
                event.preventDefault()
                addQuickFiles(files, "result")
              }
            }}
          >
            <Textarea
              className="min-h-28"
              value={quickResultContent}
              onChange={(event) => setQuickResultContent(event.target.value)}
              placeholder="Tulis hasil pekerjaan"
              disabled={quickActionLoading || quickUpload.preparing}
            />
            <div className="space-y-2">
              <input
                type="file"
                multiple
                disabled={quickActionLoading || quickUpload.preparing}
                className="block w-full cursor-pointer rounded-lg border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-medium"
                onChange={(event) => {
                      addQuickFiles(Array.from(event.currentTarget.files || []), "result")
                      event.currentTarget.value = ""
                    }}
              />
              <p className="text-xs text-muted-foreground">Maksimal 10 file, masing-masing 10 MB. File dapat dipilih atau di-copy-paste.</p>
              {quickResultFiles.length > 0 && (
                <div className="rounded-lg border bg-muted/30 p-3 text-sm">
                  {quickResultFiles.map((file) => <p key={`${file.name}-${file.lastModified}-${file.size}`} className="break-all">📎 {file.name}</p>)}
                </div>
              )}
            </div>
            {quickUpload.preparing && <p role="status" className="text-sm text-muted-foreground">Menyiapkan lampiran…</p>}
            {quickResultError && <p className="text-sm text-destructive">{quickResultError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={quickActionLoading || quickUpload.preparing} onClick={() => setQuickResultOrder(null)}>Batal</Button>
              <Button type="submit" disabled={quickActionLoading || quickUpload.preparing || (!quickResultContent.trim() && quickResultFiles.length === 0)}>{quickActionLoading ? "Menyimpan…" : "Kirim Hasil"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog
        open={Boolean(quickCompleteOrder)}
        onOpenChange={(open) => {
          if (!open && !quickActionLoading && !quickUpload.preparing) {
            setQuickCompleteOrder(null)
            setQuickCompleteDetail(null)
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Complete Order · #{quickCompleteOrder?.id}</DialogTitle>
            <DialogDescription>
              {quickCompleteDetail?.results.length === 0
                ? "Tambahkan hasil pekerjaan sebelum menyelesaikan order."
                : "Tandai order ini selesai. Hasil yang sudah tersimpan tetap mengikuti status pengirimannya."}
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={handleQuickComplete}
            onPaste={(event) => {
              const files = Array.from(event.clipboardData.files)
              if (files.length) {
                event.preventDefault()
                addQuickFiles(files, "complete")
              }
            }}
          >
            {quickCompleteDetail?.results.length === 0 && (
              <>
                <Textarea
                  className="min-h-28"
                  value={quickCompleteContent}
                  onChange={(event) => setQuickCompleteContent(event.target.value)}
                  placeholder="Tulis hasil pekerjaan"
                  disabled={quickActionLoading || quickUpload.preparing}
                />
                <div className="space-y-2">
                  <input
                    type="file"
                    multiple
                    disabled={quickActionLoading || quickUpload.preparing}
                    className="block w-full cursor-pointer rounded-lg border bg-background px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-muted file:px-3 file:py-1 file:text-sm file:font-medium"
                    onChange={(event) => {
                      addQuickFiles(Array.from(event.currentTarget.files || []), "complete")
                      event.currentTarget.value = ""
                    }}
                  />
                  {quickCompleteFiles.length > 0 && <div className="rounded-lg border bg-muted/30 p-3 text-sm">{quickCompleteFiles.map((file) => <p key={`${file.name}-${file.lastModified}-${file.size}`} className="break-all">📎 {file.name}</p>)}</div>}
                </div>
              </>
            )}
            {quickUpload.preparing && <p role="status" className="text-sm text-muted-foreground">Menyiapkan lampiran…</p>}
            {quickCompleteError && <p className="text-sm text-destructive">{quickCompleteError}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" disabled={quickActionLoading || quickUpload.preparing} onClick={() => { setQuickCompleteOrder(null); setQuickCompleteDetail(null) }}>Batal</Button>
              <Button type="submit" disabled={quickActionLoading || quickUpload.preparing}>{quickActionLoading ? "Menyimpan…" : "Selesaikan order"}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
