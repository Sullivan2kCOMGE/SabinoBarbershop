const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const state = {
  admin: null, business: null, services: [], professionals: [], customers: [],
  plans: [], memberships: [], appointments: [],
  currentPage: "overview", calendarMonth: "", calendarDate: "", role: "barber"
};

const titles = {
  overview: "Visão geral", appointments: "Agendamentos", calendar: "Agenda / calendário",
  customers: "Clientes", services: "Serviços", professionals: "Profissionais",
  hours: "Horários e bloqueios", plans: "Mensalidades", memberships: "Assinantes",
  settings: "Configurações", accounts: "Contas e acessos"
};

const weekdays = ["Domingo","Segunda","Terça","Quarta","Quinta","Sexta","Sábado"];

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function customerWhatsApp(phone) {
  const digits = String(phone ?? "").replace(/\D/g, "");
  const number = digits.length === 10 || digits.length === 11 ? "55" + digits : digits;
  if (!/^\d{12,15}$/.test(number)) return escapeHtml(phone);
  return `<a class="customer-whatsapp" href="https://wa.me/${number}" target="_blank" rel="noopener noreferrer" title="Conversar pelo WhatsApp">${escapeHtml(phone)}</a>`;
}

function money(cents) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format((cents || 0) / 100);
}

function moneyInput(cents) {
  return ((cents || 0) / 100).toFixed(2).replace(".", ",");
}

function localDateValue(date = new Date()) {
  return [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
}

function displayDate(value) {
  if (!value) return "—";
  const [year, month, day] = value.split("-");
  return `${day}/${month}/${year}`;
}

function timeFromMinute(value) {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

function statusLabel(status) {
  return ({
    pending: "Pendente", confirmed: "Confirmado", completed: "Concluído",
    cancelled: "Cancelado", no_show: "Ausência", active: "Ativa",
    paused: "Pausada", expired: "Vencida"
  })[status] || status || "—";
}

function statusBadge(status) {
  return `<span class="status-pill status-${escapeHtml(status)}">${escapeHtml(statusLabel(status))}</span>`;
}

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json", "X-Forj-Request": "1" } : {}),
      ...(options.headers || {})
    }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || "Não foi possível concluir a operação.");
  return data;
}

function payload(form) {
  return Object.fromEntries(new FormData(form).entries());
}

function toast(message, isError = false) {
  const element = $("#toast");
  element.textContent = message;
  element.style.borderColor = isError ? "var(--danger)" : "var(--gold)";
  element.hidden = false;
  window.clearTimeout(toast.timeout);
  toast.timeout = window.setTimeout(() => { element.hidden = true; }, 3500);
}

function setAuthMessage(message, isError = true) {
  const element = $("#auth-message");
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle("notice-error", isError);
  element.classList.toggle("notice-success", Boolean(message) && !isError);
}

function showAuth() {
  $("#auth-shell").hidden = false;
  $("#admin-app").hidden = true;
}

async function initializeAuth() {
  showAuth();
  try {
    const result = await api("/api/setup-status");
    $("#auth-setup").hidden = !result.needsSetup;
    $("#setup-code-group").hidden = !result.requiresSetupCode;
    $("#setup-code").disabled = !result.requiresSetupCode;
    $("#setup-code").required = !!result.requiresSetupCode;
    $("#auth-login").hidden = result.needsSetup;
    $("#auth-register").hidden = true;
    $("#show-register").hidden = result.needsSetup;
  } catch {
    setAuthMessage("Não foi possível conectar ao servidor. Verifique se o sistema está iniciado.");
  }
}

async function startApp() {
  try {
    const data = await api("/api/admin/me");
    state.admin = data.admin;
    state.business = data.business;
    state.role = data.admin.role;
    $("#auth-shell").hidden = true;
    $("#admin-app").hidden = false;
    $("#user-name").textContent = data.admin.name;
    $("#user-role").textContent = data.admin.role === "owner" ? "Dono do painel" : "Barbeiro";
    $("#owner-nav").hidden = data.admin.role !== "owner";
    $("#delete-own-account-panel").hidden = data.admin.role === "owner";
    $("#user-initials").textContent = data.admin.name.trim().charAt(0).toUpperCase();
    $("#today-label").textContent = new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "2-digit", month: "long", year: "numeric" });
    $("#appointment-filter-date").value = localDateValue();
    $("#appointment-date").min = localDateValue();
    $("#appointment-date").value = localDateValue();
    $("#block-form [name=date]").min = localDateValue();
    $("#membership-form [name=startDate]").value = localDateValue();
    $("#payment-form [name=paidOn]").value = localDateValue();
    $("#calendar-month").value = localDateValue().slice(0, 7);
    state.calendarMonth = $("#calendar-month").value;
    await loadAllReferenceData();
    navigate("overview");
  } catch {
    await initializeAuth();
  }
}

async function loadAllReferenceData() {
  const [services, professionals, customers, plans, memberships] = await Promise.all([
    api("/api/admin/services"), api("/api/admin/professionals"), api("/api/admin/customers"),
    api("/api/admin/plans"), api("/api/admin/memberships")
  ]);
  state.services = services.services;
  state.professionals = professionals.professionals;
  state.customers = customers.customers;
  state.plans = plans.plans;
  state.memberships = memberships.memberships;
  updateSharedSelects();
}

function navigate(page) {
  if (!titles[page] || (page === "accounts" && state.role !== "owner")) return;
  state.currentPage = page;
  $("#page-title").textContent = titles[page];
  $$(".nav-link").forEach((button) => button.classList.toggle("active", button.dataset.page === page));
  $$(".page-view").forEach((section) => { section.hidden = section.dataset.view !== page; });
  closeDrawer();
  loadPage(page).catch((error) => toast(error.message, true));
}

async function loadPage(page) {
  if (page === "overview") return loadOverview();
  if (page === "appointments") return loadAppointments();
  if (page === "calendar") return loadCalendar();
  if (page === "customers") return loadCustomers();
  if (page === "services") return loadServices();
  if (page === "professionals") return loadProfessionals();
  if (page === "hours") return Promise.all([loadHours(), loadBlocks()]);
  if (page === "plans") return loadPlans();
  if (page === "memberships") return Promise.all([loadMemberships(), loadPayments()]);
  if (page === "settings") return Promise.all([loadSettings(), loadActivity()]);
  if (page === "accounts") return loadAccounts();
}

function closeDrawer() {
  $("#sidebar").classList.remove("open");
  $("#drawer-backdrop").classList.remove("show");
}

function openDrawer() {
  $("#sidebar").classList.add("open");
  $("#drawer-backdrop").classList.add("show");
}

function updateSharedSelects() {
  const activeServices = state.services.filter((item) => item.active);
  const activePros = state.professionals.filter((item) => item.active);
  const serviceOptions = activeServices.map((item) => `<option value="${item.id}">${escapeHtml(item.name)} · ${money(item.price_cents)}</option>`).join("");
  const proOptions = activePros.map((item) => `<option value="${item.id}">${escapeHtml(item.name)}</option>`).join("");
  $("#appointment-service").innerHTML = '<option value="">Selecione o serviço</option>' + serviceOptions;
  $("#appointment-professional").innerHTML = '<option value="">Selecione o profissional</option>' + proOptions;
  $("#block-professional").innerHTML = '<option value="">Toda a equipe</option>' + proOptions;

  const membershipOptions = state.memberships.filter((item) => item.status === "active").map((item) =>
    `<option value="${item.id}">#${item.id} · ${escapeHtml(item.customer_name)} · ${escapeHtml(item.plan_name)}</option>`
  ).join("");
  $("#appointment-membership").innerHTML = '<option value="">Selecione a mensalidade</option>' + membershipOptions;
  $("#payment-membership").innerHTML = '<option value="">Selecione a mensalidade</option>' + state.memberships.map((item) =>
    `<option value="${item.id}">#${item.id} · ${escapeHtml(item.customer_name)} · ${escapeHtml(item.plan_name)}</option>`
  ).join("");
  $("#membership-customer").innerHTML = '<option value="">Selecione o cliente</option>' + state.customers.map((item) =>
    `<option value="${item.id}">${escapeHtml(item.name)} · ${escapeHtml(item.phone)}</option>`
  ).join("");
  $("#membership-plan").innerHTML = '<option value="">Selecione o plano</option>' + state.plans.filter((item) => item.active).map((item) =>
    `<option value="${item.id}">${escapeHtml(item.name)} · ${money(item.price_cents)}</option>`
  ).join("");
}

async function loadOverview() {
  const data = await api("/api/admin/overview");
  $("#kpi-total").textContent = data.appointments.total;
  $("#kpi-pending").textContent = `${data.appointments.confirmed} confirmados`;
  $("#kpi-completed").textContent = data.appointments.completed;
  $("#kpi-cancelled").textContent = `${data.appointments.cancelled} cancelados`;
  $("#kpi-customers").textContent = data.customers;
  $("#kpi-memberships").textContent = data.memberships;
  $("#overview-upcoming").innerHTML = data.upcoming.length ? data.upcoming.map((item) => `
    <tr>
      <td><strong>${displayDate(item.appointment_date)}</strong><br>${timeFromMinute(item.start_minute)}</td>
      <td>${escapeHtml(item.customer_name)}<br><small>${customerWhatsApp(item.phone)}</small></td>
      <td>${escapeHtml(item.service_name)}</td>
      <td>${escapeHtml(item.professional_name)}</td>
      <td>${statusBadge(item.status)}</td>
    </tr>`).join("") : '<tr><td colspan="5" class="empty-cell">Nenhum atendimento pendente ou confirmado para hoje e próximos dias.</td></tr>';
}

async function loadAppointments() {
  const date = $("#appointment-filter-date").value;
  const status = $("#appointment-filter-status").value;
  const q = $("#appointment-search").value.trim();
  const params = new URLSearchParams();
  if (date) params.set("date", date);
  if (status) params.set("status", status);
  if (q) params.set("q", q);
  const result = await api(`/api/admin/appointments?${params}`);
  state.appointments = result.appointments;
  renderAppointments();
}

function renderAppointments() {
  const rows = state.appointments;
  const tbody = $("#appointments-table");
  if (!rows.length) {
    tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">Nenhum agendamento encontrado com estes filtros.</td></tr>';
    return;
  }
  tbody.innerHTML = rows.map((item) => {
    const actions = ["pending","confirmed"].includes(item.status)
      ? `<button class="action-button danger" data-action="cancel" data-id="${item.id}">Apagar</button>`
      : '<span class="muted-cell">Sem ações</span>';
    const type = item.booking_type === "membership" ? "Mensalidade" : "Avulso";
    return `
      <tr>
        <td><strong>${displayDate(item.appointment_date)}</strong><br>${timeFromMinute(item.start_minute)}–${timeFromMinute(item.end_minute)}</td>
        <td>${escapeHtml(item.customer_name)}<br><small>${customerWhatsApp(item.phone)}</small></td>
        <td>${escapeHtml(item.service_name)}<br><small>${money(item.service_price_cents)}</small></td>
        <td>${escapeHtml(item.professional_name)}</td>
        <td>${type}</td>
        <td>${statusBadge(item.status)}<div class="row-actions">${actions}</div></td>
      </tr>
    `;
  }).join("");
}

async function refreshReferenceData() {
  await loadAllReferenceData();
}

async function loadCustomers() {
  const q = $("#customer-search").value.trim();
  const data = await api(`/api/admin/customers?q=${encodeURIComponent(q)}`);
  state.customers = data.customers;
  updateSharedSelects();
  $("#customers-table").innerHTML = data.customers.length ? data.customers.map((customer) => `
    <tr>
      <td><strong>${escapeHtml(customer.name)}</strong></td>
      <td>${customerWhatsApp(customer.phone)}</td>
      <td>${customer.appointment_count}</td>
      <td>${displayDate(customer.last_appointment)}</td>
      <td><button class="action-button" data-customer-edit="${customer.id}">Editar</button></td>
    </tr>`).join("") : '<tr><td colspan="5" class="empty-cell">Nenhum cliente encontrado.</td></tr>';
}

async function loadServices() {
  const data = await api("/api/admin/services");
  state.services = data.services;
  updateSharedSelects();
  renderPlanServiceChecks();
  $("#services-table").innerHTML = state.services.length ? state.services.map((service) => `
    <tr>
      <td><strong>${escapeHtml(service.name)}</strong><br><small>${escapeHtml(service.description)}</small></td>
      <td>${money(service.price_cents)}</td>
      <td>${service.duration_minutes ? service.duration_minutes + " min" : '<span class="status-pill status-warning">A configurar</span>'}</td>
      <td>${service.active ? '<span class="status-pill status-confirmed">Ativo</span>' : '<span class="status-pill">Inativo</span>'}</td>
      <td class="row-actions">
        <button class="action-button" data-service-edit="${service.id}">Editar</button>
        ${service.active ? `<button class="action-button danger" data-service-deactivate="${service.id}">Desativar</button>` : ""}
      </td>
    </tr>`).join("") : '<tr><td colspan="5" class="empty-cell">Cadastre o primeiro serviço.</td></tr>';
}

async function loadProfessionals() {
  const data = await api("/api/admin/professionals");
  state.professionals = data.professionals;
  updateSharedSelects();
  $("#professionals-table").innerHTML = state.professionals.length ? state.professionals.map((person) => `
    <tr>
      <td><strong>${escapeHtml(person.name)}</strong></td>
      <td>${escapeHtml(person.phone || "Não cadastrado")}</td>
      <td>${escapeHtml(person.specialty || "—")}</td>
      <td>${person.active ? '<span class="status-pill status-confirmed">Ativo</span>' : '<span class="status-pill">Inativo</span>'}</td>
      <td class="row-actions"><button class="action-button" data-prof-edit="${person.id}">Editar</button>${person.active ? `<button class="action-button danger" data-prof-deactivate="${person.id}">Desativar</button>` : ""}</td>
    </tr>`).join("") : '<tr><td colspan="5" class="empty-cell">Nenhum profissional cadastrado. Cadastre a equipe para liberar a agenda online.</td></tr>';
}

function renderPlanServiceChecks(selected = []) {
  $("#plan-services").innerHTML = state.services.filter((item) => item.active).map((service) => `
    <label><input type="checkbox" name="includedServiceIds" value="${service.id}" ${selected.includes(service.id) ? "checked" : ""}> ${escapeHtml(service.name)}</label>
  `).join("") || '<span class="muted-cell">Cadastre serviços antes de configurar os benefícios do plano.</span>';
}

async function loadPlans() {
  const data = await api("/api/admin/plans");
  state.plans = data.plans;
  updateSharedSelects();
  $("#plans-table").innerHTML = state.plans.length ? state.plans.map((plan) => {
    const services = plan.included_service_ids.map((id) => state.services.find((service) => service.id === id)?.name).filter(Boolean);
    return `
      <tr>
        <td><strong>${escapeHtml(plan.name)}</strong><br><small>${escapeHtml(plan.periodicity)}</small></td>
        <td>${money(plan.price_cents)}</td>
        <td>${services.length ? services.map(escapeHtml).join(", ") : '<span class="muted-cell">Não configurados</span>'}</td>
        <td>${plan.usage_limit ?? '<span class="muted-cell">Não configurado</span>'}</td>
        <td>${plan.active ? '<span class="status-pill status-confirmed">Ativo</span>' : '<span class="status-pill">Inativo</span>'}</td>
        <td class="row-actions"><button class="action-button" data-plan-edit="${plan.id}">Editar</button></td>
      </tr>`;
  }).join("") : '<tr><td colspan="6" class="empty-cell">Nenhum plano cadastrado.</td></tr>';
}

async function loadMemberships() {
  const data = await api("/api/admin/memberships");
  state.memberships = data.memberships;
  updateSharedSelects();
  $("#memberships-table").innerHTML = state.memberships.length ? state.memberships.map((item) => `
    <tr>
      <td><strong>${escapeHtml(item.customer_name)}</strong><br><small>${customerWhatsApp(item.phone)}</small></td>
      <td>${escapeHtml(item.plan_name)}</td>
      <td>${displayDate(item.start_date)}<br><small>até ${item.end_date ? displayDate(item.end_date) : "sem data final"}</small></td>
      <td>${item.uses_count}</td>
      <td>${statusBadge(item.status)}</td>
      <td class="row-actions">${item.status !== "active" ? `<button class="action-button primary" data-membership-status="active" data-id="${item.id}">Ativar</button>` : `<button class="action-button" data-membership-status="paused" data-id="${item.id}">Pausar</button>`}</td>
    </tr>`).join("") : '<tr><td colspan="6" class="empty-cell">Nenhuma mensalidade registrada.</td></tr>';
}

async function loadPayments() {
  const data = await api("/api/admin/payments");
  $("#payments-table").innerHTML = data.payments.length ? data.payments.map((payment) => {
    const membership = state.memberships.find((item) => item.id === payment.membership_id);
    return `<tr><td>${displayDate(payment.paid_on)}</td><td>#${payment.membership_id} · ${escapeHtml(membership?.customer_name || "Cliente")}</td><td>${money(payment.amount_cents)}</td><td>${escapeHtml(payment.method)}</td><td>${escapeHtml(payment.notes || "—")}</td></tr>`;
  }).join("") : '<tr><td colspan="5" class="empty-cell">Nenhum pagamento manual registrado.</td></tr>';
}

async function loadHours() {
  const data = await api("/api/admin/hours");
  $("#hours-rows").innerHTML = data.hours.map((hour) => `
    <div class="hour-row" data-weekday="${hour.weekday}">
      <strong>${weekdays[hour.weekday]}</strong>
      <input type="time" aria-label="Abertura ${weekdays[hour.weekday]}" value="${timeFromMinute(hour.open_minute)}" data-open>
      <input type="time" aria-label="Fechamento ${weekdays[hour.weekday]}" value="${timeFromMinute(hour.close_minute)}" data-close>
      <label class="hour-open"><input type="checkbox" data-is-open ${hour.is_open ? "checked" : ""}> Aberto</label>
    </div>`
  ).join("");
}

async function loadBlocks() {
  const data = await api("/api/admin/blocks");
  $("#blocks-table").innerHTML = data.blocks.length ? data.blocks.map((block) => `
    <tr><td>${displayDate(block.block_date)}</td><td>${timeFromMinute(block.start_minute)}–${timeFromMinute(block.end_minute)}</td><td>${escapeHtml(block.professional_name || "Toda a equipe")}</td><td>${escapeHtml(block.reason || "—")}</td><td><button class="action-button danger" data-block-delete="${block.id}">Remover</button></td></tr>`
  ).join("") : '<tr><td colspan="5" class="empty-cell">Nenhum bloqueio futuro cadastrado.</td></tr>';
}

async function loadSettings() {
  const data = await api("/api/admin/settings");
  $("#settings-name").value = data.admin.name;
}

async function loadActivity() {
  const data = await api("/api/admin/activity");
  $("#activity-table").innerHTML = data.activity.length ? data.activity.map((item) => `
    <tr><td>${new Date(item.created_at).toLocaleString("pt-BR")}</td><td>${escapeHtml(item.admin_name || "Sistema")}</td><td>${escapeHtml(item.action)}</td><td>${escapeHtml(item.entity_type)} ${item.entity_id ?? ""}</td><td>${escapeHtml(item.details || "—")}</td></tr>`
  ).join("") : '<tr><td colspan="5" class="empty-cell">Nenhuma atividade registrada.</td></tr>';
}

async function loadAccounts() {
  if (state.role !== "owner") throw new Error("Apenas o dono pode gerenciar contas.");
  const data = await api("/api/admin/accounts");
  const requests = $("#registration-requests-table");
  requests.innerHTML = data.requests.length ? data.requests.map((request) => `
    <tr>
      <td><strong>${escapeHtml(request.name)}</strong></td>
      <td>${escapeHtml(request.username)}</td>
      <td>${new Date(request.created_at).toLocaleString("pt-BR")}</td>
      <td class="row-actions">
        <button class="action-button primary" data-registration-approve="${request.id}">Aprovar</button>
        <button class="action-button danger" data-registration-reject="${request.id}">Rejeitar</button>
      </td>
    </tr>`).join("") : '<tr><td colspan="4" class="empty-cell">Nenhuma solicitação aguardando aprovação.</td></tr>';

  const accounts = $("#admin-accounts-table");
  accounts.innerHTML = data.accounts.length ? data.accounts.map((account) => `
    <tr>
      <td><strong>${escapeHtml(account.name)}</strong></td>
      <td>${escapeHtml(account.username)}</td>
      <td>${account.role === "owner" ? '<span class="status-pill status-owner">Dono</span>' : '<span class="status-pill">Barbeiro</span>'}</td>
      <td>${account.last_login_at ? new Date(account.last_login_at).toLocaleString("pt-BR") : "Nunca acessou"}</td>
      <td class="row-actions">${account.role === "barber" ? `<button class="action-button danger" data-account-delete="${account.id}">Excluir conta</button>` : '<span class="form-hint">Conta principal</span>'}</td>
    </tr>`).join("") : '<tr><td colspan="5" class="empty-cell">Nenhuma conta ativa.</td></tr>';

  const target = $("#ownership-target");
  const previous = target.value;
  target.innerHTML = '<option value="">Selecione uma conta de barbeiro</option>' + data.accounts
    .filter((account) => account.role === "barber")
    .map((account) => `<option value="${account.id}">${escapeHtml(account.name)} · ${escapeHtml(account.username)}</option>`).join("");
  if ([...target.options].some((option) => option.value === previous)) target.value = previous;
  $("#ownership-transfer-form").querySelector('[type="submit"]').disabled = !data.accounts.some((account) => account.role === "barber");
}

function resetForm(form) {
  form.reset();
  const id = form.querySelector('[name="id"]');
  if (id) id.value = "";
}

async function loadAdminTimeOptions() {
  const serviceId = $("#appointment-service").value;
  const professionalId = $("#appointment-professional").value;
  const date = $("#appointment-date").value;
  const select = $("#appointment-time");
  if (!serviceId || !professionalId || !date) {
    select.innerHTML = '<option value="">Selecione serviço, profissional e data</option>';
    return;
  }
  select.innerHTML = '<option value="">Consultando...</option>';
  try {
    const params = new URLSearchParams({ serviceId, professionalId, date });
    const data = await api(`/api/availability?${params}`);
    select.innerHTML = '<option value="">Selecione um horário</option>' + data.slots.map((slot) =>
      `<option value="${slot.time}">${slot.time}</option>`
    ).join("");
    if (!data.slots.length) select.innerHTML = `<option value="">${escapeHtml(data.unavailableReason || "Sem horários disponíveis")}</option>`;
  } catch (error) {
    select.innerHTML = `<option value="">${escapeHtml(error.message)}</option>`;
  }
}

async function loadCalendar() {
  const month = $("#calendar-month").value || localDateValue().slice(0,7);
  state.calendarMonth = month;
  const data = await api(`/api/admin/appointments?month=${encodeURIComponent(month)}`);
  state.appointments = data.appointments.filter((item) => item.status !== "cancelled");
  const [year, monthNumber] = month.split("-").map(Number);
  const firstDay = new Date(year, monthNumber - 1, 1);
  const daysInMonth = new Date(year, monthNumber, 0).getDate();
  const today = localDateValue();
  let html = "";
  for (let blank = 0; blank < firstDay.getDay(); blank++) html += '<button class="calendar-day" disabled aria-hidden="true"></button>';
  for (let day = 1; day <= daysInMonth; day++) {
    const date = `${month}-${String(day).padStart(2,"0")}`;
    const dayRows = state.appointments.filter((item) => item.appointment_date === date);
    html += `<button class="calendar-day ${date === today ? "today" : ""} ${state.calendarDate === date ? "selected" : ""}" type="button" data-calendar-date="${date}"><strong>${day}</strong>${dayRows.length ? `<small>${dayRows.length} atend.</small>` : ""}</button>`;
  }
  $("#calendar-grid").innerHTML = html;
  if (!state.calendarDate || !state.calendarDate.startsWith(month)) state.calendarDate = today.startsWith(month) ? today : `${month}-01`;
  renderCalendarDay();
}

function renderCalendarDay() {
  const date = state.calendarDate;
  $("#calendar-day-title").textContent = displayDate(date);
  const rows = state.appointments.filter((item) => item.appointment_date === date).sort((a,b) => a.start_minute - b.start_minute);
  $("#calendar-day-count").textContent = `${rows.length} atendimento(s)`;
  const now = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Campo_Grande",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}).format(new Date());
  $("#calendar-day-list").innerHTML = rows.length ? rows.map((item) => {
    const ended = item.appointment_date + " " + timeFromMinute(item.end_minute) <= now;
    let actions = "";
    if (ended && ["pending","confirmed"].includes(item.status)) {
      actions = `<button class="action-button primary" data-action="complete" data-id="${item.id}">Concluir</button><button class="action-button" data-action="no_show" data-id="${item.id}">Ausência</button>`;
    }
    return `<div class="stack-card"><strong>${timeFromMinute(item.start_minute)} · ${escapeHtml(item.customer_name)}</strong><span>${escapeHtml(item.service_name)} · ${escapeHtml(item.professional_name)}</span><span>${statusLabel(item.status)}</span>${actions ? `<div class="row-actions">${actions}</div>` : ""}</div>`;
  }).join("") : '<p class="empty-cell">Nenhum atendimento nesta data.</p>';
}

function fillServiceForm(id) {
  const service = state.services.find((item) => item.id === id);
  if (!service) return;
  const form = $("#service-form");
  form.elements.id.value = service.id;
  form.elements.name.value = service.name;
  form.elements.description.value = service.description;
  form.elements.price.value = moneyInput(service.price_cents);
  form.elements.durationMinutes.value = service.duration_minutes || "";
  form.elements.active.value = service.active ? "true" : "false";
  form.closest("details").open = true;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function fillProfessionalForm(id) {
  const person = state.professionals.find((item) => item.id === id);
  if (!person) return;
  const form = $("#professional-form");
  form.elements.id.value = person.id;
  form.elements.name.value = person.name;
  form.elements.phone.value = person.phone || "";
  form.elements.specialty.value = person.specialty;
  form.elements.active.value = person.active ? "true" : "false";
  form.closest("details").open = true;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

function fillPlanForm(id) {
  const plan = state.plans.find((item) => item.id === id);
  if (!plan) return;
  const form = $("#plan-form");
  form.elements.id.value = plan.id;
  form.elements.name.value = plan.name;
  form.elements.price.value = moneyInput(plan.price_cents);
  form.elements.periodicity.value = plan.periodicity;
  form.elements.usageLimit.value = plan.usage_limit || "";
  form.elements.benefits.value = plan.benefits;
  form.elements.active.value = plan.active ? "true" : "false";
  renderPlanServiceChecks(plan.included_service_ids);
  form.closest("details").open = true;
  form.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function handleAppointmentAction(button) {
  const id = Number(button.dataset.id);
  const action = button.dataset.action;
  const status = ({ complete: "completed", cancel: "cancelled", no_show: "no_show" })[action];
  if (!status) return;
  const label = statusLabel(status);
  if (["cancelled","no_show"].includes(status)) {
    const accepted = await window.forjConfirm({
      title: status === "cancelled" ? "Apagar agendamento?" : "Registrar ausência?",
      message: status === "cancelled"
        ? "O agendamento sairá da agenda ativa, liberando o horário. O histórico será preservado."
        : "Deseja registrar que o cliente não compareceu?",
      confirmLabel: status === "cancelled" ? "Apagar agendamento" : "Registrar ausência",
      tone: "danger"
    });
    if (!accepted) return;
  }
  await api(`/api/admin/appointments/${id}/status`, { method: "PATCH", body: JSON.stringify({ status }) });
  toast(status === "cancelled" ? "Agendamento apagado. Horário liberado." : `Agendamento atualizado: ${label.toLowerCase()}.`);
  await Promise.all([state.currentPage === "calendar" ? loadCalendar() : loadAppointments(), loadOverview()]);
}

function attachEvents() {
  $("#show-register").addEventListener("click", () => {
    $("#auth-login").hidden = true;
    $("#auth-register").hidden = false;
    setAuthMessage("");
    $("#register-name").focus();
  });

  $("#back-to-login").addEventListener("click", () => {
    $("#auth-register").hidden = true;
    $("#auth-login").hidden = false;
    setAuthMessage("");
  });

  $("#register-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    setAuthMessage("");
    try {
      const result = await api("/api/register", { method: "POST", body: JSON.stringify(payload(form)) });
      resetForm(form);
      $("#auth-register").hidden = true;
      $("#auth-login").hidden = false;
      setAuthMessage(result.message || "Solicitação enviada para aprovação do dono.", false);
    } catch (error) { setAuthMessage(error.message); }
    finally { button.disabled = false; }
  });

  $("#setup-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    setAuthMessage("");
    const button = event.submitter;
    button.disabled = true;
    try {
      await api("/api/setup", { method: "POST", body: JSON.stringify(payload(event.currentTarget)) });
      await startApp();
    } catch (error) { setAuthMessage(error.message); }
    finally { button.disabled = false; }
  });

  $("#login-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    setAuthMessage("");
    const button = event.submitter;
    button.disabled = true;
    try {
      await api("/api/login", { method: "POST", body: JSON.stringify(payload(event.currentTarget)) });
      await startApp();
    } catch (error) { setAuthMessage(error.message); }
    finally { button.disabled = false; }
  });

  $("#logout-button").addEventListener("click", async () => {
    await api("/api/logout", { method: "POST", body: "{}" });
    await initializeAuth();
  });

  $$(".nav-link").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.page)));
  $$("[data-go]").forEach((button) => button.addEventListener("click", () => navigate(button.dataset.go)));
  $$("[data-toggle]").forEach((button) => button.addEventListener("click", () => {
    const details = document.getElementById(button.dataset.toggle);
    details.open = true;
    details.scrollIntoView({ behavior: "smooth", block: "center" });
  }));
  $("#drawer-open").addEventListener("click", openDrawer);
  $("#drawer-close").addEventListener("click", closeDrawer);
  $("#drawer-backdrop").addEventListener("click", closeDrawer);

  $("#refresh-overview").addEventListener("click", () => loadOverview().then(() => toast("Indicadores atualizados.")).catch((error) => toast(error.message, true)));
  $("#appointment-filter").addEventListener("click", () => loadAppointments().catch((error) => toast(error.message, true)));
  $("#appointment-search").addEventListener("keydown", (event) => { if (event.key === "Enter") loadAppointments().catch((error) => toast(error.message, true)); });
  $("#appointment-date").addEventListener("change", loadAdminTimeOptions);
  $("#appointment-service").addEventListener("change", loadAdminTimeOptions);
  $("#appointment-professional").addEventListener("change", loadAdminTimeOptions);
  $("#appointment-type").addEventListener("change", () => {
    $("#appointment-membership-wrap").hidden = $("#appointment-type").value !== "membership";
  });
  $("#calendar-day-list").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-action]");
    if (button) handleAppointmentAction(button).catch((error) => toast(error.message, true));
  });
  $("#appointments-table").addEventListener("click", (event) => {
    const button = event.target.closest("[data-action]");
    if (button) handleAppointmentAction(button).catch((error) => toast(error.message, true));
  });

  $("#appointment-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api("/api/admin/appointments", { method: "POST", body: JSON.stringify(payload(form)) });
      toast("Agendamento criado como pendente de confirmação.");
      resetForm(form);
      $("#appointment-date").value = localDateValue();
      await Promise.all([loadAppointments(), loadOverview()]);
      $("#new-appointment").open = false;
    } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; }
  });

  $("#calendar-month").addEventListener("change", () => {
    state.calendarDate = "";
    loadCalendar().catch((error) => toast(error.message, true));
  });
  $("#calendar-grid").addEventListener("click", (event) => {
    const button = event.target.closest("[data-calendar-date]");
    if (!button) return;
    state.calendarDate = button.dataset.calendarDate;
    renderCalendarDay();
  });

  $("#customer-search-button").addEventListener("click", () => loadCustomers().catch((error) => toast(error.message, true)));
  $("#customer-search").addEventListener("keydown", (event) => { if (event.key === "Enter") loadCustomers().catch((error) => toast(error.message, true)); });
  $("#customers-table").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-customer-edit]");
    if (!button) return;
    const customer = state.customers.find((item) => item.id === Number(button.dataset.customerEdit));
    if (!customer) return;
    const name = window.prompt("Nome do cliente:", customer.name);
    if (name == null) return;
    const phone = window.prompt("Telefone/WhatsApp:", customer.phone);
    if (phone == null) return;
    try {
      await api(`/api/admin/customers/${customer.id}`, { method: "PATCH", body: JSON.stringify({ name, phone, notes: customer.notes }) });
      toast("Cadastro do cliente atualizado.");
      await loadCustomers();
    } catch (error) { toast(error.message, true); }
  });

  $("#service-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = payload(form);
    const id = data.id;
    data.durationMinutes = data.durationMinutes || null;
    data.active = data.active === "true";
    try {
      if (id) await api(`/api/admin/services/${id}`, { method: "PUT", body: JSON.stringify(data) });
      else await api("/api/admin/services", { method: "POST", body: JSON.stringify(data) });
      toast("Serviço salvo.");
      resetForm(form);
      await loadServices();
    } catch (error) { toast(error.message, true); }
  });
  $("#services-table").addEventListener("click", async (event) => {
    const edit = event.target.closest("[data-service-edit]");
    const deactivate = event.target.closest("[data-service-deactivate]");
    if (edit) fillServiceForm(Number(edit.dataset.serviceEdit));
    if (deactivate) {
      const accepted = await window.forjConfirm({
        title: "Desativar serviço?",
        message: "Este serviço deixará de aparecer para novos agendamentos. Os registros existentes serão mantidos.",
        confirmLabel: "Desativar serviço",
        tone: "danger"
      });
      if (!accepted) return;
      try { await api(`/api/admin/services/${deactivate.dataset.serviceDeactivate}`, { method: "DELETE", body: "{}" }); toast("Serviço desativado."); await loadServices(); }
      catch (error) { toast(error.message, true); }
    }
  });
  $("#service-form").addEventListener("reset", () => window.setTimeout(() => { $("#service-form [name=id]").value = ""; }, 0));

  $("#professional-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = payload(form);
    const id = data.id;
    data.active = data.active === "true";
    try {
      if (id) await api(`/api/admin/professionals/${id}`, { method: "PUT", body: JSON.stringify(data) });
      else await api("/api/admin/professionals", { method: "POST", body: JSON.stringify(data) });
      toast("Profissional salvo.");
      resetForm(form);
      await loadProfessionals();
    } catch (error) { toast(error.message, true); }
  });
  $("#professionals-table").addEventListener("click", async (event) => {
    const edit = event.target.closest("[data-prof-edit]");
    const deactivate = event.target.closest("[data-prof-deactivate]");
    if (edit) fillProfessionalForm(Number(edit.dataset.profEdit));
    if (deactivate) {
      const accepted = await window.forjConfirm({
        title: "Desativar profissional?",
        message: "A agenda não aceitará novos horários para este profissional. Os agendamentos existentes serão mantidos.",
        confirmLabel: "Desativar profissional",
        tone: "danger"
      });
      if (!accepted) return;
      try { await api(`/api/admin/professionals/${deactivate.dataset.profDeactivate}`, { method: "DELETE", body: "{}" }); toast("Profissional desativado."); await loadProfessionals(); }
      catch (error) { toast(error.message, true); }
    }
  });
  $("#professional-form").addEventListener("reset", () => window.setTimeout(() => { $("#professional-form [name=id]").value = ""; }, 0));

  $("#hours-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const hours = $$("#hours-rows .hour-row").map((row) => ({
      isOpen: row.querySelector("[data-is-open]").checked,
      open: row.querySelector("[data-open]").value,
      close: row.querySelector("[data-close]").value
    }));
    try { await api("/api/admin/hours", { method: "PUT", body: JSON.stringify({ hours }) }); toast("Expediente semanal atualizado."); }
    catch (error) { toast(error.message, true); }
  });

  $("#block-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = payload(form);
    data.professionalId = data.professionalId || null;
    try {
      await api("/api/admin/blocks", { method: "POST", body: JSON.stringify(data) });
      toast("Bloqueio criado.");
      resetForm(form);
      await loadBlocks();
    } catch (error) { toast(error.message, true); }
  });
  $("#blocks-table").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-block-delete]");
    if (!button) return;
    const accepted = await window.forjConfirm({
      title: "Remover bloqueio?",
      message: "Este intervalo voltará a ficar disponível na agenda do profissional.",
      confirmLabel: "Remover bloqueio",
      tone: "danger"
    });
    if (!accepted) return;
    try { await api(`/api/admin/blocks/${button.dataset.blockDelete}`, { method: "DELETE", body: "{}" }); toast("Bloqueio removido."); await loadBlocks(); }
    catch (error) { toast(error.message, true); }
  });

  $("#plan-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = payload(form);
    const id = data.id;
    data.includedServiceIds = $$('input[name="includedServiceIds"]:checked').map((input) => Number(input.value));
    data.usageLimit = data.usageLimit || null;
    data.active = data.active === "true";
    try {
      if (id) { data.id = Number(id); await api("/api/admin/plans", { method: "PUT", body: JSON.stringify(data) }); }
      else await api("/api/admin/plans", { method: "POST", body: JSON.stringify(data) });
      toast("Plano salvo.");
      resetForm(form);
      renderPlanServiceChecks();
      await loadPlans();
    } catch (error) { toast(error.message, true); }
  });
  $("#plans-table").addEventListener("click", (event) => {
    const button = event.target.closest("[data-plan-edit]");
    if (button) fillPlanForm(Number(button.dataset.planEdit));
  });
  $("#plan-form").addEventListener("reset", () => window.setTimeout(() => {
    $("#plan-form [name=id]").value = "";
    renderPlanServiceChecks();
  }, 0));

  $("#membership-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("/api/admin/memberships", { method: "POST", body: JSON.stringify(payload(event.currentTarget)) });
      toast("Mensalidade registrada.");
      resetForm(event.currentTarget);
      await Promise.all([loadMemberships(), loadPayments()]);
    } catch (error) { toast(error.message, true); }
  });
  $("#memberships-table").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-membership-status]");
    if (!button) return;
    try {
      await api(`/api/admin/memberships/${button.dataset.id}`, { method: "PATCH", body: JSON.stringify({ status: button.dataset.membershipStatus }) });
      toast("Status da mensalidade atualizado.");
      await loadMemberships();
    } catch (error) { toast(error.message, true); }
  });
  $("#payment-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    try {
      await api("/api/admin/payments", { method: "POST", body: JSON.stringify(payload(event.currentTarget)) });
      toast("Pagamento manual registrado.");
      resetForm(event.currentTarget);
      $("#payment-form [name=paidOn]").value = localDateValue();
      await loadPayments();
    } catch (error) { toast(error.message, true); }
  });

  $("#registration-requests-table").addEventListener("click", async (event) => {
    const approve = event.target.closest("[data-registration-approve]");
    const reject = event.target.closest("[data-registration-reject]");
    if (!approve && !reject) return;
    const id = Number((approve || reject).dataset.registrationApprove || (approve || reject).dataset.registrationReject);
    const accepted = await window.forjConfirm({
      title: approve ? "Aprovar cadastro?" : "Rejeitar cadastro?",
      message: approve
        ? "A conta será criada com classificação de barbeiro e poderá entrar no painel."
        : "A solicitação será removida e o usuário precisará enviar um novo registro.",
      confirmLabel: approve ? "Aprovar acesso" : "Rejeitar cadastro",
      tone: approve ? "safe" : "danger"
    });
    if (!accepted) return;
    try {
      if (approve) await api("/api/admin/registrations", { method: "POST", body: JSON.stringify({ requestId: id }) });
      else await api(`/api/admin/registrations/${id}`, { method: "DELETE", body: "{}" });
      toast(approve ? "Acesso de barbeiro aprovado." : "Solicitação rejeitada.");
      await loadAccounts();
    } catch (error) { toast(error.message, true); }
  });

  $("#admin-accounts-table").addEventListener("click", async (event) => {
    const button = event.target.closest("[data-account-delete]");
    if (!button) return;
    const accepted = await window.forjConfirm({
      title: "Excluir conta de barbeiro?",
      message: "O acesso será encerrado em todos os dispositivos e as credenciais serão inutilizadas. O histórico de atividades será preservado.",
      confirmLabel: "Excluir conta",
      tone: "danger"
    });
    if (!accepted) return;
    try {
      await api(`/api/admin/accounts/${button.dataset.accountDelete}`, { method: "DELETE", body: "{}" });
      toast("Conta excluída e sessões encerradas.");
      await loadAccounts();
    } catch (error) { toast(error.message, true); }
  });

  $("#ownership-transfer-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = payload(form);
    if (!data.targetAdminId || !data.currentPassword) return toast("Selecione o novo dono e informe sua senha.", true);
    const targetName = $("#ownership-target").selectedOptions[0]?.textContent || "a conta escolhida";
    const accepted = await window.forjConfirm({
      title: "Transferir a posse do painel?",
      message: `A conta ${targetName} será promovida a DONO. Sua conta atual será excluída, suas sessões serão encerradas e você perderá o acesso ao painel. Esta ação é irreversível.`,
      confirmLabel: "Transferir e excluir minha conta",
      tone: "danger"
    });
    if (!accepted) return;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api("/api/admin/ownership-transfer", { method: "POST", body: JSON.stringify(data) });
      form.reset();
      await initializeAuth();
      setAuthMessage("Posse transferida. Sua conta anterior foi excluída e você saiu do painel.", false);
    } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; }
  });

  $("#delete-own-account-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const accepted = await window.forjConfirm({
      title: "Excluir sua conta?",
      message: "Seu acesso de barbeiro será encerrado em todos os dispositivos. O histórico de atividades continuará preservado. Esta ação não pode ser desfeita.",
      confirmLabel: "Excluir minha conta",
      tone: "danger"
    });
    if (!accepted) return;
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await api("/api/admin/accounts/me", { method: "DELETE", body: JSON.stringify(payload(form)) });
      await initializeAuth();
      setAuthMessage("Sua conta foi excluída. Para voltar a acessar, será necessário solicitar um novo registro e aguardar aprovação.", false);
    } catch (error) { toast(error.message, true); }
    finally { button.disabled = false; }
  });
  $("#settings-form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const data = payload(event.currentTarget);
    try {
      const result = await api("/api/admin/settings", { method: "PATCH", body: JSON.stringify(data) });
      if (result.signedOut) {
        toast("Senha alterada. Entre novamente.");
        await initializeAuth();
      } else {
        state.admin.name = data.name;
        $("#user-name").textContent = data.name;
        $("#user-initials").textContent = data.name.trim().charAt(0).toUpperCase();
        toast("Configurações salvas.");
        event.currentTarget.elements.currentPassword.value = "";
      }
    } catch (error) { toast(error.message, true); }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDrawer();
  });
}

attachEvents();
initializeAuth();
