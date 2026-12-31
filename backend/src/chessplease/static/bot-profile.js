const el = id => document.getElementById(id);
const levels = { new: 200, under800: 500, "800-1199": 1000, "1200-1599": 1400, "1600-1999": 1800, "2000+": 2000 };
const platforms = { chesscom: "Chess.com", lichess: "Lichess" };

export function connectBotProfile(request, setLevel) {
  const welcome = el("coach-welcome");
  const form = el("coach-questions");
  const platform = el("coach-platform");
  const name = el("coach-username");
  const mode = el("coach-mode");
  const range = form.elements.rating_range;
  const status = form.querySelector("p[role=status]");
  const edit = el("edit-coaching");
  const source = el("bot-source");
  let settings, linked, asked, visit = 0, lookup = 0;
  let profile;

  function choosePlatform() {
    const linking = Boolean(platforms[platform.value]);
    el("coach-fields").hidden = !linking;
    name.required = linking;
    name.disabled = !linking;
    range.disabled = Boolean(linked || platform.value !== "skip");
    el("coach-range").hidden = range.disabled;
    const modes = platform.value === "chesscom" ? ["rapid", "blitz", "bullet", "daily"]
      : ["rapid", "blitz", "bullet", "classical", "ultrabullet", "daily"];
    mode.replaceChildren(...modes.map(key => new Option(key, key)));
  }
  platform.onchange = choosePlatform;

  function openQuestions() {
    form.reset();
    status.textContent = "";
    platform.disabled = Boolean(linked);
    if (!linked && profile) platform.value = "skip";
    el("coach-link").hidden = Boolean(linked);
    el("coach-linked").textContent = linked ? "Using " + linked + ". Change the link in Settings." : "";
    if (profile) {
      form.elements.play_style.value = profile.play_style;
      if (!linked) range.value = profile.rating_range;
    }
    choosePlatform();
    welcome.showModal();
  }

  function describeProfile(rating) {
    const label = (input, value) => [...input.options].find(item => item.value === value)?.textContent;
    const strength = linked ? linked + (rating ? " " + rating : "") : label(range, profile?.rating_range);
    const style = label(form.elements.play_style, profile?.play_style);
    el("coach-profile-summary").textContent = [strength, style].filter(Boolean).join(" · ") || "Set your rating and playing style";
  }

  async function recommend() {
    describeProfile();
    const token = ++lookup;
    const fallback = levels[profile?.rating_range] || 200;
    if (!linked) {
      setLevel(fallback);
      source.textContent = profile ? "Starting level based on your rating range." : "";
      return;
    }
    source.textContent = "Checking " + linked + "…";
    const result = await request("preferred-rating").catch(() => null);
    if (token !== lookup) return;
    describeProfile(result?.rating);
    setLevel(result?.rating || fallback);
    source.textContent = result?.rating ? linked + " · " + result.rating +
      " · nearest available starting level" : linked + " · Rating unavailable. Choose any level.";
  }

  document.addEventListener("chessplease-player-settings", ({ detail }) => {
    settings = detail;
    profile = detail?.coaching;
    edit.hidden = !detail;
    if (!detail) {
      visit++;
      asked = false;
      welcome.close();
    }
    const user = detail?.[detail.platform + "_username"];
    linked = user && platforms[detail.platform] + " · " + user + " · " + (detail.review_mode || "rapid");
    recommend();
    if (detail && !profile && !asked) {
      asked = true;
      openQuestions();
    }
  });

  edit.onclick = openQuestions;
  el("coach-later").onclick = () => welcome.close();
  form.onsubmit = async event => {
    event.preventDefault();
    const token = visit;
    const button = form.querySelector("[type=submit]");
    const choice = { play_style: form.elements.play_style.value, rating_range: range.disabled ? "linked" : range.value };
    button.disabled = true;
    status.textContent = "Saving…";
    try {
      if (!linked && platforms[platform.value]) {
        const saved = await request("settings", {
          platform: platform.value, [platform.value + "_username"]: name.value.trim(),
          review_mode: mode.value, training_modes: settings.training_modes,
        });
        if (token !== visit) return;
        document.dispatchEvent(new CustomEvent("chessplease-linked", { detail: saved }));
      }
      const saved = await request("coaching-preferences", choice);
      if (token !== visit) return;
      profile = saved;
      recommend();
      welcome.close();
    } catch (error) {
      if (token === visit) status.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  };
  return () => profile?.play_style || "learning";
}
