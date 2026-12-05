import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { buildAvailableSlots, formatTime, parseDate, parseTime } from "./booking.js";

import { BUSINESS } from "./public/business-config.js";

const BUSINESS_TIME_ZONE = BUSINESS.timezone;
const BOOKING_HOLD_MS = 5 * 60 * 1000;
const SESSION_MS = 1000 * 60 * 60 * 12;

const loginAttempts = new Map();

function nowIso() {
  return new Date().toISOString();
}

function zonedParts(timestamp = Date.now()) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date(timestamp)).filter((part) => part.type !== "literal").map((part) => [part.type, Number(part.value)]));
}

function todayString() {
  const { year, month, day } = zonedParts();
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function minuteNow() {
  const { hour, minute } = zonedParts();
  return hour * 60 + minute;
}

function localTimestamp(dateValue, minute) {
  const date = parseDate(dateValue);
  const localAsUtc = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), Math.floor(minute / 60), minute % 60);
  const offsetParts = zonedParts(localAsUtc);
  const representedAsUtc = Date.UTC(offsetParts.year, offsetParts.month - 1, offsetParts.day, offsetParts.hour, offsetParts.minute, offsetParts.second);
  return localAsUtc - (representedAsUtc - localAsUtc);
}

function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

function moneyToCents(value) {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value * 100);
  if (typeof value !== "string") return null;
  const normalized = value.trim().replace(/R\$\s?/i, "").replace(/\./g, "").replace(",", ".");
  if (!/^\d+(\.\d{1,2})?$/.test(normalized)) return null;
  const amount = Number(normalized);
  return Number.isSafeInteger(Math.round(amount * 100)) && amount >= 0 ? Math.round(amount * 100) : null;
}

function requiredText(value, label, max = 120) {
  if (typeof value !== "string") throw httpError(400, `${label} é obrigatório.`);
  const clean = value.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (!clean || clean.length > max) throw httpError(400, `${label} deve ter entre 1 e ${max} caracteres.`);
  return clean;
}

function optionalText(value, max = 1000) {
  if (value == null) return "";
  if (typeof value !== "string") throw httpError(400, "Texto inválido.");
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "").trim().slice(0, max);
}

function validId(value, label = "Identificador") {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw httpError(400, `${label} inválido.`);
  return id;
}

function validPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 13) throw httpError(400, "Informe um telefone com DDD.");
  return digits;
}

export function httpError(status, message) {
  const error = new Error(message);
  error.status = status;
  return error;
}

export function json(res, status, data) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(JSON.stringify(data));
}

function readCookies(req) {
  return Object.fromEntries((req.headers.cookie || "").split(";").map((part) => {
    const index = part.indexOf("=");
    try { return index < 0 ? ["", ""] : [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())]; }
    catch { return ["", ""]; }
  }).filter(([key]) => key));
}

function setSessionCookie(res, token, req) {
  const secure = req.socket.encrypted ? "; Secure" : "";
  res.setHeader("Set-Cookie", `forj_session=${encodeURIComponent(token)}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${SESSION_MS / 1000}${secure}`);
}

function clearSessionCookie(res, req) {
  const secure = req.socket.encrypted ? "; Secure" : "";
  res.setHeader("Set-Cookie", `forj_session=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0${secure}`);
}

export function createApi(db, env, commit, cloud = false) {
  async function getAdmin(req) {
    const token = readCookies(req).forj_session;
    if (!token || token.length > 160) return null;
    const session = (await db.prepare(`
      SELECT admins.id, admins.name, admins.username, admins.role
      FROM sessions JOIN admins ON admins.id = sessions.admin_id
      WHERE sessions.token_hash = ? AND sessions.expires_at > ? AND admins.status = 'active'
    `).get(sha256(token), Date.now()));
    return session || null;
  }

  function assertSameOrigin(req) {
    const origin = req.headers.origin;
    if (!origin) throw httpError(403, "Origem da solicitação não autorizada.");
    let parsed;
    try { parsed = new URL(origin); } catch { throw httpError(403, "Origem inválida."); }
    const host = req.headers.host;
    if (!host || parsed.host !== host || parsed.protocol !== (req.socket.encrypted ? "https:" : "http:")) {
      throw httpError(403, "Solicitação de origem diferente bloqueada.");
    }
    if (req.headers["x-forj-request"] !== "1") throw httpError(403, "Solicitação inválida.");
  }

  async function readJson(req) {
    let body = "";
  let size = 0;
  const decoder = new TextDecoder();
    for await (const chunk of req) {
    size += chunk.byteLength;
    if (size > 64 * 1024) throw httpError(413, "Dados enviados excedem o limite permitido.");
    body += decoder.decode(chunk, { stream: true });
    }
  body += decoder.decode();
    if (!body) return {};
    try {
      const value = JSON.parse(body);
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid object");
      return value;
    } catch {
      throw httpError(400, "Formato de dados inválido.");
    }
  }

  function audit(adminId, action, entityType, entityId = null, details = "") {
    db.prepare(`
      INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(adminId, action, entityType, entityId, optionalText(details, 500), nowIso());
  }

  async function findManagedAppointment(token) {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
      throw httpError(400, "Link de gerenciamento inválido.");
    }
    const row = (await db.prepare(`
      SELECT t.expires_at, t.cancelled_at,
        a.id, a.appointment_date, a.start_minute, a.end_minute, a.status,
        a.service_name, c.name AS customer_name, p.name AS professional_name
      FROM appointment_manage_tokens t
      JOIN appointments a ON a.id = t.appointment_id
      JOIN customers c ON c.id = a.customer_id
      JOIN professionals p ON p.id = a.professional_id
      WHERE t.token_hash = ?
    `).get(sha256(token)));
    if (!row) throw httpError(404, "Agendamento não encontrado. Confira o link recebido.");
    return row;
  }

  async function getManagedAppointment(token) {
    const row = await findManagedAppointment(token);
    return {
      id: row.id, customerName: row.customer_name, service: row.service_name,
      professional: row.professional_name, date: row.appointment_date,
      startMinute: row.start_minute, endMinute: row.end_minute, status: row.status,
      canCancel: ["pending", "confirmed"].includes(row.status) && row.expires_at > Date.now()
    };
  }

  async function cancelManagedAppointment(token) {
    return await (async () => {
      const appointment = await findManagedAppointment(token);
      if (appointment.status === "cancelled") return { cancelled: true, alreadyCancelled: true };
      if (!["pending", "confirmed"].includes(appointment.status)) {
        throw httpError(409, "Este agendamento não pode mais ser cancelado pelo link.");
      }
      if (appointment.expires_at <= Date.now()) {
        throw httpError(409, "O horário já começou ou passou. Entre em contato com a barbearia.");
      }
      const now = nowIso();
      db.prepare("UPDATE appointments SET status = 'cancelled', updated_at = ? WHERE id = ?").run(now, appointment.id);
      db.prepare("UPDATE appointment_manage_tokens SET cancelled_at = ? WHERE appointment_id = ?").run(now, appointment.id);
      db.prepare(`
        INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details, created_at)
        VALUES (NULL, 'customer_cancelled_appointment', 'appointment', ?, 'Cancelamento pelo link do cliente', ?)
      `).run(appointment.id, now);
      return { cancelled: true, alreadyCancelled: false };
    })();
  }

  async function getDrinkRules() {
    const row = (await db.prepare("SELECT value FROM settings WHERE key = 'drink_rules'").get());
    if (!row) return { configured: false, eligibleServiceIds: [], scope: "", maxPerCustomer: null, notes: "" };
    try { return JSON.parse(row.value); } catch {
      return { configured: false, eligibleServiceIds: [], scope: "", maxPerCustomer: null, notes: "" };
    }
  }

  async function getSlots(dateValue, serviceId, professionalId, excludeAppointmentId = null, excludeHoldHash = null) {
    const date = parseDate(dateValue);
    if (!date) throw httpError(400, "Data inválida.");
    if (dateValue < todayString()) return [];
    const service = (await db.prepare("SELECT id, duration_minutes, active FROM services WHERE id = ?").get(serviceId));
    const professional = (await db.prepare("SELECT id, active FROM professionals WHERE id = ?").get(professionalId));
    if (!service || !service.active || !service.duration_minutes || !professional || !professional.active) return [];

    const hours = (await db.prepare("SELECT is_open, open_minute, close_minute FROM opening_hours WHERE weekday = ?").get(date.getDay()));
    if (!hours || !hours.is_open) return [];

    const appointments = (await db.prepare(`
      SELECT start_minute AS startMinute, end_minute AS endMinute
      FROM appointments
      WHERE appointment_date = ? AND professional_id = ?
        AND status IN ('pending','confirmed')
        AND (? IS NULL OR id != ?)
      UNION ALL
      SELECT start_minute AS startMinute, end_minute AS endMinute
      FROM booking_holds
      WHERE appointment_date = ? AND professional_id = ? AND expires_at > ?
        AND (? IS NULL OR token_hash != ?)
    `).all(dateValue, professionalId, excludeAppointmentId, excludeAppointmentId,
      dateValue, professionalId, Date.now(), excludeHoldHash, excludeHoldHash));

    const blocks = (await db.prepare(`
      SELECT start_minute AS startMinute, end_minute AS endMinute
      FROM time_blocks
      WHERE block_date = ? AND (professional_id IS NULL OR professional_id = ?)
    `).all(dateValue, professionalId));

    return buildAvailableSlots({
      openMinute: hours.open_minute,
      closeMinute: hours.close_minute,
      durationMinutes: service.duration_minutes,
      stepMinutes: 15,
      appointments,
      blocks,
      nowMinute: dateValue === todayString() ? minuteNow() : -1
    });
  }

  async function createCustomer(name, phone) {
    const now = nowIso();
    const existing = (await db.prepare("SELECT id FROM customers WHERE phone = ?").get(phone));
    if (existing) {
      db.prepare("UPDATE customers SET name = ?, updated_at = ? WHERE id = ?").run(name, now, existing.id);
      return existing.id;
    }
    return (await db.prepare("INSERT INTO customers (name, phone, created_at, updated_at) VALUES (?, ?, ?, ?)").insert(name, phone, now, now)).lastInsertRowid;
  }

  function validateAppointmentInput(body) {
    const serviceId = validId(body.serviceId, "Serviço");
    const professionalId = validId(body.professionalId, "Profissional");
    const appointmentDate = requiredText(body.date, "Data", 10);
    if (!parseDate(appointmentDate)) throw httpError(400, "Data inválida.");
    if (appointmentDate < todayString()) throw httpError(400, "Não é possível agendar em uma data passada.");
    const startMinute = parseTime(body.time);
    if (startMinute == null) throw httpError(400, "Horário inválido.");
    const name = requiredText(body.name, "Nome", 100);
    const phone = validPhone(body.phone);
    return { serviceId, professionalId, appointmentDate, startMinute, name, phone, notes: optionalText(body.notes, 500) };
  }

  async function createBookingHold(body) {
    const serviceId = validId(body.serviceId, "Serviço");
    const professionalId = validId(body.professionalId, "Profissional");
    const date = requiredText(body.date, "Data", 10);
    if (!parseDate(date)) throw httpError(400, "Data inválida.");
    if (date < todayString()) throw httpError(400, "Não é possível reservar uma data passada.");
    const startMinute = parseTime(body.time);
    if (startMinute == null) throw httpError(400, "Horário inválido.");
    const service = (await db.prepare("SELECT duration_minutes FROM services WHERE id = ? AND active = 1").get(serviceId));
    if (!service?.duration_minutes) throw httpError(409, "A duração deste serviço ainda não foi configurada.");
    const professional = (await db.prepare("SELECT id FROM professionals WHERE id = ? AND active = 1").get(professionalId));
    if (!professional) throw httpError(404, "Profissional não encontrado ou indisponível.");

    const slot = (await getSlots(date, serviceId, professionalId)).find((item) => item.startMinute === startMinute);
    if (!slot) throw httpError(409, "Este horário acabou de ficar indisponível. Escolha outro.");
    db.prepare("DELETE FROM booking_holds WHERE expires_at <= ?").run(Date.now());
    const token = randomBytes(32).toString("base64url");
    const expiresAt = Date.now() + BOOKING_HOLD_MS;
    db.prepare(`
      INSERT INTO booking_holds (token_hash, service_id, professional_id, appointment_date, start_minute, end_minute, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(sha256(token), serviceId, professionalId, date, slot.startMinute, slot.endMinute, expiresAt, nowIso());
    return { holdToken: token, expiresAt, holdSeconds: BOOKING_HOLD_MS / 1000 };
  }

  async function releaseBookingHold(token) {
    if (typeof token !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) return { released: false };
    const hash = sha256(token);
    if (!(await db.prepare("SELECT id FROM booking_holds WHERE token_hash = ?").get(hash))) return { released: false };
    db.prepare("DELETE FROM booking_holds WHERE token_hash = ?").run(hash);
    return { released: true };
  }

  async function insertAppointment(body, source, adminId = null, existingId = null) {
    const data = validateAppointmentInput(body);
    let ownHoldHash = null;
    if (source === "public") {
      if (typeof body.holdToken !== "string" || !/^[A-Za-z0-9_-]{40,60}$/.test(body.holdToken)) {
        throw httpError(409, "Sua reserva temporária expirou. Escolha o horário novamente.");
      }
      ownHoldHash = sha256(body.holdToken);
      const hold = (await db.prepare("SELECT * FROM booking_holds WHERE token_hash = ? AND expires_at > ?")
        .get(ownHoldHash, Date.now()));
      if (!hold || hold.service_id !== data.serviceId || hold.professional_id !== data.professionalId ||
          hold.appointment_date !== data.appointmentDate || hold.start_minute !== data.startMinute) {
        throw httpError(409, "Sua reserva temporária expirou ou mudou. Escolha o horário novamente.");
      }
    }
    const service = (await db.prepare("SELECT * FROM services WHERE id = ? AND active = 1").get(data.serviceId));
    if (!service) throw httpError(404, "Serviço não encontrado ou indisponível.");
    if (!service.duration_minutes) throw httpError(409, "A duração deste serviço precisa ser configurada no painel antes do agendamento.");
    const professional = (await db.prepare("SELECT id FROM professionals WHERE id = ? AND active = 1").get(data.professionalId));
    if (!professional) throw httpError(404, "Profissional não encontrado ou indisponível.");

    const slots = await getSlots(data.appointmentDate, data.serviceId, data.professionalId, existingId, ownHoldHash);
    const selectedSlot = slots.find((slot) => slot.startMinute === data.startMinute);
    if (!selectedSlot) throw httpError(409, "Esse horário acabou de ficar indisponível. Escolha outro horário.");

    const customerId = await createCustomer(data.name, data.phone);
    const bookingType = source === "admin" && body.bookingType === "membership" ? "membership" : "service";
    let membershipId = null;
    let priceCents = service.price_cents;
    if (bookingType === "membership") {
      const membershipIdInput = validId(body.membershipId, "Mensalidade");
      const membership = (await db.prepare(`
        SELECT m.*, p.included_service_ids, p.usage_limit
        FROM memberships m JOIN plans p ON p.id = m.plan_id
        WHERE m.id = ? AND m.customer_id = ?
      `).get(membershipIdInput, customerId));
      if (!membership || membership.status !== "active" || membership.start_date > data.appointmentDate ||
          (membership.end_date && membership.end_date < data.appointmentDate)) {
        throw httpError(409, "Não há uma mensalidade ativa e válida para este cliente nesta data.");
      }
      const includedServices = JSON.parse(membership.included_service_ids || "[]");
      if (!includedServices.includes(service.id) || !membership.usage_limit) {
        throw httpError(409, "Configure os serviços incluídos e o limite de utilizações do plano antes de usar a mensalidade.");
      }
      const reservedUses = (await db.prepare(`
        SELECT COUNT(*) AS total FROM appointments
        WHERE membership_id = ? AND status IN ('pending','confirmed')
      `).get(membership.id)).total;
      if (membership.uses_count + reservedUses >= membership.usage_limit) {
        throw httpError(409, "O limite de utilizações desta mensalidade já está reservado ou foi atingido.");
      }
      membershipId = membership.id;
      priceCents = 0;
    }
    const now = nowIso();
    const result = (await db.prepare(`
      INSERT INTO appointments (
        customer_id, service_id, professional_id, membership_id, appointment_date, start_minute, end_minute,
        service_name, service_price_cents, service_duration_minutes, booking_type, status, notes,
        source, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'confirmed', ?, ?, ?, ?)
    `).insert(
      customerId, service.id, professional.id, membershipId, data.appointmentDate, selectedSlot.startMinute, selectedSlot.endMinute,
      service.name, priceCents, service.duration_minutes, bookingType, data.notes, source, now, now
    ));
    const appointmentId = Number(result.lastInsertRowid);
    if (ownHoldHash) db.prepare("DELETE FROM booking_holds WHERE token_hash = ?").run(ownHoldHash);
    let manageUrl = null;
    if (source === "public") {
      const token = randomBytes(32).toString("base64url");
      const expiresAt = localTimestamp(data.appointmentDate, selectedSlot.startMinute);
      db.prepare("INSERT INTO appointment_manage_tokens (appointment_id, token_hash, expires_at, created_at) VALUES (?, ?, ?, ?)")
        .run(appointmentId, sha256(token), expiresAt, nowIso());
      manageUrl = "/gerenciar-agendamento?token=" + encodeURIComponent(token);
    }
    if (adminId) audit(adminId, "appointment_created", "appointment", appointmentId);
    return { id: appointmentId, status: "confirmed", date: data.appointmentDate, time: body.time, manageUrl };
  }

  function hashPassword(password, salt = randomBytes(16).toString("hex")) {
    const hash = scryptSync(password, salt, 64).toString("hex");
    return { salt, hash };
  }

  function checkPassword(password, salt, expectedHash) {
    const actual = scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHash, "hex");
    return expected.length === actual.length && timingSafeEqual(actual, expected);
  }

  function makeSession(adminId, req, res) {
    const token = randomBytes(32).toString("base64url");
    db.prepare("INSERT INTO sessions (token_hash, admin_id, created_at, expires_at) VALUES (?, ?, ?, ?)")
      .run(sha256(token), adminId, nowIso(), Date.now() + SESSION_MS);
    setSessionCookie(res, token, req);
  }

  function rateLimitKey(req, username) {
    return `${req.socket.remoteAddress || "unknown"}:${String(username).toLowerCase().slice(0, 40)}`;
  }

  function allowLogin(key) {
    const current = loginAttempts.get(key);
    if (!current) return true;
    if (current.blockedUntil && current.blockedUntil > Date.now()) return false;
    if (current.blockedUntil && current.blockedUntil <= Date.now()) loginAttempts.delete(key);
    return true;
  }

  function failedLogin(key) {
    const current = loginAttempts.get(key) || { count: 0, blockedUntil: 0 };
    current.count += 1;
    if (current.count >= 6) current.blockedUntil = Date.now() + 15 * 60 * 1000;
    loginAttempts.set(key, current);
  }

  function clearLoginFailures(key) {
    loginAttempts.delete(key);
  }

  async function notifyBookingTeam(appointmentId) {
    if (env.FORJ_DISABLE_WHATSAPP === "1") return { status: "not_configured" };
    const config = {
      phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID,
      accessToken: env.WHATSAPP_ACCESS_TOKEN,
      recipient: env.WHATSAPP_NOTIFICATION_TO,
      template: env.WHATSAPP_BOOKING_TEMPLATE,
      language: env.WHATSAPP_TEMPLATE_LANGUAGE || "pt_BR",
      version: env.WHATSAPP_GRAPH_API_VERSION
    };
    if (!config.phoneNumberId || !config.accessToken || !config.template || !config.version) {
      return { status: "not_configured" };
    }
    if (!/^v\d+\.\d+$/.test(config.version) || !/^\d{10,15}$/.test(config.phoneNumberId)) {
      console.error("[Forj] Configuração do WhatsApp Cloud API inválida.");
      return { status: "failed" };
    }

    const appointment = (await db.prepare(`
      SELECT a.appointment_date, a.start_minute, a.service_name,
        c.name AS customer_name, c.phone, p.name AS professional_name, p.phone AS professional_phone
      FROM appointments a
      JOIN customers c ON c.id = a.customer_id
      JOIN professionals p ON p.id = a.professional_id
      WHERE a.id = ?
    `).get(appointmentId));
    if (!appointment) return { status: "failed" };
    config.recipient = appointment.professional_phone || config.recipient;
    if (!config.recipient) return { status: "not_configured" };
    if (!/^\d{10,15}$/.test(config.recipient)) {
      console.error("[Forj] WhatsApp do profissional inválido.");
      return { status: "failed" };
    }

    const [year, month, day] = appointment.appointment_date.split("-");
    const values = [
      appointment.customer_name, appointment.phone, appointment.service_name,
      appointment.professional_name, `${day}/${month}/${year}`, formatTime(appointment.start_minute)
    ];
    const payload = {
      messaging_product: "whatsapp",
      to: config.recipient,
      type: "template",
      template: {
        name: config.template,
        language: { code: config.language },
        components: [{
          type: "body",
          parameters: values.map((text) => ({ type: "text", text: String(text) }))
        }]
      }
    };

    try {
      const response = await fetch(`https://graph.facebook.com/${config.version}/${config.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.accessToken}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.messages?.[0]?.id) {
        console.error("[Forj] WhatsApp Cloud API recusou a notificação:", response.status, result.error?.message || "Resposta inválida");
        return { status: "failed" };
      }
      return { status: "accepted" };
    } catch (error) {
      console.error("[Forj] Falha ao enviar notificação WhatsApp:", error.message);
      return { status: "failed" };
    }
  }

  async function adminOverview() {
    const today = todayString();
    const totals = (await db.prepare(`
      SELECT
        COUNT(*) AS total,
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
        SUM(CASE WHEN status = 'confirmed' THEN 1 ELSE 0 END) AS confirmed,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
        SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
        SUM(CASE WHEN status = 'no_show' THEN 1 ELSE 0 END) AS no_show,
        SUM(CASE WHEN status = 'completed' THEN service_price_cents ELSE 0 END) AS completed_value
      FROM appointments WHERE appointment_date = ?
    `).get(today));
    const next = (await db.prepare(`
      SELECT a.id, a.appointment_date, a.start_minute, a.end_minute, a.status,
        a.service_name, a.service_price_cents, c.name AS customer_name, c.phone,
        p.name AS professional_name
      FROM appointments a
      JOIN customers c ON c.id = a.customer_id
      JOIN professionals p ON p.id = a.professional_id
      WHERE a.appointment_date >= ? AND a.status IN ('pending','confirmed')
      ORDER BY a.appointment_date, a.start_minute LIMIT 8
    `).all(today));
    const memberships = (await db.prepare("SELECT COUNT(*) AS total FROM memberships WHERE status = 'active' AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)").get(today, today));
    return {
      date: today,
      appointments: {
        total: totals.total || 0, pending: totals.pending || 0, confirmed: totals.confirmed || 0,
        completed: totals.completed || 0, cancelled: totals.cancelled || 0, noShow: totals.no_show || 0,
        completedValueCents: totals.completed_value || 0
      },
      customers: (await db.prepare("SELECT COUNT(*) AS total FROM customers").get()).total,
      professionals: (await db.prepare("SELECT COUNT(*) AS total FROM professionals WHERE active = 1").get()).total,
      memberships: memberships.total,
      upcoming: next
    };
  }

  async function adminAppointments(url) {
    const date = url.searchParams.get("date");
    const month = url.searchParams.get("month");
    const status = url.searchParams.get("status");
    const search = (url.searchParams.get("q") || "").trim().slice(0, 80);
    const params = [];
    let where = "1 = 1";
    if (date && parseDate(date)) { where += " AND a.appointment_date = ?"; params.push(date); }
    if (!date && month && /^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      const [year, monthNumber] = month.split("-").map(Number);
      const nextMonth = monthNumber === 12 ? `${year + 1}-01` : `${year}-${String(monthNumber + 1).padStart(2, "0")}`;
      where += " AND a.appointment_date >= ? AND a.appointment_date < ?";
      params.push(`${month}-01`, `${nextMonth}-01`);
    }
    if (status === "active") where += " AND a.status IN ('pending','confirmed')";
    else if (status && ["pending","confirmed","completed","cancelled","no_show"].includes(status)) { where += " AND a.status = ?"; params.push(status); }
    if (search) {
      where += " AND (c.name LIKE ? OR c.phone LIKE ? OR a.service_name LIKE ? OR p.name LIKE ?)";
      params.push(`%${search}%`, `%${search}%`, `%${search}%`, `%${search}%`);
    }
    return (await db.prepare(`
      SELECT a.*, c.name AS customer_name, c.phone, p.name AS professional_name,
        d.name AS delivered_drink
      FROM appointments a
      JOIN customers c ON c.id = a.customer_id
      JOIN professionals p ON p.id = a.professional_id
      LEFT JOIN drink_deliveries dd ON dd.appointment_id = a.id
      LEFT JOIN drinks d ON d.id = dd.drink_id
      WHERE ${where}
      ORDER BY a.appointment_date DESC, a.start_minute DESC
      LIMIT 200
    `).all(...params));
  }

  async function updateStatus(id, status, adminId) {
    const valid = ["pending","confirmed","completed","cancelled","no_show"];
    if (!valid.includes(status)) throw httpError(400, "Status inválido.");
    const current = (await db.prepare("SELECT id, status, membership_id FROM appointments WHERE id = ?").get(id));
    if (!current) throw httpError(404, "Agendamento não encontrado.");
    if (current.status === "completed" && status !== "completed") {
      throw httpError(409, "Um atendimento concluído não pode ser reaberto por esta ação.");
    }
    await (async () => {
      db.prepare("UPDATE appointments SET status = ?, updated_at = ? WHERE id = ?").run(status, nowIso(), id);
      if (current.status !== "completed" && status === "completed" && current.membership_id) {
        db.prepare("UPDATE memberships SET uses_count = uses_count + 1, updated_at = ? WHERE id = ?")
          .run(nowIso(), current.membership_id);
      }
    })();
    audit(adminId, "appointment_status_changed", "appointment", id, `${current.status} -> ${status}`);
    return { id, status };
  }

  async function routeApi(req, res, url) {
    const method = req.method || "GET";
    const path = url.pathname;
    const isWrite = ["POST","PUT","PATCH","DELETE"].includes(method);

    if (path === "/api/setup-status" && method === "GET") {
      return json(res, 200, { requiresSetupCode: cloud, needsSetup: (await db.prepare("SELECT COUNT(*) AS total FROM admins").get()).total === 0 });
    }

    if (path === "/api/register" && method === "POST") {
      assertSameOrigin(req);
      if (!(await db.prepare("SELECT id FROM admins WHERE role = 'owner' AND status = 'active'").get())) {
        throw httpError(409, "O cadastro ainda não está disponível. Aguarde a configuração do dono do painel.");
      }
      const body = await readJson(req);
      const name = requiredText(body.name, "Nome", 80);
      const username = requiredText(body.username, "Usuário", 40);
      if (!/^[a-zA-Z0-9._-]{4,40}$/.test(username)) {
        throw httpError(400, "Use de 4 a 40 caracteres no usuário: letras, números, ponto, hífen ou sublinhado.");
      }
      const password = requiredText(body.password, "Senha", 200);
      if (password.length < 12) throw httpError(400, "A senha precisa ter pelo menos 12 caracteres.");
      if ((await db.prepare("SELECT id FROM admins WHERE username = ? COLLATE NOCASE").get(username)) ||
          (await db.prepare("SELECT id FROM admin_registration_requests WHERE username = ? COLLATE NOCASE").get(username))) {
        throw httpError(409, "Este usuário já existe ou possui um cadastro aguardando aprovação.");
      }
      const { salt, hash } = hashPassword(password);
      db.prepare("INSERT INTO admin_registration_requests (name, username, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?)")
        .run(name, username, hash, salt, nowIso());
      return json(res, 202, { success: true, message: "Solicitação enviada. O dono do painel precisa aprovar seu acesso." });
    }

    if (path === "/api/public" && method === "GET") {
      const services = (await db.prepare("SELECT id, name, description, price_cents, duration_minutes FROM services WHERE active = 1 ORDER BY name").all());
      const plans = (await db.prepare("SELECT id, name, price_cents, periodicity FROM plans WHERE active = 1 ORDER BY price_cents").all());
      const professionals = (await db.prepare("SELECT id, name, specialty FROM professionals WHERE active = 1 ORDER BY name").all());
      const openDay = await db.prepare("SELECT weekday FROM opening_hours WHERE is_open = 1 LIMIT 1").get();
      return json(res, 200, { business: BUSINESS, services, plans, professionals, hasOpenDay: Boolean(openDay) });
    }

    if (path === "/api/availability/month" && method === "GET") {
      const serviceId = validId(url.searchParams.get("serviceId"), "Serviço");
      const professionalId = validId(url.searchParams.get("professionalId"), "Profissional");
      const month = requiredText(url.searchParams.get("month"), "Mês", 7);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw httpError(400, "Mês inválido.");
      const [year, monthNumber] = month.split("-").map(Number);
      const daysInMonth = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
      const service = (await db.prepare("SELECT duration_minutes FROM services WHERE id = ? AND active = 1").get(serviceId));
      if (!service?.duration_minutes) return json(res, 200, { days: [], unavailableReason: "A duração do serviço ainda não foi configurada." });
      const professional = (await db.prepare("SELECT id FROM professionals WHERE id = ? AND active = 1").get(professionalId));
      if (!professional) return json(res, 200, { days: [], unavailableReason: "Profissional indisponível." });
      const hours = await db.prepare("SELECT * FROM opening_hours").all();
      const first = month + "-01";
      const last = month + "-" + daysInMonth;
      const appointments = await db.prepare(`
        SELECT appointment_date AS date, start_minute AS startMinute, end_minute AS endMinute
        FROM appointments WHERE appointment_date BETWEEN ? AND ? AND professional_id = ? AND status IN ('pending','confirmed')
        UNION ALL
        SELECT appointment_date, start_minute, end_minute FROM booking_holds
        WHERE appointment_date BETWEEN ? AND ? AND professional_id = ? AND expires_at > ?
      `).all(first, last, professionalId, first, last, professionalId, Date.now());
      const blocks = await db.prepare(`
        SELECT block_date AS date, start_minute AS startMinute, end_minute AS endMinute
        FROM time_blocks WHERE block_date BETWEEN ? AND ? AND (professional_id IS NULL OR professional_id = ?)
      `).all(first, last, professionalId);
      const today = todayString();
      const days = [];
      for (let day = 1; day <= daysInMonth; day++) {
        const date = month + "-" + String(day).padStart(2, "0");
        const schedule = hours.find((row) => row.weekday === parseDate(date)?.getDay());
        const slotsCount = date < today || !schedule?.is_open ? 0 : buildAvailableSlots({
          openMinute: schedule.open_minute, closeMinute: schedule.close_minute, durationMinutes: service.duration_minutes,
          appointments: appointments.filter((item) => item.date === date),
          blocks: blocks.filter((item) => item.date === date),
          nowMinute: date === today ? minuteNow() : -1
        }).length;
        days.push({ date, available: slotsCount > 0, slotsCount });
      }
      return json(res, 200, { days, timeZone: BUSINESS_TIME_ZONE });
    }

    if (path === "/api/availability" && method === "GET") {
      const serviceId = validId(url.searchParams.get("serviceId"), "Serviço");
      const professionalId = validId(url.searchParams.get("professionalId"), "Profissional");
      const date = requiredText(url.searchParams.get("date"), "Data", 10);
      const service = (await db.prepare("SELECT duration_minutes FROM services WHERE id = ? AND active = 1").get(serviceId));
      if (!service || !service.duration_minutes) return json(res, 200, { slots: [], unavailableReason: "A duração do serviço ainda não foi configurada." });
      const slots = await getSlots(date, serviceId, professionalId);
      return json(res, 200, { slots, timeZone: BUSINESS_TIME_ZONE });
    }

    if (path === "/api/booking-holds" && method === "POST") {
      assertSameOrigin(req);
      const body = await readJson(req);
      return json(res, 201, await createBookingHold(body));
    }

    if (path === "/api/booking-holds/release" && method === "POST") {
      assertSameOrigin(req);
      const body = await readJson(req);
      return json(res, 200, await releaseBookingHold(body.holdToken));
    }

    if (path === "/api/bookings" && method === "POST") {
      assertSameOrigin(req);
      const bookingBody = await readJson(req);
      const created = await insertAppointment(bookingBody, "public");
      await commit();
      const notification = await notifyBookingTeam(created.id);
      return json(res, 201, { ...created, notification: notification.status,
        message: "Agendamento confirmado! O barbeiro entrará em contato pelo número de WhatsApp informado." });
    }

    if (path === "/api/bookings/manage" && method === "GET") {
      return json(res, 200, { appointment: await getManagedAppointment(url.searchParams.get("token")) });
    }

    if (path === "/api/bookings/cancel" && method === "POST") {
      assertSameOrigin(req);
      const body = await readJson(req);
      return json(res, 200, await cancelManagedAppointment(body.token));
    }

    if (path === "/api/setup" && method === "POST") {
      assertSameOrigin(req);
      const body = await readJson(req);
      if (cloud && (!env.FORJ_SETUP_CODE || typeof body.setupCode !== "string" ||
          !timingSafeEqual(Buffer.from(sha256(body.setupCode), "hex"), Buffer.from(sha256(env.FORJ_SETUP_CODE), "hex")))) {
        throw httpError(403, "Código de configuração inválido.");
      }
      const name = requiredText(body.name, "Nome", 80);
      const username = requiredText(body.username, "Usuário", 40);
      if (!/^[a-zA-Z0-9._-]{4,40}$/.test(username)) throw httpError(400, "Use de 4 a 40 caracteres no usuário: letras, números, ponto, hífen ou sublinhado.");
      const password = requiredText(body.password, "Senha", 200);
      if (password.length < 12) throw httpError(400, "A senha precisa ter pelo menos 12 caracteres.");
      const { salt, hash } = hashPassword(password);
      const result = await (async () => {
        if ((await db.prepare("SELECT COUNT(*) AS total FROM admins").get()).total) throw httpError(409, "A conta inicial já foi criada.");
        return (await db.prepare("INSERT INTO admins (name, username, password_hash, password_salt, role, status, created_at) VALUES (?, ?, ?, ?, 'owner', 'active', ?)")
          .insert(name, username, hash, salt, nowIso()));
      })();
      makeSession(Number(result.lastInsertRowid), req, res);
      audit(Number(result.lastInsertRowid), "initial_admin_created", "admin", Number(result.lastInsertRowid));
      return json(res, 201, { success: true });
    }

    if (path === "/api/login" && method === "POST") {
      assertSameOrigin(req);
      const body = await readJson(req);
      const username = requiredText(body.username, "Usuário", 40);
      const password = requiredText(body.password, "Senha", 200);
      const key = rateLimitKey(req, username);
      if (env.LOGIN_LIMITER && !(await env.LOGIN_LIMITER.limit({ key })).success) throw httpError(429, "Muitas tentativas. Tente novamente em um minuto.");
      if (!cloud && !allowLogin(key)) throw httpError(429, "Muitas tentativas. Aguarde 15 minutos para tentar novamente.");
      const admin = (await db.prepare("SELECT * FROM admins WHERE username = ? COLLATE NOCASE AND status = 'active'").get(username));
      if (!admin || !checkPassword(password, admin.password_salt, admin.password_hash)) {
        if (!cloud) failedLogin(key);
        throw httpError(401, "Usuário ou senha incorretos.");
      }
      if (!cloud) clearLoginFailures(key);
      db.prepare("UPDATE admins SET last_login_at = ? WHERE id = ?").run(nowIso(), admin.id);
      makeSession(admin.id, req, res);
      audit(admin.id, "login", "admin", admin.id);
      return json(res, 200, { success: true, admin: { id: admin.id, name: admin.name, username: admin.username, role: admin.role } });
    }

    if (path === "/api/logout" && method === "POST") {
      assertSameOrigin(req);
      const admin = await getAdmin(req);
      if (admin) {
        const token = readCookies(req).forj_session;
        db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha256(token));
        audit(admin.id, "logout", "admin", admin.id);
      }
      clearSessionCookie(res, req);
      return json(res, 200, { success: true });
    }

    if (!path.startsWith("/api/admin/")) throw httpError(404, "Rota não encontrada.");
    const admin = await getAdmin(req);
    if (!admin) throw httpError(401, "Sua sessão expirou. Entre novamente.");
    if (isWrite) assertSameOrigin(req);
    const body = isWrite ? await readJson(req) : {};

    if (path === "/api/admin/me" && method === "GET") {
      return json(res, 200, { admin, business: BUSINESS });
    }

    if (path === "/api/admin/accounts" && method === "GET") {
      if (admin.role !== "owner") throw httpError(403, "Somente o dono pode gerenciar contas.");
      const accounts = (await db.prepare("SELECT id, name, username, role, created_at, last_login_at FROM admins WHERE status = 'active' ORDER BY role DESC, name").all());
      const requests = (await db.prepare("SELECT id, name, username, created_at FROM admin_registration_requests ORDER BY id ASC").all());
      return json(res, 200, { accounts, requests });
    }

    if (path === "/api/admin/registrations" && method === "POST") {
      if (admin.role !== "owner") throw httpError(403, "Somente o dono pode aprovar cadastros.");
      const requestId = validId(body.requestId, "Cadastro");
      const created = await (async () => {
        const request = (await db.prepare("SELECT * FROM admin_registration_requests WHERE id = ?").get(requestId));
        if (!request) throw httpError(404, "Solicitação não encontrada.");
        if ((await db.prepare("SELECT id FROM admins WHERE username = ? COLLATE NOCASE").get(request.username))) {
          throw httpError(409, "Este nome de usuário já está em uso.");
        }
        const result = (await db.prepare("INSERT INTO admins (name, username, password_hash, password_salt, role, status, created_at) VALUES (?, ?, ?, ?, 'barber', 'active', ?)")
          .insert(request.name, request.username, request.password_hash, request.password_salt, nowIso()));
        db.prepare("DELETE FROM admin_registration_requests WHERE id = ?").run(requestId);
        audit(admin.id, "barber_account_approved", "admin", Number(result.lastInsertRowid), request.username);
        return Number(result.lastInsertRowid);
      })();
      return json(res, 201, { id: created, role: "barber" });
    }

    if (path.startsWith("/api/admin/registrations/") && method === "DELETE") {
      if (admin.role !== "owner") throw httpError(403, "Somente o dono pode rejeitar cadastros.");
      const requestId = validId(path.split("/").at(-1), "Cadastro");
      const request = (await db.prepare("SELECT id, username FROM admin_registration_requests WHERE id = ?").get(requestId));
      if (!request) throw httpError(404, "Solicitação não encontrada.");
      db.prepare("DELETE FROM admin_registration_requests WHERE id = ?").run(requestId);
      audit(admin.id, "barber_registration_rejected", "registration", requestId, request.username);
      return json(res, 200, { deleted: true });
    }

    if (path === "/api/admin/ownership-transfer" && method === "POST") {
      if (admin.role !== "owner") throw httpError(403, "Somente o dono atual pode transferir a posse.");
      const targetId = validId(body.targetAdminId, "Novo dono");
      const currentPassword = requiredText(body.currentPassword, "Senha atual", 200);
      const current = (await db.prepare("SELECT password_hash, password_salt FROM admins WHERE id = ? AND role = 'owner' AND status = 'active'").get(admin.id));
      if (!current || !checkPassword(currentPassword, current.password_salt, current.password_hash)) {
        throw httpError(401, "A senha atual está incorreta.");
      }
      if (targetId === admin.id) throw httpError(400, "Escolha outra conta para receber a posse.");
      await (async () => {
        const target = (await db.prepare("SELECT id, username FROM admins WHERE id = ? AND role = 'barber' AND status = 'active'").get(targetId));
        if (!target) throw httpError(404, "A conta escolhida não está ativa ou não é barbeiro.");
        const deletedUsername = `deleted-${admin.id}-${randomBytes(6).toString("hex")}`;
        db.prepare("UPDATE admins SET status = 'deleted', username = ?, password_hash = ?, password_salt = ? WHERE id = ?")
          .run(deletedUsername, randomBytes(64).toString("hex"), randomBytes(32).toString("hex"), admin.id);
        db.prepare("UPDATE admins SET role = 'owner' WHERE id = ?").run(targetId);
        db.prepare("INSERT INTO admin_activity_logs (admin_id, action, entity_type, entity_id, details, created_at) VALUES (?, 'ownership_received', 'admin', ?, ?, ?)")
          .run(targetId, targetId, `Posse transferida por ${admin.username}; conta anterior removida`, nowIso());
        db.prepare("DELETE FROM sessions WHERE admin_id = ?").run(admin.id);
      })();
      clearSessionCookie(res, req);
      return json(res, 200, { transferred: true, signedOut: true });
    }

    if (path.startsWith("/api/admin/accounts/") && method === "DELETE") {
      const accountIdText = path.split("/").at(-1);
      if (accountIdText === "me") {
        if (admin.role === "owner") throw httpError(409, "O dono só pode sair da conta transferindo a posse para um barbeiro.");
        const password = requiredText(body.password, "Senha atual", 200);
        const current = (await db.prepare("SELECT password_hash, password_salt FROM admins WHERE id = ? AND status = 'active'").get(admin.id));
        if (!current || !checkPassword(password, current.password_salt, current.password_hash)) throw httpError(401, "A senha atual está incorreta.");
        await (async () => {
          audit(admin.id, "barber_account_deleted", "admin", admin.id);
          db.prepare("UPDATE admins SET status = 'deleted', username = ?, password_hash = ?, password_salt = ? WHERE id = ?")
            .run(`deleted-${admin.id}-${randomBytes(6).toString("hex")}`, randomBytes(64).toString("hex"), randomBytes(32).toString("hex"), admin.id);
          db.prepare("DELETE FROM sessions WHERE admin_id = ?").run(admin.id);
        })();
        clearSessionCookie(res, req);
        return json(res, 200, { deleted: true, signedOut: true });
      }
      if (admin.role !== "owner") throw httpError(403, "Somente o dono pode excluir contas de outros usuários.");
      const accountId = validId(accountIdText, "Conta");
      if (accountId === admin.id) throw httpError(409, "A conta do dono só pode ser removida junto com a transferência da posse.");
      const target = (await db.prepare("SELECT id, username, role FROM admins WHERE id = ? AND status = 'active'").get(accountId));
      if (!target || target.role !== "barber") throw httpError(404, "Conta de barbeiro não encontrada.");
      await (async () => {
        audit(admin.id, "barber_account_deleted", "admin", accountId, target.username);
        db.prepare("UPDATE admins SET status = 'deleted', username = ?, password_hash = ?, password_salt = ? WHERE id = ?")
          .run(`deleted-${accountId}-${randomBytes(6).toString("hex")}`, randomBytes(64).toString("hex"), randomBytes(32).toString("hex"), accountId);
        db.prepare("DELETE FROM sessions WHERE admin_id = ?").run(accountId);
      })();
      return json(res, 200, { deleted: true });
    }

    if (path === "/api/admin/overview" && method === "GET") {
      return json(res, 200, await adminOverview());
    }

    if (path === "/api/admin/appointments" && method === "GET") {
      return json(res, 200, { appointments: await adminAppointments(url) });
    }

    if (path === "/api/admin/appointments" && method === "POST") {
      const created = await insertAppointment(body, "admin", admin.id);
      return json(res, 201, created);
    }

    const statusMatch = path.match(/^\/api\/admin\/appointments\/(\d+)\/status$/);
    if (statusMatch && method === "PATCH") {
      return json(res, 200, await updateStatus(validId(statusMatch[1]), body.status, admin.id));
    }

    const appointmentMatch = path.match(/^\/api\/admin\/appointments\/(\d+)$/);
    if (appointmentMatch && method === "PUT") {
      const id = validId(appointmentMatch[1]);
      const existing = (await db.prepare("SELECT * FROM appointments WHERE id = ?").get(id));
      if (!existing) throw httpError(404, "Agendamento não encontrado.");
      if (["completed","cancelled","no_show"].includes(existing.status)) throw httpError(409, "Não é possível alterar horário de um atendimento encerrado.");
      const appointment = await (async () => {
        const data = { ...body, name: body.name ?? (await db.prepare("SELECT name FROM customers WHERE id = ?").get(existing.customer_id)).name,
          phone: body.phone ?? (await db.prepare("SELECT phone FROM customers WHERE id = ?").get(existing.customer_id)).phone };
        const slots = await getSlots(data.date, validId(data.serviceId), validId(data.professionalId), id);
        const startMinute = parseTime(data.time);
        if (startMinute == null || !slots.some((slot) => slot.startMinute === startMinute)) throw httpError(409, "Esse horário não está mais disponível.");
        const service = (await db.prepare("SELECT * FROM services WHERE id = ? AND active = 1").get(Number(data.serviceId)));
        if (!service || !service.duration_minutes) throw httpError(409, "Serviço sem duração configurada.");
        const professional = (await db.prepare("SELECT id FROM professionals WHERE id = ? AND active = 1").get(Number(data.professionalId)));
        if (!professional) throw httpError(409, "Profissional indisponível.");
        const customerId = await createCustomer(requiredText(data.name, "Nome", 100), validPhone(data.phone));
        const updatedAt = nowIso();
        db.prepare(`
          UPDATE appointments SET customer_id = ?, service_id = ?, professional_id = ?, appointment_date = ?,
            start_minute = ?, end_minute = ?, service_name = ?, service_price_cents = ?, service_duration_minutes = ?,
            notes = ?, updated_at = ? WHERE id = ?
        `).run(customerId, service.id, professional.id, data.date, startMinute, startMinute + service.duration_minutes,
          service.name, service.price_cents, service.duration_minutes, optionalText(body.notes, 500), updatedAt, id);
        db.prepare("UPDATE appointment_manage_tokens SET expires_at = ? WHERE appointment_id = ?")
          .run(localTimestamp(data.date, startMinute), id);
        audit(admin.id, "appointment_updated", "appointment", id);
        return { id, updated: true };
      })();
      return json(res, 200, appointment);
    }

    if (path === "/api/admin/customers" && method === "GET") {
      const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
      const rows = (await db.prepare(`
        SELECT c.*, COUNT(a.id) AS appointment_count,
          MAX(a.appointment_date) AS last_appointment
        FROM customers c LEFT JOIN appointments a ON a.customer_id = c.id
        WHERE (? = '' OR c.name LIKE ? OR c.phone LIKE ?)
        GROUP BY c.id ORDER BY c.name LIMIT 300
      `).all(q, `%${q}%`, `%${q}%`));
      return json(res, 200, { customers: rows });
    }

    const customerMatch = path.match(/^\/api\/admin\/customers\/(\d+)$/);
    if (customerMatch && method === "PATCH") {
      const id = validId(customerMatch[1]);
      const name = requiredText(body.name, "Nome", 100);
      const phone = validPhone(body.phone);
      db.prepare("UPDATE customers SET name = ?, phone = ?, notes = ?, updated_at = ? WHERE id = ?")
        .run(name, phone, optionalText(body.notes, 500), nowIso(), id);
      audit(admin.id, "customer_updated", "customer", id);
      return json(res, 200, { id, updated: true });
    }

    if (path === "/api/admin/services" && method === "GET") {
      return json(res, 200, { services: (await db.prepare("SELECT * FROM services ORDER BY active DESC, name").all()) });
    }

    if (path === "/api/admin/services" && method === "POST") {
      const name = requiredText(body.name, "Nome do serviço", 100);
      const description = optionalText(body.description, 300);
      const price = moneyToCents(body.price);
      if (price == null) throw httpError(400, "Preço inválido.");
      const duration = body.durationMinutes === "" || body.durationMinutes == null ? null : Number(body.durationMinutes);
      if (duration != null && (!Number.isInteger(duration) || duration < 5 || duration > 480)) throw httpError(400, "Duração deve estar entre 5 e 480 minutos.");
      const result = (await db.prepare("INSERT INTO services (name, description, price_cents, duration_minutes, active, created_at, updated_at) VALUES (?, ?, ?, ?, 1, ?, ?)")
        .insert(name, description, price, duration, nowIso(), nowIso()));
      audit(admin.id, "service_created", "service", Number(result.lastInsertRowid));
      return json(res, 201, { id: Number(result.lastInsertRowid) });
    }

    const serviceMatch = path.match(/^\/api\/admin\/services\/(\d+)$/);
    if (serviceMatch && ["PUT","DELETE"].includes(method)) {
      const id = validId(serviceMatch[1]);
      if (method === "DELETE") {
        db.prepare("UPDATE services SET active = 0, updated_at = ? WHERE id = ?").run(nowIso(), id);
        audit(admin.id, "service_deactivated", "service", id);
        return json(res, 200, { id, active: false });
      }
      const name = requiredText(body.name, "Nome do serviço", 100);
      const price = moneyToCents(body.price);
      if (price == null) throw httpError(400, "Preço inválido.");
      const duration = body.durationMinutes === "" || body.durationMinutes == null ? null : Number(body.durationMinutes);
      if (duration != null && (!Number.isInteger(duration) || duration < 5 || duration > 480)) throw httpError(400, "Duração inválida.");
      db.prepare("UPDATE services SET name = ?, description = ?, price_cents = ?, duration_minutes = ?, active = ?, updated_at = ? WHERE id = ?")
        .run(name, optionalText(body.description, 300), price, duration, body.active === false ? 0 : 1, nowIso(), id);
      audit(admin.id, "service_updated", "service", id);
      return json(res, 200, { id, updated: true });
    }

    if (path === "/api/admin/professionals" && method === "GET") {
      return json(res, 200, { professionals: (await db.prepare("SELECT * FROM professionals ORDER BY active DESC, name").all()) });
    }

    if (path === "/api/admin/professionals" && method === "POST") {
      const name = requiredText(body.name, "Nome do profissional", 100);
      const phone = body.phone ? validPhone(body.phone) : "";
      const result = (await db.prepare("INSERT INTO professionals (name, phone, specialty, active, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)")
        .insert(name, phone, optionalText(body.specialty, 120), nowIso(), nowIso()));
      audit(admin.id, "professional_created", "professional", Number(result.lastInsertRowid));
      return json(res, 201, { id: Number(result.lastInsertRowid) });
    }

    const professionalMatch = path.match(/^\/api\/admin\/professionals\/(\d+)$/);
    if (professionalMatch && ["PUT","DELETE"].includes(method)) {
      const id = validId(professionalMatch[1]);
      if (method === "DELETE") {
        db.prepare("UPDATE professionals SET active = 0, updated_at = ? WHERE id = ?").run(nowIso(), id);
        audit(admin.id, "professional_deactivated", "professional", id);
        return json(res, 200, { id, active: false });
      }
      const phone = body.phone ? validPhone(body.phone) : "";
      db.prepare("UPDATE professionals SET name = ?, phone = ?, specialty = ?, active = ?, updated_at = ? WHERE id = ?")
        .run(requiredText(body.name, "Nome", 100), phone, optionalText(body.specialty, 120), body.active === false ? 0 : 1, nowIso(), id);
      audit(admin.id, "professional_updated", "professional", id);
      return json(res, 200, { id, updated: true });
    }

    if (path === "/api/admin/hours" && method === "GET") {
      return json(res, 200, { hours: (await db.prepare("SELECT * FROM opening_hours ORDER BY weekday").all()) });
    }

    if (path === "/api/admin/hours" && method === "PUT") {
      if (!Array.isArray(body.hours) || body.hours.length !== 7) throw httpError(400, "Informe os sete dias da semana.");
      await (async () => {
        const update = db.prepare("UPDATE opening_hours SET is_open = ?, open_minute = ?, close_minute = ? WHERE weekday = ?");
        for (const [index, row] of body.hours.entries()) {
          const open = parseTime(row.open);
          const close = parseTime(row.close);
          if (row.isOpen && (open == null || close == null || close <= open)) throw httpError(400, "Horário de expediente inválido.");
          update.run(row.isOpen ? 1 : 0, open ?? 540, close ?? 1200, index);
        }
      })();
      audit(admin.id, "opening_hours_updated", "settings");
      return json(res, 200, { updated: true });
    }

    if (path === "/api/admin/blocks" && method === "GET") {
      return json(res, 200, { blocks: (await db.prepare(`
        SELECT b.*, p.name AS professional_name FROM time_blocks b
        LEFT JOIN professionals p ON p.id = b.professional_id
        WHERE b.block_date >= ? ORDER BY b.block_date, b.start_minute LIMIT 200
      `).all(todayString())) });
    }

    if (path === "/api/admin/blocks" && method === "POST") {
      const date = requiredText(body.date, "Data", 10);
      if (!parseDate(date) || date < todayString()) throw httpError(400, "Escolha uma data válida a partir de hoje.");
      const start = parseTime(body.start);
      const end = parseTime(body.end);
      if (start == null || end == null || end <= start) throw httpError(400, "Intervalo de bloqueio inválido.");
      const professionalId = body.professionalId ? validId(body.professionalId) : null;
      const reason = optionalText(body.reason, 120);
      const params = [date, start, end];
      let filter = "";
      if (professionalId) { filter = " AND professional_id = ?"; params.push(professionalId); }
      const conflict = (await db.prepare(`
        SELECT id FROM appointments WHERE appointment_date = ?
          AND status IN ('pending','confirmed') AND start_minute < ? AND end_minute > ?
          ${filter} LIMIT 1
      `).get(date, end, start, ...(professionalId ? [professionalId] : [])));
      if (conflict) throw httpError(409, "Já existe agendamento neste intervalo. Ajuste ou cancele o atendimento antes de bloquear.");
      const result = (await db.prepare("INSERT INTO time_blocks (professional_id, block_date, start_minute, end_minute, reason, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .insert(professionalId, date, start, end, reason, admin.id, nowIso()));
      audit(admin.id, "time_block_created", "time_block", Number(result.lastInsertRowid));
      return json(res, 201, { id: Number(result.lastInsertRowid) });
    }

    const blockMatch = path.match(/^\/api\/admin\/blocks\/(\d+)$/);
    if (blockMatch && method === "DELETE") {
      const id = validId(blockMatch[1]);
      db.prepare("DELETE FROM time_blocks WHERE id = ?").run(id);
      audit(admin.id, "time_block_deleted", "time_block", id);
      return json(res, 200, { id, deleted: true });
    }

    if (path === "/api/admin/plans" && method === "GET") {
      return json(res, 200, { plans: (await db.prepare("SELECT * FROM plans ORDER BY active DESC, name").all()).map((plan) => ({ ...plan, included_service_ids: JSON.parse(plan.included_service_ids || "[]") })) });
    }

    if (path === "/api/admin/plans" && ["POST","PUT"].includes(method)) {
      const id = method === "PUT" ? validId(body.id) : null;
      const name = requiredText(body.name, "Nome do plano", 100);
      const price = moneyToCents(body.price);
      if (price == null) throw httpError(400, "Preço inválido.");
      const services = Array.isArray(body.includedServiceIds) ? body.includedServiceIds.map((value) => validId(value, "Serviço")) : [];
      const usageLimit = body.usageLimit === "" || body.usageLimit == null ? null : Number(body.usageLimit);
      if (usageLimit != null && (!Number.isInteger(usageLimit) || usageLimit < 1)) throw httpError(400, "Limite de utilizações inválido.");
      const periodicity = body.periodicity === "monthly" ? "monthly" : requiredText(body.periodicity, "Periodicidade", 30);
      if (periodicity !== "monthly" && periodicity !== "weekly" && periodicity !== "yearly") throw httpError(400, "Periodicidade inválida.");
      if (id) {
        db.prepare("UPDATE plans SET name = ?, price_cents = ?, periodicity = ?, benefits = ?, included_service_ids = ?, usage_limit = ?, active = ?, updated_at = ? WHERE id = ?")
          .run(name, price, periodicity, optionalText(body.benefits, 1000), JSON.stringify(services), usageLimit, body.active === false ? 0 : 1, nowIso(), id);
        audit(admin.id, "plan_updated", "plan", id);
        return json(res, 200, { id, updated: true });
      }
      const result = (await db.prepare("INSERT INTO plans (name, price_cents, periodicity, benefits, included_service_ids, usage_limit, active, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)")
        .insert(name, price, periodicity, optionalText(body.benefits, 1000), JSON.stringify(services), usageLimit, nowIso(), nowIso()));
      audit(admin.id, "plan_created", "plan", Number(result.lastInsertRowid));
      return json(res, 201, { id: Number(result.lastInsertRowid) });
    }

    if (path === "/api/admin/memberships" && method === "GET") {
      const memberships = (await db.prepare(`
        SELECT m.*, c.name AS customer_name, c.phone, p.name AS plan_name, p.price_cents
        FROM memberships m JOIN customers c ON c.id = m.customer_id JOIN plans p ON p.id = m.plan_id
        ORDER BY m.created_at DESC LIMIT 300
      `).all());
      return json(res, 200, { memberships });
    }

    if (path === "/api/admin/memberships" && method === "POST") {
      const customerId = validId(body.customerId, "Cliente");
      const planId = validId(body.planId, "Plano");
      const startDate = requiredText(body.startDate, "Data inicial", 10);
      const endDate = body.endDate ? requiredText(body.endDate, "Data final", 10) : null;
      if (!parseDate(startDate) || (endDate && (!parseDate(endDate) || endDate < startDate))) throw httpError(400, "Período da mensalidade inválido.");
      if (!(await db.prepare("SELECT id FROM customers WHERE id = ?").get(customerId))) throw httpError(404, "Cliente não encontrado.");
      if (!(await db.prepare("SELECT id FROM plans WHERE id = ? AND active = 1").get(planId))) throw httpError(404, "Plano não encontrado ou inativo.");
      const status = ["active","pending","paused","expired","cancelled"].includes(body.status) ? body.status : "pending";
      const result = (await db.prepare("INSERT INTO memberships (customer_id, plan_id, start_date, end_date, status, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .insert(customerId, planId, startDate, endDate, status, optionalText(body.notes, 500), nowIso(), nowIso()));
      audit(admin.id, "membership_created", "membership", Number(result.lastInsertRowid));
      return json(res, 201, { id: Number(result.lastInsertRowid) });
    }

    const membershipMatch = path.match(/^\/api\/admin\/memberships\/(\d+)$/);
    if (membershipMatch && method === "PATCH") {
      const id = validId(membershipMatch[1]);
      const status = body.status;
      if (!["active","pending","paused","expired","cancelled"].includes(status)) throw httpError(400, "Status de mensalidade inválido.");
      db.prepare("UPDATE memberships SET status = ?, updated_at = ? WHERE id = ?").run(status, nowIso(), id);
      audit(admin.id, "membership_status_changed", "membership", id, status);
      return json(res, 200, { id, status });
    }

    if (path === "/api/admin/payments" && method === "GET") {
      const membershipId = url.searchParams.get("membershipId");
      const payments = membershipId
        ? (await db.prepare("SELECT * FROM membership_payments WHERE membership_id = ? ORDER BY paid_on DESC").all(validId(membershipId)))
        : (await db.prepare("SELECT * FROM membership_payments ORDER BY paid_on DESC LIMIT 200").all());
      return json(res, 200, { payments });
    }

    if (path === "/api/admin/payments" && method === "POST") {
      const membershipId = validId(body.membershipId, "Mensalidade");
      const amount = moneyToCents(body.amount);
      const paidOn = requiredText(body.paidOn, "Data do pagamento", 10);
      if (amount == null || !parseDate(paidOn)) throw httpError(400, "Valor ou data de pagamento inválidos.");
      const membership = (await db.prepare("SELECT id FROM memberships WHERE id = ?").get(membershipId));
      if (!membership) throw httpError(404, "Mensalidade não encontrada.");
      const result = (await db.prepare("INSERT INTO membership_payments (membership_id, amount_cents, paid_on, method, notes, recorded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .insert(membershipId, amount, paidOn, optionalText(body.method, 40) || "manual", optionalText(body.notes, 300), admin.id, nowIso()));
      audit(admin.id, "membership_payment_recorded", "payment", Number(result.lastInsertRowid));
      return json(res, 201, { id: Number(result.lastInsertRowid) });
    }

    if (path === "/api/admin/drinks" && method === "GET") {
      return json(res, 200, { drinks: (await db.prepare("SELECT * FROM drinks ORDER BY active DESC, name").all()), rules: await getDrinkRules() });
    }

    if (path === "/api/admin/drinks" && method === "POST") {
      const name = requiredText(body.name, "Nome da bebida", 80);
      const result = (await db.prepare("INSERT INTO drinks (name, active, created_at, updated_at) VALUES (?, 1, ?, ?)")
        .insert(name, nowIso(), nowIso()));
      audit(admin.id, "drink_created", "drink", Number(result.lastInsertRowid));
      return json(res, 201, { id: Number(result.lastInsertRowid) });
    }

    if (path === "/api/admin/drink-rules" && method === "PUT") {
      const eligible = Array.isArray(body.eligibleServiceIds) ? body.eligibleServiceIds.map((id) => validId(id)) : [];
      const scope = body.scope;
      if (!eligible.length) throw httpError(400, "Selecione ao menos um serviço elegível.");
      if (!["per_appointment","per_customer_day"].includes(scope)) throw httpError(400, "Escolha como o limite da cortesia será aplicado.");
      const max = scope === "per_customer_day" ? Number(body.maxPerCustomer) : null;
      if (scope === "per_customer_day" && (!Number.isInteger(max) || max < 1 || max > 10)) throw httpError(400, "Informe um limite diário de 1 a 10 por cliente.");
      const rules = { configured: true, eligibleServiceIds: eligible, scope, maxPerCustomer: max, notes: optionalText(body.notes, 300) };
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('drink_rules', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
        .run(JSON.stringify(rules), nowIso());
      audit(admin.id, "drink_rules_updated", "settings");
      return json(res, 200, rules);
    }

    const drinkMatch = path.match(/^\/api\/admin\/drinks\/(\d+)$/);
    if (drinkMatch && method === "PATCH") {
      const id = validId(drinkMatch[1]);
      db.prepare("UPDATE drinks SET active = ?, updated_at = ? WHERE id = ?").run(body.active === false ? 0 : 1, nowIso(), id);
      audit(admin.id, "drink_updated", "drink", id);
      return json(res, 200, { id, updated: true });
    }

    if (path === "/api/admin/drink-deliveries" && method === "GET") {
      const rows = (await db.prepare(`
        SELECT dd.*, d.name AS drink_name, c.name AS customer_name, a.appointment_date,
          a.start_minute, a.service_name, u.name AS admin_name
        FROM drink_deliveries dd
        JOIN drinks d ON d.id = dd.drink_id
        JOIN customers c ON c.id = dd.customer_id
        JOIN appointments a ON a.id = dd.appointment_id
        JOIN admins u ON u.id = dd.delivered_by
        ORDER BY dd.delivered_at DESC LIMIT 100
      `).all());
      return json(res, 200, { deliveries: rows });
    }

    if (path === "/api/admin/drink-deliveries" && method === "POST") {
      const appointmentId = validId(body.appointmentId, "Agendamento");
      const drinkId = validId(body.drinkId, "Bebida");
      const appointment = (await db.prepare("SELECT * FROM appointments WHERE id = ?").get(appointmentId));
      if (!appointment || appointment.status !== "completed") throw httpError(409, "A cortesia só pode ser registrada após a conclusão do atendimento.");
      const rules = await getDrinkRules();
      if (!rules.configured || !rules.eligibleServiceIds.includes(appointment.service_id)) throw httpError(409, "A regra de elegibilidade não inclui este serviço.");
      if (!(await db.prepare("SELECT id FROM drinks WHERE id = ? AND active = 1").get(drinkId))) throw httpError(404, "Bebida indisponível.");
      if (rules.scope === "per_customer_day") {
        const count = (await db.prepare(`
          SELECT COUNT(*) AS total FROM drink_deliveries dd
          JOIN appointments a ON a.id = dd.appointment_id
          WHERE dd.customer_id = ? AND a.appointment_date = ?
        `).get(appointment.customer_id, appointment.appointment_date)).total;
        if (count >= rules.maxPerCustomer) throw httpError(409, "O limite de cortesia configurado para este cliente nesta data já foi atingido.");
      }
      const result = (await db.prepare("INSERT INTO drink_deliveries (appointment_id, customer_id, drink_id, delivered_by, notes, delivered_at) VALUES (?, ?, ?, ?, ?, ?)")
        .insert(appointment.id, appointment.customer_id, drinkId, admin.id, optionalText(body.notes, 300), nowIso()));
      audit(admin.id, "drink_delivered", "drink_delivery", Number(result.lastInsertRowid));
      return json(res, 201, { id: Number(result.lastInsertRowid) });
    }

    if (path === "/api/admin/settings" && method === "GET") {
      return json(res, 200, { business: BUSINESS, admin, rules: await getDrinkRules() });
    }

    if (path === "/api/admin/settings" && method === "PATCH") {
      const name = requiredText(body.name, "Nome", 80);
      if (body.newPassword) {
        if (typeof body.currentPassword !== "string" || !body.currentPassword) throw httpError(400, "Informe a senha atual.");
        const current = (await db.prepare("SELECT password_salt, password_hash FROM admins WHERE id = ?").get(admin.id));
        if (!checkPassword(body.currentPassword, current.password_salt, current.password_hash)) throw httpError(401, "A senha atual está incorreta.");
        if (body.newPassword.length < 12 || body.newPassword.length > 200) throw httpError(400, "A nova senha precisa ter pelo menos 12 caracteres.");
        const updated = hashPassword(body.newPassword);
        db.prepare("UPDATE admins SET name = ?, password_salt = ?, password_hash = ? WHERE id = ?").run(name, updated.salt, updated.hash, admin.id);
        db.prepare("DELETE FROM sessions WHERE admin_id = ?").run(admin.id);
        audit(admin.id, "admin_password_changed", "admin", admin.id);
        clearSessionCookie(res, req);
        return json(res, 200, { updated: true, signedOut: true });
      }
      db.prepare("UPDATE admins SET name = ? WHERE id = ?").run(name, admin.id);
      audit(admin.id, "admin_profile_updated", "admin", admin.id);
      return json(res, 200, { updated: true });
    }

    if (path === "/api/admin/activity" && method === "GET") {
      const rows = (await db.prepare(`
        SELECT l.*, a.name AS admin_name FROM admin_activity_logs l
        LEFT JOIN admins a ON a.id = l.admin_id
        ORDER BY l.id DESC LIMIT 100
      `).all());
      return json(res, 200, { activity: rows });
    }

    throw httpError(404, "Rota administrativa não encontrada.");
  }
  return routeApi;
}
