// The page stays readable without JavaScript. Enhance only local controls.
for (const group of document.querySelectorAll("[data-choices]")) {
  const tabs = group.querySelector(".choices");
  const controls = tabs.querySelectorAll("button");
  const title = group.querySelector("[role=status]");
  function select(button) {
    for (const control of controls) {
      const current = control === button;
      control.setAttribute("aria-pressed", String(current));
      const panel = document.getElementById(control.getAttribute("aria-controls"));
      panel.hidden = !current;
      if (current) title.textContent = panel.querySelector(".counts").innerText;
    }
  }
  for (const control of controls) control.onclick = () => select(control);
  tabs.hidden = false;
  select(controls[0]);
}

for (const box of document.querySelectorAll(".snippet")) {
  const button = box.querySelector("button");
  const code = box.querySelector("code");
  const status = box.querySelector("[role=status]");
  button.hidden = false;
  button.onclick = async () => {
    try {
      await navigator.clipboard.writeText(code.textContent);
      status.textContent = "Copied";
    } catch {
      const selection = getSelection();
      selection.selectAllChildren(code);
      status.textContent = "Text selected. Copy it now.";
    }
  };
}
