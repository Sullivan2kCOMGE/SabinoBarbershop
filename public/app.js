import { BUSINESS } from "./business-config.js";

const $ = (selector) => document.querySelector(selector);
const BUSINESS_TIME_ZONE = BUSINESS.timezone;
const whatsapp = "https://wa.me/" + BUSINESS.phone;
const state = {
  hasOpenDay: false, services: [], professionals: [], plans: [], calendarMonth: "", calendarDays: [],
  selectedDate: "", selectedTime: null, slots: [], holdToken: null, holdExpiresAt: 0,
  holdTimer: null, monthRequest: 0, slotRequest: 0, holdRequest: 0, holdBusy: false
};

function money(cents) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}
function dateParts(date = new Date()) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: BUSINESS_TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(date).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
}
function localDateValue(date = new Date()) {
  const p = dateParts(date);
  return p.year + "-" + p.month + "-" + p.day;
}
function monthValue(date = new Date()) { return localDateValue(date).slice(0, 7); }
function parseMonth(value, offset = 0) {
  const [year, month] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1 + offset, 1));
  return date.getUTCFullYear() + "-" + String(date.getUTCMonth() + 1).padStart(2, "0");
}
function formatLongDate(dateValue, time) {
  const [year, month, day] = dateValue.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day, 16));
  let label = new Intl.DateTimeFormat("pt-BR", {
    timeZone: BUSINESS_TIME_ZONE, weekday: "long", day: "numeric", month: "long"
  }).format(date).replace("-feira", "");
  label = label.charAt(0).toUpperCase() + label.slice(1);
  return label + ", às " + time;
}
function formatMonth(value) {
  const [year, month] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, 15, 16));
  const label = new Intl.DateTimeFormat("pt-BR", { timeZone: BUSINESS_TIME_ZONE, month: "long", year: "numeric" }).format(date);
  return label.charAt(0).toUpperCase() + label.slice(1);
}
async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin", ...options,
    headers: { ...(options.body ? { "Content-Type": "application/json", "X-Forj-Request": "1" } : {}), ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Não foi possível concluir a solicitação.");
  return data;
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}
function renderServices() {
  const container = $("#service-list");
  const select = $("#booking-service");
  if (!state.services.length) {
    container.innerHTML = '<p class="empty-state">Nenhum serviço está disponível no momento. Fale com a equipe pelo WhatsApp.</p>';
    select.innerHTML = '<option value="">Nenhum serviço disponível</option>';
    return;
  }
  container.innerHTML = state.services.map((service) => {
    const canBook = Boolean(service.duration_minutes && state.professionals.length && state.hasOpenDay);
    return '<article class="service-card"><div class="service-card-top"><div><h3>' + escapeHtml(service.name) +
      '</h3></div><span class="service-price">' + money(service.price_cents) + '</span></div>' +
      (service.description ? '<p>' + escapeHtml(service.description) + '</p>' : '') +
      (service.duration_minutes ? '<span class="meta-chip">' + service.duration_minutes + ' min</span>' : '') +
      (canBook ? '<a class="text-link" href="#agendar" data-book-service="' + service.id + '">Escolher horário ↗</a>'
        : '<a class="text-link" href="' + whatsapp + '?text=' + encodeURIComponent('Olá! Gostaria de agendar ' + service.name + '.') + '" target="_blank" rel="noopener noreferrer">Agendar pelo WhatsApp →</a>') + '</article>';
  }).join("");
  select.innerHTML = '<option value="">Selecione um serviço</option>' + state.services.map((service) => {
    const disabled = !service.duration_minutes;
    return '<option value="' + service.id + '" ' + (disabled ? "disabled" : "") + '>' +
      escapeHtml(service.name) + " · " + money(service.price_cents) +
      (disabled ? " · indisponível para agendamento online" : "") + "</option>";
  }).join("");
}
function renderPlans() {
  const container = $("#plan-list");
  if (!state.plans.length) {
    container.innerHTML = '<p class="empty-state">Os planos estão sendo atualizados. Consulte a equipe.</p>';
    return;
  }
  container.innerHTML = state.plans.map((plan, index) => {
    const text = encodeURIComponent("Olá! Gostaria de conhecer as condições do plano " + plan.name +
      " da " + BUSINESS.name + " (" + money(plan.price_cents) + "/mês).");
    return '<article class="plan-card ' + (index === state.plans.length - 1 ? "featured" : "") +
      '"><span class="plan-label">Plano mensal</span><h3>' + escapeHtml(plan.name) +
      '</h3><div class="plan-price">' + money(plan.price_cents) + ' <small>/ mês</small></div>' +
      '<p>Consulte a equipe para conhecer os serviços incluídos, condições e limites deste plano.</p>' +
      '<a class="btn ' + (index === state.plans.length - 1 ? "" : "btn-outline") +
      '" href="' + (BUSINESS.phone ? "https://wa.me/" + BUSINESS.phone : "#") + '?text=' + text +
      '" target="_blank" rel="noopener noreferrer">Consultar condições ↗</a></article>';
  }).join("");
}
function renderProfessionals() {
  const select = $("#booking-professional");
  if (!state.professionals.length) {
    select.innerHTML = '<option value="">Equipe ainda não cadastrada</option>';
    return;
  }
  select.innerHTML = '<option value="">Selecione um profissional</option>' + state.professionals.map((person) =>
    '<option value="' + person.id + '">' + escapeHtml(person.name) +
    (person.specialty ? " · " + escapeHtml(person.specialty) : "") + "</option>"
  ).join("");
}
function showBookingError(message) {
  $("#booking-error").textContent = message;
  $("#booking-error").hidden = false;
  $("#booking-success").hidden = true;
}
function clearBookingMessages() {
  $("#booking-error").hidden = true;
  $("#booking-success").hidden = true;
}
function setHoldMessage(message = "", expired = false) {
  const element = $("#hold-status");
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle("is-expired", expired);
}
function setTimePickerEnabled(enabled) {
  $("#time-picker").disabled = !enabled;
  if (!enabled) {
    $("#time-slots").innerHTML = '<p class="helper">Escolha uma data primeiro para ver os horários.</p>';
    $("#selected-time").textContent = "Escolha uma data primeiro";
  }
}
function updateSubmitState() {
  $("#booking-submit").disabled = !(
    $("#booking-service").value && $("#booking-professional").value && state.selectedDate &&
    state.selectedTime && state.holdToken && $("#booking-name").value.trim() && $("#booking-phone").value.trim()
  );
}
async function releaseCurrentHold() {
  if (state.holdTimer) window.clearInterval(state.holdTimer);
  state.holdTimer = null;
  const token = state.holdToken;
  state.holdToken = null;
  state.holdExpiresAt = 0;
  state.selectedTime = null;
  $("#selected-time").textContent = state.selectedDate ? "Escolha um horário" : "Escolha uma data primeiro";
  setHoldMessage("");
  updateSubmitState();
  if (token) {
    try { await api("/api/booking-holds/release", { method: "POST", body: JSON.stringify({ holdToken: token }) }); }
    catch {}
  }
}
function invalidatePendingHoldRequest() {
  state.holdRequest += 1;
  state.holdBusy = false;
}
function startHoldCountdown() {
  if (state.holdTimer) window.clearInterval(state.holdTimer);
  const update = () => {
    const remaining = Math.max(0, Math.ceil((state.holdExpiresAt - Date.now()) / 1000));
    if (remaining > 0) {
      const minutes = String(Math.floor(remaining / 60)).padStart(2, "0");
      const seconds = String(remaining % 60).padStart(2, "0");
      setHoldMessage("Vaga reservada temporariamente por " + minutes + ":" + seconds + ". Conclua seus dados antes do fim do tempo.");
      return;
    }
    window.clearInterval(state.holdTimer);
    state.holdTimer = null;
    state.holdToken = null;
    state.holdExpiresAt = 0;
    state.selectedTime = null;
    state.holdBusy = false;
    $("#selected-time").textContent = "Escolha um novo horário";
    setHoldMessage("O tempo de reserva terminou. Escolha o horário novamente.", true);
    updateSubmitState();
    Promise.all([loadSlots(), loadCalendarDays()]).catch((error) => showBookingError(error.message));
  };
  update();
  state.holdTimer = window.setInterval(update, 1000);
}
function renderCalendar() {
  const grid = $("#booking-calendar-grid");
  const [year, month] = state.calendarMonth.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const today = localDateValue();
  const available = new Map(state.calendarDays.map((item) => [item.date, item]));
  const serviceReady = Boolean($("#booking-service").value && $("#booking-professional").value);
  let html = "";
  for (let blank = 0; blank < firstWeekday; blank++) html += '<span class="booking-calendar-blank" aria-hidden="true"></span>';
  for (let day = 1; day <= daysInMonth; day++) {
    const date = state.calendarMonth + "-" + String(day).padStart(2, "0");
    const info = available.get(date);
    const canChoose = serviceReady && date >= today && Boolean(info && info.available);
    const selected = state.selectedDate === date;
    const classes = ["booking-day", canChoose ? "is-available" : "is-unavailable", selected ? "is-selected" : "", date === today ? "is-today" : ""].filter(Boolean).join(" ");
    const label = canChoose ? date + ", " + info.slotsCount + " horários livres" : date + ", sem horários disponíveis";
    html += '<button class="' + classes + '" type="button" data-calendar-date="' + date + '" ' +
      (canChoose ? "" : "disabled") + ' aria-pressed="' + selected + '" aria-label="' + label + '">' +
      '<strong>' + day + '</strong>' + (canChoose ? '<span class="day-indicator" aria-hidden="true"></span>' : "") + '</button>';
  }
  grid.innerHTML = html;
  $("#calendar-month-label").textContent = formatMonth(state.calendarMonth);
  $("#calendar-prev").disabled = state.calendarMonth <= monthValue();
  if (!serviceReady) $("#calendar-hint").textContent = "Selecione o serviço e o profissional para consultar os dias com horários livres.";
  else if (!state.calendarDays.length) $("#calendar-hint").textContent = "Consultando a disponibilidade deste mês...";
  else $("#calendar-hint").textContent = "Dias em dourado têm horários livres. Dias cinza não possuem vagas para esta combinação.";
}
async function loadCalendarDays() {
  const request = ++state.monthRequest;
  const serviceId = $("#booking-service").value;
  const professionalId = $("#booking-professional").value;
  state.calendarDays = [];
  renderCalendar();
  if (!serviceId || !professionalId) return;
  const service = state.services.find((item) => String(item.id) === serviceId);
  if (!service || !service.duration_minutes) {
    $("#calendar-hint").textContent = "A duração deste serviço ainda precisa ser configurada pela equipe.";
    return;
  }
  $("#calendar-hint").textContent = "Consultando os dias com vagas...";
  try {
    const params = new URLSearchParams({ serviceId, professionalId, month: state.calendarMonth });
    const result = await api("/api/availability/month?" + params);
    if (request !== state.monthRequest) return;
    state.calendarDays = result.days || [];
    renderCalendar();
    if (result.unavailableReason) $("#calendar-hint").textContent = result.unavailableReason;
  } catch (error) {
    if (request === state.monthRequest) $("#calendar-hint").textContent = error.message;
  }
}
function moveCalendarMonth(offset) {
  const next = parseMonth(state.calendarMonth, offset);
  if (next < monthValue()) return;
  invalidatePendingHoldRequest();
  state.slotRequest += 1;
  state.calendarMonth = next;
  state.selectedDate = "";
  $("#booking-date").value = "";
  state.slots = [];
  setTimePickerEnabled(false);
  releaseCurrentHold().finally(() => loadCalendarDays());
  updateSubmitState();
}
function renderSlots(slots, reason = "") {
  const container = $("#time-slots");
  state.slots = slots;
  container.innerHTML = "";
  if (!slots.length) {
    container.innerHTML = '<p class="helper">' + escapeHtml(reason || "Não há horários disponíveis nesta data. Escolha outro dia ou fale com a equipe.") + '</p>';
    $("#selected-time").textContent = "Nenhum horário disponível";
    updateSubmitState();
    return;
  }
  container.innerHTML = slots.map((slot) =>
    '<button class="time-slot" type="button" data-time="' + slot.time + '" aria-pressed="false">' + slot.time + '</button>'
  ).join("");
}
async function loadSlots() {
  const request = ++state.slotRequest;
  const serviceId = $("#booking-service").value;
  const professionalId = $("#booking-professional").value;
  const date = state.selectedDate;
  if (!serviceId || !professionalId || !date) {
    setTimePickerEnabled(false);
    updateSubmitState();
    return;
  }
  setTimePickerEnabled(true);
  $("#time-slots").innerHTML = '<p class="helper">Consultando horários disponíveis...</p>';
  $("#selected-time").textContent = "Escolha um horário";
  try {
    const params = new URLSearchParams({ serviceId, professionalId, date });
    const result = await api("/api/availability?" + params);
    if (request !== state.slotRequest) return;
    renderSlots(result.slots || [], result.unavailableReason || "");
  } catch (error) {
    if (request === state.slotRequest) renderSlots([], error.message);
  }
}
async function selectTime(time) {
  if (state.holdBusy || (state.selectedTime === time && state.holdToken)) return;
  state.holdBusy = true;
  const request = ++state.holdRequest;
  const serviceId = Number($("#booking-service").value);
  const professionalId = Number($("#booking-professional").value);
  const date = state.selectedDate;
  $("#time-slots").querySelectorAll("[data-time]").forEach((slot) => {
    slot.disabled = true;
    if (slot.dataset.time === time) slot.textContent = "Reservando...";
  });
  try {
    await releaseCurrentHold();
    if (request !== state.holdRequest) return;
    const result = await api("/api/booking-holds", {
      method: "POST",
      body: JSON.stringify({ serviceId, professionalId, date, time })
    });
    const selectionChanged = serviceId !== Number($("#booking-service").value) ||
      professionalId !== Number($("#booking-professional").value) || date !== state.selectedDate;
    if (request !== state.holdRequest || selectionChanged) {
      await api("/api/booking-holds/release", { method: "POST", body: JSON.stringify({ holdToken: result.holdToken }) });
      return;
    }
    state.holdToken = result.holdToken;
    state.holdExpiresAt = result.expiresAt;
    state.selectedTime = time;
    $("#selected-time").textContent = time;
    $("#time-slots").querySelectorAll("[data-time]").forEach((slot) => {
      const selected = slot.dataset.time === time;
      slot.classList.toggle("selected", selected);
      slot.setAttribute("aria-pressed", String(selected));
    });
    startHoldCountdown();
    updateSubmitState();
  } catch (error) {
    if (request !== state.holdRequest) return;
    showBookingError(error.message);
    await loadSlots();
  } finally {
    if (request === state.holdRequest) {
      state.holdBusy = false;
      $("#time-slots").querySelectorAll("[data-time]").forEach((slot) => {
        const selected = slot.dataset.time === state.selectedTime;
        slot.disabled = false;
        slot.textContent = slot.dataset.time;
        slot.classList.toggle("selected", selected);
        slot.setAttribute("aria-pressed", String(selected));
      });
    }
  }
}
function setupBooking() {
  state.calendarMonth = monthValue();
  $("#booking-date").value = "";
  setTimePickerEnabled(false);
  renderCalendar();
  $("#calendar-prev").addEventListener("click", () => moveCalendarMonth(-1));
  $("#calendar-next").addEventListener("click", () => moveCalendarMonth(1));
  $("#booking-calendar-grid").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-calendar-date]");
    if (!button || button.disabled) return;
    invalidatePendingHoldRequest();
    state.slotRequest += 1;
    await releaseCurrentHold();
    state.selectedDate = button.dataset.calendarDate;
    $("#booking-date").value = state.selectedDate;
    clearBookingMessages();
    renderCalendar();
    await loadSlots();
  });
  ["#booking-service", "#booking-professional"].forEach((selector) => {
    $(selector).addEventListener("change", async () => {
      invalidatePendingHoldRequest();
      state.slotRequest += 1;
      await releaseCurrentHold();
      state.selectedDate = "";
      $("#booking-date").value = "";
      state.slots = [];
      setTimePickerEnabled(false);
      clearBookingMessages();
      await loadCalendarDays();
      updateSubmitState();
    });
  });
  $("#service-list").addEventListener("click", (event) => {
    const link = event.target.closest("[data-book-service]");
    if (!link) return;
    $("#booking-service").value = link.dataset.bookService;
    $("#booking-service").dispatchEvent(new Event("change"));
  });
  $("#time-slots").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-time]");
    if (!button || button.disabled || state.holdBusy) return;
    await selectTime(button.dataset.time);
  });
  ["#booking-name", "#booking-phone"].forEach((selector) => $(selector).addEventListener("input", updateSubmitState));
  $("#booking-phone").addEventListener("input", (event) => {
    const digits = event.target.value.replace(/\D/g, "").slice(0, 13);
    event.target.value = digits.length <= 2 ? digits
      : digits.length <= 7 ? "(" + digits.slice(0, 2) + ") " + digits.slice(2)
      : "(" + digits.slice(0, 2) + ") " + digits.slice(2, digits.length - 4) + "-" + digits.slice(-4);
  });
  $("#booking-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    clearBookingMessages();
    const submit = $("#booking-submit");
    const serviceId = Number($("#booking-service").value);
    const professionalId = Number($("#booking-professional").value);
    if (!serviceId || !professionalId || !state.selectedDate || !state.selectedTime || !state.holdToken) {
      return showBookingError("Escolha um dia e horário disponível. A vaga precisa estar reservada temporariamente.");
    }
    const selectedDate = state.selectedDate;
    const selectedTime = state.selectedTime;
    const holdToken = state.holdToken;
    submit.disabled = true;
    submit.textContent = "Confirmando agendamento...";
    try {
      const result = await api("/api/bookings", {
        method: "POST",
        body: JSON.stringify({
          serviceId, professionalId, date: selectedDate, time: selectedTime, holdToken,
          name: $("#booking-name").value, phone: $("#booking-phone").value, notes: $("#booking-notes").value
        })
      });
      if (state.holdTimer) window.clearInterval(state.holdTimer);
      state.holdTimer = null;
      state.holdToken = null;
      state.holdExpiresAt = 0;
      state.selectedTime = null;
      const confirmationDate = formatLongDate(selectedDate, selectedTime) + " (horário local da barbearia)";
      $("#booking-success").innerHTML = '<strong>Agendamento confirmado! #' + result.id + '</strong><br>' +
        escapeHtml(confirmationDate) + '.<br>O barbeiro entrará em contato com você pelo número de WhatsApp informado.<br>' +
        '<a href="' + escapeHtml(result.manageUrl) + '">Consultar ou cancelar este agendamento ↗</a>';
      $("#booking-success").hidden = false;
      $("#booking-date").value = "";
      state.selectedDate = "";
      setHoldMessage("");
      setTimePickerEnabled(false);
      renderCalendar();
      await loadCalendarDays();
      $("#booking-form").scrollIntoView({ behavior: "smooth", block: "center" });
    } catch (error) {
      showBookingError(error.message);
      await releaseCurrentHold();
      if (error.message.toLowerCase().includes("reserva temporária")) await loadSlots();
    } finally {
      submit.textContent = "Confirmar agendamento ↗";
      updateSubmitState();
    }
  });
}
function setupMobileMenu() {
  const menu = $("#mobile-menu");
  const open = $("#menu-open");
  const close = $("#menu-close");
  function closeMenu() {
    menu.classList.remove("open");
    menu.setAttribute("aria-hidden", "true");
    document.body.classList.remove("menu-open");
    open.setAttribute("aria-expanded", "false");
    open.focus();
  }
  open.addEventListener("click", () => {
    menu.classList.add("open");
    menu.setAttribute("aria-hidden", "false");
    document.body.classList.add("menu-open");
    open.setAttribute("aria-expanded", "true");
    close.focus();
  });
  close.addEventListener("click", closeMenu);
  menu.querySelectorAll("nav a").forEach((link) => link.addEventListener("click", closeMenu));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && menu.classList.contains("open")) closeMenu();
  });
}
async function init() {
  $("#current-year").textContent = new Date().getFullYear();
  setupMobileMenu();
  setupBooking();
  try {
    const data = await api("/api/public");
    state.services = data.services || [];
    state.professionals = data.professionals || [];
    state.plans = data.plans || [];
    state.hasOpenDay = data.hasOpenDay;
    renderServices();
    renderProfessionals();
    renderPlans();
    document.querySelectorAll('#planos, a[href="#planos"]').forEach(el => { el.hidden = !state.plans.length; });
    const online = state.hasOpenDay && state.professionals.length > 0 && state.services.some(service => service.duration_minutes);
    renderCalendar();
    if (!state.professionals.length) $("#calendar-hint").textContent = "A agenda online será liberada quando a equipe for cadastrada. Para consultar horários, fale com a Sabino pelo WhatsApp.";
    else if (!online) $("#calendar-hint").textContent = "Ainda não há horários disponíveis para reserva online.";
  } catch (error) {
    $("#service-list").innerHTML = '<p class="empty-state">Não foi possível carregar os serviços. Tente novamente mais tarde.</p>';
    $("#plan-list").innerHTML = '<p class="empty-state">Não foi possível carregar os planos.</p>';
    showBookingError(error.message);
  }
}
init();
