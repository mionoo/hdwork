const dashboardRepository = require("../repositories/dashboard.repository");

async function getSummary(userId, cityId) {
  return await dashboardRepository.getSummary(userId, cityId);
}

async function getCities(userId) {
  return await dashboardRepository.getCities(userId);
}

async function getTeam(userId, cityId) {
  return await dashboardRepository.getTeam(userId, cityId);
}

async function getReports(userId, cityId) {
  return await dashboardRepository.getReports(userId, cityId);
}

async function getWorkResults(userId, { city_id, period = "day", type, page = "1" }) {
  const positiveNumber = (value) => typeof value === "string" && /^[1-9]\d*$/.test(value)
    && Number.isSafeInteger(Number(value));
  if (!["day", "week", "month"].includes(period)
    || (type !== undefined && (typeof type !== "string" || !/^[A-Z0-9_]{1,32}$/.test(type)))
    || (city_id !== undefined && !positiveNumber(city_id))
    || !positiveNumber(page) || !Number.isSafeInteger(20 * (Number(page) - 1))) {
    throw Object.assign(new Error("Filter hasil pekerjaan tidak valid."), { statusCode: 400 });
  }
  return dashboardRepository.getWorkResults(userId, city_id, period, type, Number(page));
}

module.exports = {
  getWorkResults,
  getSummary,
  getCities,
  getTeam,
  getReports,
};
