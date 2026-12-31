const modes = [
  ["ultrabullet", "Ultra Bullet"], ["bullet", "Bullet"], ["blitz", "Blitz"],
  ["rapid", "Rapid"], ["classical", "Classical"], ["daily", "Daily / Correspondence"],
];

export function connectAccountSettings(request) {
  const page = document.querySelector("#account-settings");
  const form = document.querySelector("#account-settings-form");
  const title = document.querySelector("#account-settings-title");
  const status = document.querySelector("#account-settings-status");
  const { platform, chesscom_username: chesscom, lichess_username: lichess, review_mode: review } = form.elements;
  const hint = document.querySelector("#profile-chesscom-hint");
  const submit = form.querySelector("button[type=submit]");
  const training = document.querySelector("#profile-training-modes");
  let owner;
  let current;
  let revision = 0;
  let section = "chess";
  let personal;
  let personalLoad;
  const personalForm = document.querySelector("#personal-settings-form");
  const credentials = document.querySelector("#personal-credentials");
  const emailForm = document.querySelector("#personal-email-form");
  const passwordForm = document.querySelector("#personal-password-form");
  const editors = new Map([
    [emailForm, document.querySelector("#edit-personal-email")],
    [passwordForm, document.querySelector("#edit-personal-password")],
  ]);
  const chessTab = document.querySelector("#settings-chess");
  const personalTab = document.querySelector("#settings-personal");

  function showName(name) {
    document.querySelector("#dashboard-player").textContent = name || owner || "Your training";
  }

  function fillPersonal() {
    personalForm.hidden = section !== "personal" || !personal;
    credentials.hidden = personalForm.hidden;
    for (const [editor, toggle] of editors) {
      editor.reset();
      editor.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    }
    if (personalForm.hidden) return;
    personalForm.reset();
    personalForm.elements.display_name.value = personal.display_name;
    document.querySelector("#personal-email-display").textContent = personal.email;
    document.querySelector("#personal-email-current").value = personal.email;
  }

  async function loadPersonal(visit) {
    try {
      const profile = await request("personal");
      if (visit !== revision) return;
      personal = profile;
      showName(profile.display_name);
      if (section === "personal") {
        fillPersonal();
        status.textContent = "";
      }
    } catch (error) {
      if (visit === revision && section === "personal") status.textContent = error.message;
    } finally {
      if (visit === revision) personalLoad = undefined;
    }
  }

  function selectSection(next) {
    section = next;
    title.textContent = section === "board" ? "Board settings" : "Account settings";
    document.querySelector("#account-board").hidden = section !== "board";
    document.querySelector("#settings-appearance").setAttribute("aria-pressed", String(section === "board"));
    chessTab.setAttribute("aria-pressed", String(section === "chess"));
    personalTab.setAttribute("aria-pressed", String(section === "personal"));
    form.hidden = section !== "chess" || !current;
    fillPersonal();
    status.textContent = "";
    if (section === "personal" && !personal) {
      status.textContent = "Loading personal settings…";
      personalLoad ??= loadPersonal(revision);
    }
  }
  document.querySelector("#settings-appearance").onclick = () => selectSection("board");
  chessTab.addEventListener("click", () => selectSection("chess"));
  personalTab.addEventListener("click", () => selectSection("personal"));

  for (const [editor, toggle] of editors) {
    toggle.addEventListener("click", () => {
      const open = editor.hidden;
      fillPersonal();
      editor.hidden = !open;
      toggle.setAttribute("aria-expanded", String(open));
      if (open) editor.querySelector("input:not([readonly])").focus();
    });
  }

  for (const editor of [personalForm, emailForm, passwordForm]) {
    editor.addEventListener("submit", async event => {
      event.preventDefault();
      const fields = Object.fromEntries(new FormData(editor));
      if (editor === passwordForm && fields.new_password !== document.querySelector("#personal-confirm").value) {
        status.textContent = "New passwords don’t match.";
        return;
      }
      const visit = revision;
      const button = editor.querySelector("button[type=submit]");
      button.disabled = true;
      status.textContent = "Saving…";
      try {
        const profile = await request("personal", fields);
        if (visit !== revision) return;
        personal = profile;
        showName(profile.display_name);
        fillPersonal();
        if (section === "personal") status.textContent = "Personal settings saved.";
      } catch (error) {
        if (visit === revision && section === "personal") status.textContent = error.message;
      } finally {
        button.disabled = false;
      }
    });
  }

  for (const [key, label] of modes) {
    review.add(new Option(label, key));
    const choice = document.createElement("label");
    const field = document.createElement("input");
    field.type = "checkbox";
    field.name = "training_modes";
    field.value = key;
    choice.append(field, " " + label);
    training.append(choice);
  }

  function publish() {
    document.dispatchEvent(new CustomEvent("chessplease-player-settings", { detail: current }));
  }

  function requiredUsername() {
    platform.options[0].disabled = Boolean(current?.platform);
    review.required = Boolean(platform.value);
    chesscom.required = platform.value === "chesscom";
    lichess.required = platform.value === "lichess";
  }

  function fill() {
    form.hidden = section !== "chess" || !current;
    if (!current) return;
    title.textContent = section === "board" ? "Board settings" : "Account settings";
    platform.value = current.platform || "";
    chesscom.value = current.chesscom_username || "";
    chesscom.readOnly = Boolean(current.chesscom_corrections);
    hint.textContent = chesscom.readOnly ? "Your one Chess.com username correction has been used."
      : "One username correction is allowed after linking.";
    lichess.value = current.lichess_username || "";
    review.value = current.review_mode || "";
    for (const field of training.querySelectorAll("input")) {
      field.checked = current.training_modes.includes(field.value);
    }
    requiredUsername();
  }

  async function load(visit) {
    try {
      const settings = await request("settings");
      if (visit !== revision) return;
      current = settings;
      publish();
      fill();
      if (section === "chess") status.textContent = "";
    } catch (error) {
      if (visit === revision && section === "chess") status.textContent = error.message;
    }
  }

  document.addEventListener("chessplease-account", event => {
    owner = event.detail;
    current = null;
    personal = personalLoad = undefined;
    const visit = ++revision;
    publish();
    selectSection("chess");
    if (owner) {
      if (!page.hidden) status.textContent = "Loading account settings…";
      load(visit);
      personalLoad = loadPersonal(visit);
    }
  });

  document.addEventListener("chessplease-linked", event => {
    current = event.detail;
    fill();
    publish();
  });

  platform.addEventListener("change", requiredUsername);

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    if (!platform.value) {
      document.querySelector("#edit-coaching").click();
      return;
    }
    const data = new FormData(form);
    const newChesscom = chesscom.value.trim();
    if (newChesscom && current?.chesscom_username &&
        newChesscom.toLowerCase() !== current.chesscom_username.toLowerCase() &&
        !window.confirm("Use your one Chess.com username correction?")) return;
    const visit = revision;
    submit.disabled = true;
    status.textContent = "Saving…";
    try {
      const settings = await request("settings", {
        platform: platform.value,
        chesscom_username: newChesscom || null,
        lichess_username: lichess.value.trim() || null,
        review_mode: review.value,
        training_modes: data.getAll("training_modes"),
      });
      if (visit !== revision) return;
      current = settings;
      publish();
      fill();
      status.textContent = "Preferences saved.";
    } catch (error) {
      if (visit === revision) status.textContent = error.message;
    } finally {
      submit.disabled = false;
    }
  });
}
