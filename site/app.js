const all = (selector) => [...document.querySelectorAll(selector)];
const get = (selector) => document.querySelector(selector);

// These controls need this script, so they are hidden without it.
const options = all(".options button");
function start(selected) {
  options.forEach((b, i) =>
    b.setAttribute("aria-pressed", String(i === selected)),
  );
  all(".command").forEach((section, i) => (section.hidden = i !== selected));
}
if (options.length) {
  get(".options").hidden = false;
  options.forEach((b, i) => (b.onclick = () => start(i)));
  start(0);
}

const menu = get("#menu");
const links = get("#links");
function show(open) {
  links.classList.toggle("open", open);
  if (open) links.querySelector("a").focus();
  menu.setAttribute("aria-expanded", String(open));
}
document.addEventListener("click", (e) =>
  show(menu.contains(e.target) && !links.classList.contains("open")),
);
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && links.classList.contains("open")) {
    show(false);
    menu.focus();
  }
});

let timer;
for (const button of all(".copy")) {
  button.onclick = async () => {
    const source = button.closest(".code").querySelector("code");
    const status = get("#status");
    try {
      await navigator.clipboard.writeText(source.textContent);
      status.textContent = "Copied!";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      status.textContent = "Selected. Copy manually.";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (status.textContent = ""), 2000);
  };
}

const topics = all(".topics a");
if (topics.length) {
  const chapters = topics.map((link) => get(link.hash));
  const mark = () => {
    const current = chapters
      .filter((chapter) => chapter.getBoundingClientRect().top < 160)
      .at(-1);
    topics.forEach((link, i) => {
      if (chapters[i] === current)
        link.setAttribute("aria-current", "location");
      else link.removeAttribute("aria-current");
    });
  };
  window.addEventListener("scroll", mark, { passive: true });
  mark();
}
document.body.classList.add("ready");
