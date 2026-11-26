const orderRepository = require("../repositories/order.repository");
const breakoutRepository = require("../repositories/breakout.repository");
const orderSourceRepository = require("../repositories/order-source.repository");
const conversationRepository = require("../repositories/order-conversation.repository");

async function getAllOrders(filters, currentUser) {
  const scopedFilters = {
    ...filters,
    viewer_user_id: currentUser.id,
  };

  const multipleGroups = filters.telegram_group_ids !== undefined;
  if (multipleGroups || filters.telegram_group_id !== undefined) {
    const groupFilter = multipleGroups ? filters.telegram_group_ids : filters.telegram_group_id;
    const pattern = multipleGroups ? /^\d+(,\d+)*$/ : /^\d+$/;
    const groupIds = typeof groupFilter === "string" && pattern.test(groupFilter)
      ? [...new Set(groupFilter.split(",").map(Number))]
      : [];
    if (!groupIds.length || groupIds.some((id) => !Number.isSafeInteger(id) || id < 1)
      || (multipleGroups && filters.telegram_group_id !== undefined)) {
      throw Object.assign(new Error("ID ruang tidak valid"), { statusCode: 400 });
    }
    const { rooms } = await breakoutRepository.list(currentUser.id);
    const accessibleIds = new Set(rooms.map((room) => Number(room.id)));
    if (groupIds.some((id) => !accessibleIds.has(id))) {
      throw Object.assign(new Error("Ruang tidak tersedia atau tidak dapat diakses"), { statusCode: 403 });
    }
    if (multipleGroups) scopedFilters.telegram_group_ids = groupIds;
    else scopedFilters.telegram_group_id = groupIds[0];
  }

  if (currentUser.role === "HD") {
    scopedFilters.city_id = currentUser.city_id;

    const segmentIds =
      await orderRepository.getUserSegmentIds(
        currentUser.id,
      );

    scopedFilters.allowed_segment_ids = segmentIds;
  }

  if (currentUser.role === "ADMIN") {
    scopedFilters.city_id = currentUser.city_id;
  }

  return await orderRepository.getAllOrders(
    scopedFilters,
  );
}

async function searchOrders({ q, page }, user) {
  const query = typeof q === "string" ? q.trim() : "";
  const exactId = /^#[1-9]\d{0,15}$/.test(query);
  const term = exactId ? query.slice(1) : query;
  const pageNumber = page === undefined ? 1
    : typeof page === "string" && /^[1-9]\d*$/.test(page) ? Number(page) : NaN;
  const offset = (pageNumber - 1) * 20;
  if ((!exactId && term.length < 3) || term.length > 128 || !Number.isSafeInteger(offset)) {
    throw Object.assign(new Error("Masukkan 3–128 karakter atau ID order seperti #42. Halaman harus valid."), { statusCode: 400 });
  }
  if (user.role === "SUPER_ADMIN") return orderRepository.searchOrders({ term, exactId, offset });
  const cityId = Number(user.city_id);
  if (!["HD", "ADMIN"].includes(user.role) || !Number.isSafeInteger(cityId) || cityId < 1) {
    throw Object.assign(new Error("Anda tidak memiliki akses pencarian order."), { statusCode: 403 });
  }
  const segmentIds = user.role === "HD" ? await orderRepository.getUserSegmentIds(user.id) : undefined;
  return orderRepository.searchOrders({ term, exactId, offset, cityId, segmentIds });
}

async function getOrderById(id, currentUser) {
  const order =
    await orderRepository.getOrderById(id);

  if (!order) {
    const error = new Error("Order tidak ditemukan");
    error.statusCode = 404;
    throw error;
  }

  const allowed =
    await canAccessOrder(order, currentUser);

  if (!allowed) {
    const error = new Error(
      "Anda tidak memiliki akses ke order ini",
    );

    error.statusCode = 403;

    throw error;
  }

  return { ...order, source_photos: await orderSourceRepository.list(id) };
}

async function claimOrder(orderId, userId) {
  return await orderRepository.claimOrder(
    orderId,
    userId,
  );
}

async function reassignOrder(
  orderId,
  actorUserId,
  targetUserId,
  reason,
) {
  return await orderRepository.reassignOrder(
    orderId,
    actorUserId,
    targetUserId,
    reason,
  );
}

async function getReassignTargets(orderId, currentUser) {
  const order = await getOrderById(orderId, currentUser);

  if (!order) {
    return null;
  }

  if (order.status !== "IN_PROGRESS") {
    const error = new Error("Order tidak dalam status IN_PROGRESS");
    error.statusCode = 409;
    throw error;
  }

  if (Number(order.performance_owner_id) !== Number(currentUser.id)) {
    const error = new Error("User bukan pemegang aktif order ini");
    error.statusCode = 403;
    throw error;
  }

  return await orderRepository.getReassignTargets(
    order.city_id,
    order.segment_id,
    currentUser.id,
  );
}

async function escalateOrder(
  orderId,
  actorUserId,
  reason,
) {
  return await orderRepository.escalateOrder(
    orderId,
    actorUserId,
    reason,
  );
}

async function sendResult(
  orderId,
  userId,
  content,
  telegramChatId,
  telegramMessageId,
  files,
) {
  return await orderRepository.sendResult(
    orderId,
    userId,
    content,
    telegramChatId,
    telegramMessageId,
    files,
  );
}

async function completeOrder(orderId, userId, completionResult) {
  return await orderRepository.completeOrder(
    orderId,
    userId,
    completionResult,
  );
}

async function markResultTelegramDelivery(resultId, chatId, messageId, threadId) {
  return await orderRepository.markResultTelegramDelivery(resultId, chatId, messageId, threadId);
}

async function getOrderDetail(
  orderId,
  currentUser,
) {
  const result =
    await orderRepository.getOrderDetail(orderId);

  if (!result) {
    return null;
  }

  const allowed =
    await canAccessOrder(
      result.order,
      currentUser,
    );

  if (!allowed) {
    const error = new Error(
      "Anda tidak memiliki akses ke order ini",
    );

    error.statusCode = 403;

    throw error;
  }

  result.order.source_photos = await orderSourceRepository.list(orderId);
  result.telegram_conversation = await conversationRepository.list(orderId);
  return result;
}

// async function canAccessOrder(order, currentUser) {
//   if (!order) {
//     return false;
//   }

//   if (currentUser.role === "SUPER_ADMIN") {
//     return true;
//   }

//   if (currentUser.role === "ADMIN") {
//     return Number(order.city_id) === Number(currentUser.city_id);
//   }

//   if (currentUser.role === "HD") {
//     if (
//       Number(order.city_id) !== Number(currentUser.city_id)
//     ) {
//       return false;
//     }

//     const segmentIds =
//       await orderRepository.getUserSegmentIds(
//         currentUser.id,
//       );

//     return segmentIds
//       .map(Number)
//       .includes(Number(order.segment_id));
//   }

//   return false;
// }

async function canAccessOrder(order, currentUser) {


  if (!order) {
    return false;
  }

  if (currentUser.role === "SUPER_ADMIN") {
    return true;
  }

  if (currentUser.role === "ADMIN") {
    return Number(order.city_id) === Number(currentUser.city_id);
  }

  if (currentUser.role === "HD") {
    if (
      Number(order.city_id) !==
      Number(currentUser.city_id)
    ) {
      return false;
    }

    const segmentIds =
      await orderRepository.getUserSegmentIds(
        currentUser.id,
      );

    //console.log("USER SEGMENTS:", segmentIds);

    return segmentIds
      .map(Number)
      .includes(Number(order.segment_id));
  }

  return false;
}

module.exports = {
  searchOrders,
  getAllOrders,
  getOrderById,
  claimOrder,
  getReassignTargets,
  reassignOrder,
  escalateOrder,
  sendResult,
  completeOrder,
  markResultTelegramDelivery,
  getOrderDetail,
  canAccessOrder
};
