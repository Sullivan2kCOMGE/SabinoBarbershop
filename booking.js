export function parseDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(year, month - 1, day);
  if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) return null;
  return date;
}

export function parseTime(value) {
  if (typeof value !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) return null;
  const [hours, minutes] = value.split(":").map(Number);
  return hours * 60 + minutes;
}

export function formatTime(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function overlaps(startA, endA, startB, endB) {
  return startA < endB && startB < endA;
}

export function buildAvailableSlots({ openMinute, closeMinute, durationMinutes, stepMinutes = 15, appointments = [], blocks = [], nowMinute = -1 }) {
  if (![openMinute, closeMinute, durationMinutes, stepMinutes].every(Number.isInteger)) return [];
  if (openMinute < 0 || closeMinute > 1440 || openMinute >= closeMinute || durationMinutes <= 0 || stepMinutes <= 0) return [];

  const slots = [];
  for (let start = openMinute; start + durationMinutes <= closeMinute; start += stepMinutes) {
    const end = start + durationMinutes;
    if (start <= nowMinute) continue;
    const appointmentConflict = appointments.some((item) => overlaps(start, end, item.startMinute, item.endMinute));
    const blockConflict = blocks.some((item) => overlaps(start, end, item.startMinute, item.endMinute));
    if (!appointmentConflict && !blockConflict) slots.push({ startMinute: start, endMinute: end, time: formatTime(start) });
  }
  return slots;
}
