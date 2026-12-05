(() => {
  window.forjConfirm = function ({ title, message, confirmLabel = "Confirmar", cancelLabel = "Voltar", tone = "danger" } = {}) {
    return new Promise((resolve) => {
      const dialog = document.createElement("dialog");
      dialog.className = "forj-confirm-dialog";
      dialog.setAttribute("aria-labelledby", "forj-confirm-title");
      const panel = document.createElement("section");
      panel.className = "forj-confirm-panel";
      const heading = document.createElement("h2");
      heading.id = "forj-confirm-title";
      heading.textContent = title || "Confirmar ação";
      const description = document.createElement("p");
      description.textContent = message || "Deseja continuar?";
      const actions = document.createElement("div");
      actions.className = "forj-confirm-actions";
      const cancel = document.createElement("button");
      cancel.type = "button";
      cancel.className = "forj-confirm-cancel";
      cancel.textContent = cancelLabel;
      const accept = document.createElement("button");
      accept.type = "button";
      accept.className = "forj-confirm-accept" + (tone === "danger" ? " is-danger" : "");
      accept.textContent = confirmLabel;
      actions.append(cancel, accept);
      panel.append(heading, description, actions);
      dialog.append(panel);
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        dialog.close();
        dialog.remove();
        resolve(value);
      };
      cancel.addEventListener("click", () => finish(false));
      accept.addEventListener("click", () => finish(true));
      dialog.addEventListener("cancel", (event) => { event.preventDefault(); finish(false); });
      dialog.addEventListener("click", (event) => { if (event.target === dialog) finish(false); });
      document.body.append(dialog);
      dialog.showModal();
      accept.focus();
    });
  };
})();