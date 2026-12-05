import test from "node:test";
import assert from "node:assert/strict";
import { buildAvailableSlots, overlaps, parseDate, parseTime } from "../booking.js";

test("valida datas e horários reais", () => {
  assert.equal(parseDate("2026-12-04")?.getDate(), 4);
  assert.equal(parseDate("2026-02-30"), null);
  assert.equal(parseTime("09:30"), 570);
  assert.equal(parseTime("25:00"), null);
});

test("intervalos adjacentes não são conflito; sobreposição é conflito", () => {
  assert.equal(overlaps(540, 600, 600, 660), false);
  assert.equal(overlaps(540, 600, 599, 660), true);
});

test("gera horários respeitando duração, expediente, agendamentos e bloqueios", () => {
  const slots = buildAvailableSlots({
    openMinute: 540,
    closeMinute: 660,
    durationMinutes: 30,
    stepMinutes: 30,
    appointments: [{ startMinute: 570, endMinute: 600 }],
    blocks: [{ startMinute: 630, endMinute: 660 }]
  });
  assert.deepEqual(slots.map((slot) => slot.time), ["09:00", "10:00"]);
});

test("não oferece agendamento que termina depois do expediente", () => {
  const slots = buildAvailableSlots({ openMinute: 540, closeMinute: 600, durationMinutes: 45 });
  assert.deepEqual(slots.map((slot) => slot.time), ["09:00", "09:15"]);
});

test("não oferece horários que já passaram no dia atual", () => {
  const slots = buildAvailableSlots({
    openMinute: 540,
    closeMinute: 1200,
    durationMinutes: 30,
    stepMinutes: 15,
    nowMinute: 17 * 60
  });
  assert.equal(slots.some((slot) => slot.time === "17:00"), false);
  assert.ok(slots.every((slot) => slot.startMinute > 17 * 60));
});
