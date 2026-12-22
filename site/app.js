const de = document.documentElement.lang === "de";
const notice = document.querySelector("#notice");
let timer;
for (const button of document.querySelectorAll("[data-scope]")) {
  button.onclick = () => {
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
      notice.textContent = de ? "Kopiert" : "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(code);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
      notice.textContent = de
        ? "Markiert – bitte kopieren"
        : "Selected – copy the text";
    }
    clearTimeout(timer);
    timer = setTimeout(() => (notice.textContent = ""), 2100);
  };
}
document.querySelector(".lang").onclick = (e) => {
  e.currentTarget.hash = location.hash;
};
