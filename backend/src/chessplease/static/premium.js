const prices = document.querySelectorAll("[data-month]");
document.querySelector(".period").addEventListener("change", event => {
  const period = event.target.value;
  for (const amount of prices) {
    amount.textContent = "$" + amount.dataset[period];
    amount.nextElementSibling.textContent = period === "year" ? "per year" : "per month";
  }
});

if ("IntersectionObserver" in window && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
  const entrance = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entrance.unobserve(entry.target);
      entry.target.animate([
        { opacity: .45, transform: "translateY(22px)" },
        { opacity: 1, transform: "translateY(0)" },
      ], { duration: 520, easing: "cubic-bezier(.2,.7,.25,1)" });
    }
  }, { threshold: .22 });
  document.querySelectorAll(".plan").forEach(plan => entrance.observe(plan));
}
