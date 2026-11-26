const { unlink } = require("node:fs/promises");
const { formatCompletionResult } = require("../config/telegram");
const orderService = require("../services/order.service");
const telegramService = require("../services/telegram.service");
const realtimeService = require("../services/realtime.service");
const orderSourceRepository = require("../repositories/order-source.repository");
const conversationRepository = require("../repositories/order-conversation.repository");

const conversationMediaTypes = {
  photo: "image/jpeg", video: "video/mp4", video_note: "video/mp4", animation: "video/mp4",
  voice: "audio/ogg", audio: "audio/mpeg", sticker: "image/webp", sticker_video: "video/webm",
};
const playableAudioTypes = new Set(["audio/mpeg", "audio/mp4", "audio/ogg", "audio/wav", "audio/webm"]);

async function markConversationRead(req, res) {
  try {
    const { id } = req.params;
    const throughId = req.body?.through_id;
    if (!/^\d+$/.test(id) || typeof throughId !== "string" || !/^[1-9]\d*$/.test(throughId)) {
      return res.status(400).json({ success: false, message: "ID pesan tidak valid." });
    }
    const order = await orderService.getOrderById(id, req.user);
    await conversationRepository.markRead(order.id, req.user.id, throughId);
    return res.status(200).json({ success: true });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: "Status baca belum dapat disimpan." });
  }
}

async function replyToConversation(req, res) {
  let queued = false;
  try {
    const { id, messageId } = req.params;
    if (!/^\d+$/.test(id) || !/^\d+$/.test(messageId)) {
      return res.status(400).json({ success: false, message: "ID order atau pesan tidak valid." });
    }
    if (req.user.role !== "HD") {
      return res.status(403).json({ success: false, message: "Balasan hanya dapat dikirim oleh HD yang menangani order." });
    }
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    const attachment = req.file;
    if ((!content && !attachment) || (attachment && !attachment.size)) {
      return res.status(400).json({ success: false, message: "Isi balasan atau pilih satu lampiran." });
    }
    const maxLength = attachment ? 1024 : 4096;
    if (content.length > maxLength) {
      return res.status(400).json({ success: false, message: `Balasan maksimal ${maxLength} karakter.` });
    }
    const order = await orderService.getOrderById(id, req.user);
    if (Number(order.performance_owner_id) !== Number(req.user.id) || !["IN_PROGRESS", "ESCALATED"].includes(order.status)) {
      return res.status(403).json({ success: false, message: "Balasan hanya dapat dikirim oleh HD yang menangani order aktif." });
    }
    const target = await conversationRepository.findReplyTarget(order.id, messageId, req.user.id);
    if (!target) return res.status(404).json({ success: false, message: "Pesan tujuan tidak tersedia untuk order ini." });
    const result = await telegramService.sendConversationReply({
      orderId: order.id, replyId: messageId, userId: req.user.id, target, content, attachment,
    });
    queued = result.pending === true;
    return res.status(queued ? 202 : 201).json({ success: true, data: result });
  } catch (error) {
    if (!error.statusCode) console.error("Balasan order Telegram gagal:", error.message);
    return res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : "Balasan gagal diproses." });
  } finally {
    if (!queued && req.file?.path) await unlink(req.file.path).catch((error) => {
      console.error("File sementara balasan gagal dihapus:", error.code);
    });
  }
}

async function getConversationReplyDelivery(req, res) {
  try {
    const { id, deliveryId } = req.params;
    if (!/^\d+$/.test(id) || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(deliveryId)) {
      return res.status(400).json({ success: false, message: "ID pengiriman tidak valid." });
    }
    await orderService.getOrderById(id, req.user);
    const result = await telegramService.getConversationReplyDelivery(id, req.user.id, deliveryId);
    if (!result) return res.status(404).json({ success: false, message: "Pengiriman tidak ditemukan." });
    return res.json({ success: true, data: result });
  } catch (error) {
    return res.status(error.statusCode || 500).json({ success: false, message: "Status pengiriman tidak dapat dimuat." });
  }
}

async function getConversationMedia(req, res) {
  try {
    const { id, messageId } = req.params;
    if (!/^\d+$/.test(messageId)) return res.status(400).json({ success: false, message: "ID pesan tidak valid" });
    await orderService.getOrderById(id, req.user);
    const media = await conversationRepository.findMedia(id, messageId);
    if (!media) return res.status(404).json({ success: false, message: "Lampiran tidak ditemukan" });

    const filename = await telegramService.getConversationMedia(media);
    const type = playableAudioTypes.has(media.mime_type) && ["audio", "voice"].includes(media.media_kind)
      ? media.mime_type : conversationMediaTypes[media.media_kind];
    res.set({ "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" });
    if (!type) res.attachment(media.file_name || "lampiran-telegram");
    res.type(type || "application/octet-stream");
    res.sendFile(filename);
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.statusCode ? error.message : "Lampiran gagal dimuat" });
  }
}

async function getSourcePhoto(req, res) {
  try {
    if (!/^\d+$/.test(req.params.photoId)) return res.status(400).json({ success: false, message: "ID foto tidak valid" });
    await orderService.getOrderById(req.params.id, req.user);
    const photo = await orderSourceRepository.find(req.params.id, req.params.photoId);
    if (!photo) return res.status(404).json({ success: false, message: "Foto tidak ditemukan" });
    const filename = await telegramService.getSourcePhoto(photo);
    res.set("Cache-Control", "private, no-store");
    res.type("image/jpeg");
    res.sendFile(filename);
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message || "Foto tidak dapat dimuat" });
  }
}

async function searchOrders(req, res) {
  try {
    const data = await orderService.searchOrders(req.query, req.user);
    return res.json({ success: true, data });
  } catch (error) {
    if (!error.statusCode) console.error("Pencarian order gagal:", error.code);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : "Pencarian order gagal. Coba kata kunci yang lebih spesifik.",
    });
  }
}

async function getAllOrders(req, res) {
  try {
    const {
      status,
      active_only,
      city_id,
      segment_id,
      user_id,
      telegram_group_id,
      telegram_group_ids,
    } = req.query;

    const currentUser = req.user;

    const filters = {
      status,
      active_only,
      city_id,
      segment_id,
      user_id,
      telegram_group_id,
      telegram_group_ids,
    };

    const orders = await orderService.getAllOrders(
      filters,
      currentUser,
    );

    return res.status(200).json({
      success: true,
      total: orders.length,
      data: orders,
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message:
        error.message || "Gagal mengambil data order",
    });
  }
}

async function getOrderById(req, res) {
  try {
    const { id } = req.params;
    const currentUser = req.user;

    const order = await orderService.getOrderById(
      id,
      currentUser,
    );

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order tidak ditemukan",
      });
    }

    return res.status(200).json({
      success: true,
      data: { ...order, telegram_conversation: await conversationRepository.list(order.id) },
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message:
        error.message || "Gagal mengambil detail order",
    });
  }
}

async function claimOrder(req, res) {
  try {
    const { id } = req.params;
    const userId = req.user.id;

    const result = await orderService.claimOrder(id, userId);

    if (!result.telegram_queued) void telegramService.notifyOrderClaim(result);
    realtimeService.emitOrdersChanged();

    return res.status(200).json({
      success: true,
      message: "Order berhasil di-claim",
      data: result,
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Gagal claim order",
    });
  }
}

async function reassignOrder(req, res) {
  try {
    const { id } = req.params;

    const actorUserId = req.user.id;

    const { target_user_id: targetUserId, reason } = req.body;

    if (!targetUserId || !reason) {
      return res.status(400).json({
        success: false,
        message: "target_user_id dan reason wajib diisi",
      });
    }

    const result = await orderService.reassignOrder(
      id,
      actorUserId,
      targetUserId,
      reason,
    );
    realtimeService.emitOrdersChanged();

    return res.status(200).json({
      success: true,
      message: "Order berhasil di-reassign",
      data: result,
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Gagal reassign order",
    });
  }
}

async function getReassignTargets(req, res) {
  try {
    const { id } = req.params;

    const targets = await orderService.getReassignTargets(
      id,
      req.user,
    );

    return res.status(200).json({
      success: true,
      data: targets,
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message:
        error.message || "Gagal mengambil daftar HD tujuan",
    });
  }
}

async function escalateOrder(req, res) {
  try {
    const { id } = req.params;

    const actorUserId = req.user.id;

    const { reason } = req.body;

    if (!reason) {
      return res.status(400).json({
        success: false,
        message: "reason wajib diisi",
      });
    }

    const result = await orderService.escalateOrder(id, actorUserId, reason);
    realtimeService.emitOrdersChanged();

    return res.status(200).json({
      success: true,
      message: "Order berhasil di-escalate",
      data: result,
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Gagal escalate order",
    });
  }
}

async function sendResult(req, res) {
  try {
    const { id } = req.params;

    const userId = req.user.id;

    const {
      content,
      telegram_chat_id,
      telegram_message_id,
    } = req.body;

    const files = (req.files || []).map((file) => ({
      file_name: file.originalname,
      file_url: `${req.protocol}://${req.get("host")}/uploads/results/${file.filename}`,
      local_path: file.path,
      mime_type: file.mimetype,
      file_size: file.size,
    }));

    if (!content && files.length === 0) {
      return res.status(400).json({
        success: false,
        message: "Result harus memiliki content atau file",
      });
    }

    const result = await orderService.sendResult(
      id,
      userId,
      content,
      telegram_chat_id ?? null,
      telegram_message_id ?? null,
      files,
    );
    const telegramDelivery = await sendSavedResult(result, {
      ...result.telegram, order_id: id, result_id: result.result_id,
    });
    realtimeService.emitOrdersChanged();

    return res.status(201).json({
      success: true,
      message: resultDeliveryMessage("Hasil order tersimpan", telegramDelivery),
      data: { ...result, telegram_delivery: telegramDelivery },
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Gagal mengirim result",
    });
  }
}

async function sendSavedResult(result, notification) {
  if (result.telegram_queued) {
    return { delivered: false, pending: true, delivery_status: "pending" };
  }

  const delivery = await telegramService.notifyOrderResult(notification);
  if (delivery.message_id && !delivery.outbox_id) {
    try {
      await orderService.markResultTelegramDelivery(
        notification.result_id, notification.chat_id, delivery.message_id, notification.thread_id,
      );
    } catch (error) {
      console.error("Pencatatan pengiriman Telegram result gagal:", error.message);
    }
  }
  return delivery;
}

function resultDeliveryMessage(saved, delivery) {
  if (!delivery) return saved;
  if (delivery.delivered === true) return `${saved}. Hasil terkirim ke Telegram.`;
  if (delivery.pending) return `${saved}. Pengiriman Telegram masuk antrean.`;
  return `${saved}. Pengiriman Telegram perlu diperiksa.`;
}

async function completeOrder(req, res) {
  try {
    const { id } = req.params;

    const userId = req.user.id;

    const files = (req.files || []).map((file) => ({
      file_name: file.originalname,
      file_url: `${req.protocol}://${req.get("host")}/uploads/results/${file.filename}`,
      local_path: file.path,
      mime_type: file.mimetype,
      file_size: file.size,
    }));

    const result = await orderService.completeOrder(id, userId, {
      content: req.body.content || null,
      files,
    });
    let resultDelivery = null;
    if (result.telegram.result) {
      resultDelivery = await sendSavedResult(result, {
        ...result.telegram,
        ...result.telegram.result,
        order_id: id,
        content: formatCompletionResult(result.telegram.result.content, result.telegram.user_name),
      });
    }
    // Results already sent earlier are not repeated when completing an order.
    const completionDelivery = { delivered: false, skipped: true, error: null };
    realtimeService.emitOrdersChanged();

    return res.status(200).json({
      success: true,
      message: resultDeliveryMessage("Order berhasil diselesaikan", resultDelivery),
      data: { ...result, telegram_delivery: { result: resultDelivery, completion: completionDelivery } },
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.message || "Gagal menyelesaikan order",
    });
  }
}

async function getOrderDetail(req, res) {
  try {
    const { id } = req.params;
    const currentUser = req.user;

    const result = await orderService.getOrderDetail(
      id,
      currentUser,
    );

    if (!result) {
      return res.status(404).json({
        success: false,
        message: "Order tidak ditemukan",
      });
    }

    return res.status(200).json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error(error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message:
        error.message || "Gagal mengambil detail order",
    });
  }
}

module.exports = {
  searchOrders,
  getSourcePhoto,
  getConversationMedia,
  replyToConversation,
  getConversationReplyDelivery,
  markConversationRead,
  getAllOrders,
  getOrderById,
  claimOrder,
  getReassignTargets,
  reassignOrder,
  escalateOrder,
  sendResult,
  completeOrder,
  getOrderDetail,
};
