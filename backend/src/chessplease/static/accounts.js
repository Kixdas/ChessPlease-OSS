import { connectCoach } from "./coach-play.js?v=course2";
import { connectAccountSettings } from "./account-settings.js?v=studio1";

const controls = document.querySelector("#account-controls");
const signin = document.querySelector("#account-signin");
const signup = document.querySelector("#account-signup");
const signout = document.querySelector("#account-signout");
const username = document.querySelector("#account-username");
const dialog = document.querySelector("#account-dialog");
const signupPolicyForm = document.querySelector("#signup-policy-form");
const policyDialog = document.querySelector("#account-policy-dialog");
const existingPolicyForm = document.querySelector("#existing-policy-form");
const policyStatus = document.querySelector("#account-policy-status");
let policyVersion;
let signupPolicy;
let pendingAccount;
const signinForm = document.querySelector("#account-signin-form");
const signupForm = document.querySelector("#account-signup-form");
const forgotButton = document.querySelector("#account-forgot-password");
const forgotForm = document.querySelector("#account-forgot-form");
const resetForm = document.querySelector("#account-reset-form");
const titles = new Map([
  [signinForm, "Sign in"], [signupPolicyForm, "Before you create an account"], [signupForm, "Create account"],
  [forgotForm, "Forgot password?"], [resetForm, "Reset password"],
]);
let resetToken;
const status = document.querySelector("#account-status");
const headerStatus = document.querySelector("#account-header-status");

async function accountRequest(action, fields) {
  const options = fields === undefined ? { headers: { "X-ChessPlease-Account": "1" } } : {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ChessPlease-Account": "1" },
    body: JSON.stringify(fields),
  };
  const response = await fetch("/api/accounts/" + action, { ...options, cache: "no-store" });
  const result = response.headers.get("Content-Type")?.includes("application/json")
    ? await response.json() : null;
  if (!response.ok || !result) {
    const detail = typeof result?.detail === "string" ? result.detail : null;
    throw new Error(detail || "ChessPlease couldn’t reach the account service. Try again in a moment.");
  }
  return result;
}

function showAccount(name) {
  document.querySelector("#account-name").textContent = name ?? "";
  username.hidden = !name;
  if (signout.closest("#account-controls")) signout.hidden = !name;
  const home = document.querySelector("#account-home");
  if (home) home.hidden = !name;
  signin.hidden = signup.hidden = Boolean(name);
  document.querySelector("#dashboard-player")?.replaceChildren(name || "Your training");
  document.dispatchEvent(new CustomEvent("chessplease-account", { detail: name }));
}

function showForm(form) {
  for (const candidate of titles.keys()) candidate.hidden = candidate !== form;
  document.querySelector("#account-title").textContent = titles.get(form);
  status.textContent = "";
  status.classList.remove("error");
  if (!dialog.open) dialog.showModal();
  form.querySelector("select, input").focus();
}

function bindForm(form, action, complete) {
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const submit = form.querySelector('button[type="submit"]');
    if (submit.disabled) return;
    submit.disabled = true;
    status.textContent = "";
    status.classList.remove("error");
    try {
      const fields = Object.fromEntries(new FormData(form));
      const confirmPassword = form.querySelector("[data-confirm-password]");
      if (confirmPassword && fields.password !== confirmPassword.value) {
        confirmPassword.focus();
        throw new Error("Passwords don’t match. Re-enter your password to confirm it.");
      }
      if (form === resetForm) fields.token = resetToken;
      if (form === signupForm) Object.assign(fields, signupPolicy);
      const result = await accountRequest(action, fields);
      await complete(result);
    } catch (error) {
      if (dialog.open && !form.hidden) {
        status.classList.add("error");
        status.textContent = error.message || "The account request failed.";
      }
    } finally {
      submit.disabled = false;
    }
  });
}

signin.addEventListener("click", () => showForm(signinForm));
signup.addEventListener("click", () => showForm(signupPolicyForm));
forgotButton.addEventListener("click", () => showForm(forgotForm));
document.querySelector("#account-back-to-signin").addEventListener("click", () => showForm(signinForm));
document.querySelector("#account-switch-to-signin").addEventListener("click", () => showForm(signinForm));
document.querySelector("#account-switch-to-signup").addEventListener("click", () => showForm(signupPolicyForm));

function policyFields(form) {
  return {
    age_band: form.elements.age_band.value,
    accepted: form.elements.accepted.checked,
    policy_version: policyVersion,
  };
}

for (const form of [signupPolicyForm, existingPolicyForm]) {
  form.elements.age_band.addEventListener("change", () => {
    const under13 = form.elements.age_band.value === "under13";
    form.elements.accepted.required = !under13;
    form.elements.accepted.closest("label").hidden = under13;
    if (form === signupPolicyForm) {
      status.textContent = under13 ? "ChessPlease accounts are available for ages 13 and up." : "";
      form.querySelector("button[type=submit]").disabled = under13;
    }
  });
}

signupPolicyForm.addEventListener("submit", event => {
  event.preventDefault();
  signupPolicy = policyFields(signupPolicyForm);
  if (signupPolicy.age_band !== "under13" && signupPolicy.accepted) showForm(signupForm);
});

function requirePolicy(session) {
  pendingAccount = session.username;
  const restricted = session.account_setup === "restricted";
  existingPolicyForm.hidden = restricted;
  policyStatus.textContent = restricted ? "ChessPlease accounts are available for ages 13 and up. Contact us if you need help with this account." : "";
  if (!policyDialog.open) policyDialog.showModal();
}

policyDialog.addEventListener("cancel", event => event.preventDefault());
existingPolicyForm.addEventListener("submit", async event => {
  event.preventDefault();
  const button = existingPolicyForm.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    const result = await accountRequest("policy", policyFields(existingPolicyForm));
    if (result.account_setup === "restricted") {
      requirePolicy({ ...result, username: pendingAccount });
      return;
    }
    policyDialog.close();
    showAccount(pendingAccount);
    pendingAccount = null;
  } catch (error) {
    policyStatus.textContent = error.message;
  } finally {
    button.disabled = false;
  }
});

document.querySelector("#account-policy-signout").addEventListener("click", () => signout.click());


dialog.addEventListener("close", () => {
  for (const form of titles.keys()) form.reset();
  signupPolicyForm.elements.age_band.dispatchEvent(new Event("change"));
  signupPolicy = null;
});
bindForm(forgotForm, "password-reset/request", () => {
  status.textContent = "If an account uses that email, you’ll receive a reset link.";
});
bindForm(resetForm, "password-reset/complete", () => {
  resetToken = null;
  resetForm.reset();
  showAccount(null);
  showForm(signinForm);
  status.textContent = "Password reset. Sign in with your new password.";
});
async function completeSignIn(result) {
  const session = await accountRequest("session");
  if (session.username !== result.username) {
    throw new Error("Your session didn’t start. Check that cookies are allowed for this site and sign in again.");
  }
  dialog.close();
  if (location.pathname === "/") {
    location.assign("/home");
  } else if (session.account_setup !== "ready") {
    requirePolicy(session);
  } else {
    showAccount(session.username);
    username.focus();
  }
}

bindForm(signupForm, "signup", async result => {
  const session = await accountRequest("session");
  if (session.username === result.username) {
    location.assign("/home");
    return;
  }
  showForm(signinForm);
  signinForm.elements.identifier.value = result.username;
  status.textContent = "Account created. Sign in to continue.";
});
bindForm(signinForm, "signin", completeSignIn);

signout.addEventListener("click", async () => {
  signout.disabled = true;
  headerStatus.textContent = "";
  try {
    await accountRequest("signout", {});
    policyDialog.close();
    pendingAccount = null;
    showAccount(null);
    if (["/home", "/settings"].includes(location.pathname)) location.replace("/");
    else signin.focus();
  } catch (error) {
    const message = error.message || "Could not sign out.";
    headerStatus.textContent = message;
    if (policyDialog.open) policyStatus.textContent = message;
  } finally {
    signout.disabled = false;
  }
});

function openResetLink() {
  const token = /^#reset-password=([A-Za-z0-9_-]{43})$/.exec(location.hash)?.[1];
  if (!token || controls.hidden) return;
  resetToken = token;
  history.replaceState(null, "", location.pathname + location.search);
  showForm(resetForm);
}

window.addEventListener("hashchange", openResetLink);
if (document.querySelector("#account-settings-form")) connectAccountSettings(accountRequest);
if (document.querySelector("#coach-welcome")) connectCoach(accountRequest);

accountRequest("session").then(result => {
  if (!result.enabled) return;
  policyVersion = result.policy_version;
  controls.hidden = false;
  if (result.username && result.account_setup !== "ready") requirePolicy(result);
  else showAccount(result.username);
  forgotButton.hidden = !result.password_reset;
  openResetLink();
}).catch(error => {
  controls.hidden = false;
  signin.hidden = signup.hidden = true;
  headerStatus.textContent = error.message || "Account service is temporarily unavailable.";
});
