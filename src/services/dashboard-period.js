const WIB_SECONDS = 7 * 60 * 60;
const DAY_SECONDS = 24 * 60 * 60;

function dashboardPeriod(period, now = Date.now()) {
  const current = Math.floor(now / 1000);
  const local = new Date((current + WIB_SECONDS) * 1000);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth();
  const day = local.getUTCDate();
  const today = Date.UTC(year, month, day) / 1000;
  const startLocal = period === "month" ? Date.UTC(year, month, 1) / 1000
    : period === "week" ? today - ((local.getUTCDay() + 6) % 7) * DAY_SECONDS : today;
  const step = period === "day" ? 3600 : period === "week" ? DAY_SECONDS : 7 * DAY_SECONDS;
  const start = startLocal - WIB_SECONDS;
  const bucketCount = Math.floor((current - start) / step) + 1;
  return { start, end: current + 1, step, bucketCount, today: today - WIB_SECONDS };
}

module.exports = { dashboardPeriod };
