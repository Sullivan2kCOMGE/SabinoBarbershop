import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { once } from "node:events";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";

const project = resolve(import.meta.dirname, "..");

async function freePort() {
  const server = createServer();
  await new Promise((resolveListen) => server.listen(0, "127.0.0.1", resolveListen));
  const port = server.address().port;
  await new Promise((resolveClose) => server.close(resolveClose));
  return port;
}

async function waitForServer(url, child) {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (child.exitCode !== null) throw new Error("Servidor de teste encerrou antes de iniciar.");
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(500) });
      if (response.ok) return;
    } catch {}
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error("Servidor de teste não iniciou.");
}

test("cliente consulta e cancela a reserva pelo link pessoal", { timeout: 20000 }, async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "forj-cancel-test-"));
  const databasePath = join(folder, "test.sqlite");
  const legacyDatabase = new DatabaseSync(databasePath);
  legacyDatabase.exec(`
    CREATE TABLE professionals (
      id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      specialty TEXT NOT NULL DEFAULT '',
      active INTEGER NOT NULL DEFAULT 1 CHECK(active IN (0,1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  legacyDatabase.close();
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ["server.js"], {
    cwd: project,
    env: { ...process.env, PORT: String(port), FORJ_DB_PATH: databasePath, FORJ_DISABLE_WHATSAPP: "1" },
    stdio: "ignore"
  });

  t.after(async () => {
    if (child.exitCode === null) {
      child.kill();
      await Promise.race([once(child, "exit"), new Promise((resolveDelay) => setTimeout(resolveDelay, 1500))]);
    }
    await rm(folder, { recursive: true, force: true });
  });

  await waitForServer(`${base}/api/setup-status`, child);
  const publicData = await fetch(`${base}/api/public`).then((response) => response.json());
  assert.equal(publicData.services.length, 10);
  assert.equal(publicData.plans.length, 0);

  const writeHeaders = { Origin: base, "X-Forj-Request": "1", "Content-Type": "application/json" };
  assert.equal(publicData.hasOpenDay, false);
  assert.equal(publicData.business.phone, "5567991579508");
  assert.equal(publicData.services.find(s => s.name === "Platinado").price_cents, 15000);
  const anonymousAdmin = await fetch(`${base}/api/admin/services`);
  assert.equal(anonymousAdmin.status, 401);

  const setupResponse = await fetch(`${base}/api/setup`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ name: "Admin Teste", username: "admin.teste", password: "TesteSeguro123!" })
  });
  assert.equal(setupResponse.status, 201);
  const cookie = setupResponse.headers.get("set-cookie")?.split(";", 1)[0];
  assert.ok(cookie);
  const adminHeaders = { ...writeHeaders, Cookie: cookie };

  const serviceResponse = await fetch(`${base}/api/admin/services`, {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ name: "Serviço de teste", description: "Teste isolado", price: "45,00", durationMinutes: 30 })
  });
  assert.equal(serviceResponse.status, 201);
  const service = await serviceResponse.json();

  const professionalResponse = await fetch(`${base}/api/admin/professionals`, {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ name: "Barbeiro teste", phone: "5567999887766", specialty: "" })
  });
  assert.equal(professionalResponse.status, 201);
  const professional = await professionalResponse.json();
  const adminProfessionals = await fetch(`${base}/api/admin/professionals`, { headers: { Cookie: cookie } }).then((response) => response.json());
  assert.equal(adminProfessionals.professionals[0].phone, "5567999887766");
  const hoursResponse = await fetch(`${base}/api/admin/hours`, {
    method: "PUT", headers: adminHeaders,
    body: JSON.stringify({ hours: Array.from({ length: 7 }, () => ({ isOpen: true, open: "09:00", close: "20:00" })) })
  });
  assert.equal(hoursResponse.status, 200);
  const publicProfessionals = await fetch(`${base}/api/public`).then((response) => response.json());
  assert.equal(Object.hasOwn(publicProfessionals.professionals[0], "phone"), false);

  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  const date = [tomorrow.getFullYear(), String(tomorrow.getMonth() + 1).padStart(2, "0"), String(tomorrow.getDate()).padStart(2, "0")].join("-");
  const availabilityUrl = `${base}/api/availability?serviceId=${service.id}&professionalId=${professional.id}&date=${date}`;
  const available = await fetch(availabilityUrl).then((response) => response.json());
  assert.ok(available.slots.some((slot) => slot.time === "09:00"));

  const month = date.slice(0, 7);
  const monthAvailability = await fetch(`${base}/api/availability/month?serviceId=${service.id}&professionalId=${professional.id}&month=${month}`).then((response) => response.json());
  assert.equal(monthAvailability.timeZone, "America/Campo_Grande");
  assert.equal(monthAvailability.days.find((item) => item.date === date).available, true);

  const todayParts = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Campo_Grande", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date()).filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
  const today = `${todayParts.year}-${String(todayParts.month).padStart(2, "0")}-${String(todayParts.day).padStart(2, "0")}`;
  const nowMinute = todayParts.hour * 60 + todayParts.minute;
  const todaySlots = await fetch(`${base}/api/availability?serviceId=${service.id}&professionalId=${professional.id}&date=${today}`).then((response) => response.json());
  assert.ok(todaySlots.slots.every((slot) => {
    const [hour, minute] = slot.time.split(":").map(Number);
    return hour * 60 + minute > nowMinute;
  }));
  const pastDateSlots = await fetch(`${base}/api/availability?serviceId=${service.id}&professionalId=${professional.id}&date=2020-01-01`).then((response) => response.json());
  assert.equal(pastDateSlots.slots.length, 0);

  const longServiceResponse = await fetch(`${base}/api/admin/services`, {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ name: "Atendimento de uma hora", description: "Teste de duração", price: "80,00", durationMinutes: 60 })
  });
  assert.equal(longServiceResponse.status, 201);
  const longService = await longServiceResponse.json();
  const longSlots = await fetch(`${base}/api/availability?serviceId=${longService.id}&professionalId=${professional.id}&date=${date}`).then((response) => response.json());
  assert.ok(longSlots.slots.some((slot) => slot.time === "19:00"));
  assert.equal(longSlots.slots.some((slot) => slot.time === "19:30"), false);

  const holdResponse = await fetch(`${base}/api/booking-holds`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ serviceId: service.id, professionalId: professional.id, date, time: "09:00" })
  });
  assert.equal(holdResponse.status, 201);
  const hold = await holdResponse.json();
  assert.ok(hold.expiresAt >= Date.now() + 4 * 60 * 1000);
  assert.ok(hold.expiresAt <= Date.now() + 5 * 60 * 1000 + 1000);

  const heldSlots = await fetch(availabilityUrl).then((response) => response.json());
  assert.equal(heldSlots.slots.some((slot) => slot.time === "09:00"), false);

  const competingHold = await fetch(`${base}/api/booking-holds`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ serviceId: service.id, professionalId: professional.id, date, time: "09:00" })
  });
  assert.equal(competingHold.status, 409);

  const expiryHoldResponse = await fetch(`${base}/api/booking-holds`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ serviceId: service.id, professionalId: professional.id, date, time: "09:30" })
  });
  assert.equal(expiryHoldResponse.status, 201);
  const expiryDatabase = new DatabaseSync(databasePath);
  expiryDatabase.prepare("UPDATE booking_holds SET expires_at = 0 WHERE appointment_date = ? AND start_minute = ?").run(date, 570);
  expiryDatabase.close();
  const afterExpirySlots = await fetch(availabilityUrl).then((response) => response.json());
  assert.ok(afterExpirySlots.slots.some((slot) => slot.time === "09:30"));

  const releaseHoldResponse = await fetch(`${base}/api/booking-holds`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ serviceId: service.id, professionalId: professional.id, date, time: "10:00" })
  });
  assert.equal(releaseHoldResponse.status, 201);
  const releaseHold = await releaseHoldResponse.json();
  const releaseResponse = await fetch(`${base}/api/booking-holds/release`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ holdToken: releaseHold.holdToken })
  });
  assert.deepEqual(await releaseResponse.json(), { released: true });
  const afterReleaseSlots = await fetch(availabilityUrl).then((response) => response.json());
  assert.ok(afterReleaseSlots.slots.some((slot) => slot.time === "10:00"));

  const bookingResponse = await fetch(`${base}/api/bookings`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ serviceId: service.id, professionalId: professional.id, date, time: "09:00", holdToken: hold.holdToken, name: "Cliente teste", phone: "67999990000" })
  });
  assert.equal(bookingResponse.status, 201);
  const booking = await bookingResponse.json();
  assert.equal(booking.notification, "not_configured");
  assert.equal(booking.status, "confirmed");
  assert.match(booking.message, /Agendamento confirmado/);
  assert.match(booking.manageUrl, /^\/gerenciar-agendamento\?token=/);
  const token = new URL(booking.manageUrl, base).searchParams.get("token");
  assert.match(token, /^[A-Za-z0-9_-]{40,60}$/);

  const managePage = await fetch(`${base}${booking.manageUrl}`);
  assert.equal(managePage.status, 200);
  assert.equal(managePage.headers.get("referrer-policy"), "no-referrer");
  assert.match(await managePage.text(), /cancel-booking/);

  const managed = await fetch(`${base}/api/bookings/manage?token=${encodeURIComponent(token)}`).then((response) => response.json());
  assert.equal(managed.appointment.status, "confirmed");
  assert.equal(managed.appointment.canCancel, true);

  const database = new DatabaseSync(databasePath, { readOnly: true });
  const storedToken = database.prepare("SELECT token_hash FROM appointment_manage_tokens WHERE appointment_id = ?").get(booking.id);
  assert.equal(storedToken.token_hash.length, 64);
  assert.notEqual(storedToken.token_hash, token);
  database.close();

  const cancelRequest = () => fetch(`${base}/api/bookings/cancel`, {
    method: "POST", headers: writeHeaders, body: JSON.stringify({ token })
  });
  const cancelResponse = await cancelRequest();
  assert.equal(cancelResponse.status, 200);
  assert.deepEqual(await cancelResponse.json(), { cancelled: true, alreadyCancelled: false });

  const afterCancel = await fetch(`${base}/api/bookings/manage?token=${encodeURIComponent(token)}`).then((response) => response.json());
  assert.equal(afterCancel.appointment.status, "cancelled");
  assert.equal(afterCancel.appointment.canCancel, false);
  assert.deepEqual(await cancelRequest().then((response) => response.json()), { cancelled: true, alreadyCancelled: true });

  const reopened = await fetch(availabilityUrl).then((response) => response.json());
  assert.ok(reopened.slots.some((slot) => slot.time === "09:00"));
  const newHoldResponse = await fetch(`${base}/api/booking-holds`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ serviceId: service.id, professionalId: professional.id, date, time: "09:00" })
  });
  assert.equal(newHoldResponse.status, 201);
  const newHold = await newHoldResponse.json();
  const newBookingResponse = await fetch(`${base}/api/bookings`, {
    method: "POST", headers: writeHeaders,
    body: JSON.stringify({ serviceId: service.id, professionalId: professional.id, date, time: "09:00", holdToken: newHold.holdToken, name: "Cliente teste", phone: "67999990000" })
  });
  assert.equal(newBookingResponse.status, 201);
  const newBooking = await newBookingResponse.json();
  const listActive = () => fetch(`${base}/api/admin/appointments?status=active`, { headers: { Cookie: cookie } }).then(r => r.json());
  assert.ok((await listActive()).appointments.some(item => item.id === newBooking.id && item.status === "confirmed"));
  const adminDelete = await fetch(`${base}/api/admin/appointments/${newBooking.id}/status`, {
    method: "PATCH", headers: adminHeaders, body: JSON.stringify({ status: "cancelled" })
  });
  assert.equal(adminDelete.status, 200);
  assert.equal((await listActive()).appointments.some(item => item.id === newBooking.id), false);
  const archived = await fetch(`${base}/api/admin/appointments?status=cancelled`, { headers: { Cookie: cookie } }).then(r => r.json());
  assert.ok(archived.appointments.some(item => item.id === newBooking.id));
  assert.ok((await fetch(availabilityUrl).then(r => r.json())).slots.some(slot => slot.time === "09:00"));

});
