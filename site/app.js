const notice = document.querySelector("#notice");
let timer;
const modes = document.querySelector(".modes");
for (const button of modes?.querySelectorAll("button") ?? []) {
  button.onclick = () => {
    for (const b of modes.querySelectorAll("button"))
      b.setAttribute("aria-pressed", String(b === button));
    for (const plan of document.querySelectorAll("[data-plan]"))
      plan.hidden = !["retry", button.dataset.mode].includes(plan.dataset.plan);
  };
}
function revealLive() {
  if (location.hash === "#live") document.getElementById("live").open = true;
}
window.addEventListener("hashchange", revealLive);
revealLive();
for (const button of document.querySelectorAll("[data-scope]")) {
  button.onclick = () => {
    modes.hidden = button.dataset.scope === "failed";
    for (const b of document.querySelectorAll("[data-scope]"))
      b.setAttribute("aria-pressed", String(b === button));
    for (const panel of document.querySelectorAll(".view"))
      panel.hidden = panel.dataset.id !== button.dataset.scope;
  };
}
for (const button of document.querySelectorAll(".copy")) {
  button.onclick = async () => {
    const code = button.nextElementSibling.querySelector("code");
    try {
      await navigator.clipboard.writeText(code.textContent);
      notice.textContent = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      notice.textContent = "Selected – copy the text";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (notice.textContent = ""), 2100);
  };
}
const menu = document.querySelector("#menu");
const links = document.querySelector("#links");
function show(open) {
  links.classList.toggle("open", open);
  menu.setAttribute("aria-expanded", String(open));
}
menu.onclick = () => show(!links.classList.contains("open"));
document.addEventListener("click", (e) => {
  if (!menu.contains(e.target)) show(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && links.classList.contains("open")) {
    show(false);
    menu.focus();
  }
});

const trials = document.querySelectorAll(".trial");
function selectTrial(selected) {
  for (const trial of trials) {
    trial.setAttribute("aria-pressed", String(trial === selected));
    document.getElementById(trial.getAttribute("aria-controls")).hidden =
      trial !== selected;
  }
}
for (const trial of trials) trial.onclick = () => selectTrial(trial);
selectTrial(trials[0]);
