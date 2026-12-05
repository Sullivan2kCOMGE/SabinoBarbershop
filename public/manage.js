const $ = (selector) => document.querySelector(selector);
const token = new URLSearchParams(window.location.search).get("token");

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
  if (!response.ok) throw new Error(data.error || "Não foi possível consultar o agendamento.");
  return data;
}

function dateBR(value) {
  const date = new Date(value + "T16:00:00Z");
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Campo_Grande", weekday: "long", day: "numeric", month: "long"
  }).format(date).replace("-feira", "").replace(/^./, (letter) => letter.toUpperCase());
}

function timeBR(minutes) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

function showMessage(message, isError = false) {
  const element = $("#manage-message");
  element.textContent = message;
  element.hidden = !message;
  element.classList.toggle("is-error", isError);
}

function render(appointment) {
  const status = { pending: "Aguardando confirmação", confirmed: "Confirmado", completed: "Concluído", cancelled: "Cancelado", no_show: "Não compareceu" };
  $("#manage-id").textContent = `#${appointment.id}`;
  $("#manage-customer").textContent = appointment.customerName;
  $("#manage-service").textContent = appointment.service;
  $("#manage-professional").textContent = appointment.professional;
  $("#manage-date").textContent = dateBR(appointment.date);
  $("#manage-time").textContent = `${timeBR(appointment.startMinute)} às ${timeBR(appointment.endMinute)} (horário local da barbearia)`;
  $("#manage-status").textContent = status[appointment.status] || appointment.status;
  $("#manage-details").hidden = false;
  $("#manage-intro").textContent = appointment.canCancel
    ? "Confira os dados. Você pode cancelar por este link até o início do atendimento."
    : appointment.status === "cancelled"
      ? "Este agendamento já foi cancelado."
      : "Este agendamento não está mais disponível para cancelamento pelo link. Fale com a equipe se precisar de ajuda.";
  $("#cancel-booking").hidden = !appointment.canCancel;
  $("#cancel-booking").disabled = !appointment.canCancel;
}

async function load() {
  if (!token || !/^[A-Za-z0-9_-]{40,60}$/.test(token)) {
    $("#manage-intro").textContent = "O link está incompleto ou inválido. Confira a mensagem recebida da barbearia.";
    return;
  }
  try {
    const result = await api(`/api/bookings/manage?token=${encodeURIComponent(token)}`);
    render(result.appointment);
  } catch (error) {
    $("#manage-intro").textContent = error.message;
    $("#cancel-booking").hidden = true;
  }
}

$("#cancel-booking").addEventListener("click", async () => {
  const accepted = await window.forjConfirm({
    title: "Cancelar agendamento?",
    message: "O horário será liberado para outra pessoa. Deseja realmente cancelar esta reserva?",
    confirmLabel: "Cancelar agendamento",
    tone: "danger"
  });
  if (!accepted) return;
  const button = $("#cancel-booking");
  button.disabled = true;
  button.textContent = "Cancelando...";
  try {
    const result = await api("/api/bookings/cancel", { method: "POST", body: JSON.stringify({ token }) });
    showMessage(result.alreadyCancelled ? "Este agendamento já estava cancelado." : "Agendamento cancelado. O horário foi liberado na agenda.");
    await load();
  } catch (error) {
    showMessage(error.message, true);
    await load();
  } finally {
    button.textContent = "Cancelar agendamento";
  }
});

load();