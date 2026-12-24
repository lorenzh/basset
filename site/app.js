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
  const live = document.getElementById("live");
  if (live && location.hash === "#live") live.open = true;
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
  if (open) links.querySelector("a").focus();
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

const search = document.querySelector(".manual input");
if (search) {
  const chapters = [...document.querySelectorAll(".chapters section")];
  const links = [...document.querySelectorAll(".topics a")];
  const empty = document.querySelector(".chapters [role=status]");
  function filterTopics() {
    const query = search.value.toLowerCase().trim();
    chapters.forEach((section, i) => {
      const match = section.textContent.toLowerCase().includes(query);
      section.hidden = links[i].hidden = !match;
    });
    empty.hidden = chapters.some((section) => !section.hidden);
  }
  search.oninput = filterTopics;
  search.onkeydown = (event) => {
    if (event.key === "Enter") links.find((link) => !link.hidden)?.click();
  };
  window.addEventListener("hashchange", () => {
    const target = document.getElementById(location.hash.slice(1));
    if (target && chapters.includes(target) && target.hidden) {
      search.value = "";
      filterTopics();
      target.scrollIntoView();
    }
  });
  const currentTopic = () => {
    const current = chapters
      .filter((c) => !c.hidden && c.getBoundingClientRect().top < 120)
      .at(-1);
    links.forEach((link, i) => {
      if (chapters[i] === current)
        link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };
  window.addEventListener("scroll", currentTopic, { passive: true });
  search.addEventListener("input", currentTopic);
  currentTopic();
}
