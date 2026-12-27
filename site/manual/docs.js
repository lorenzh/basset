// Progressive enhancement only. Links, chapter text and tables also work offline without scripts.
(() => {
  const byId = (id) => document.getElementById(id);
  const all = (selector, root = document) =>
    Array.from(root.querySelectorAll(selector));
  const root = document.documentElement;
  const single = document.body.dataset.format === "single";
  const chapters = all(".chapter");
  const pages = window.bassetIndex;
  const version = byId("release-picker");
  const rail = byId("rail");
  const menu = byId("chapters");
  const drawer = byId("drawer");
  const opener = byId("open-menu");
  const finder = byId("finder");
  const launcher = byId("search-launch");
  const input = finder.querySelector("input");
  const results = byId("results");
  const announce = byId("announce");
  const theme = byId("theme");
  const chosen = matchMedia("(prefers-color-scheme: dark)");
  const narrow = matchMedia("(max-width: 1000px)");

  function applyTheme(mode) {
    root.dataset.theme = mode;
    theme.title = mode === "dark" ? "Use light theme" : "Use dark theme";
    theme.setAttribute("aria-label", theme.title);
  }
  applyTheme(root.dataset.theme ?? (chosen.matches ? "dark" : "light"));
  theme.addEventListener("click", () => {
    applyTheme(root.dataset.theme === "dark" ? "light" : "dark");
    try {
      localStorage.setItem("basset-color", root.dataset.theme);
    } catch {}
  });
  document.addEventListener("click", (e) => {
    if (!version.contains(e.target)) version.open = false;
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && version.open) {
      version.open = false;
      version.querySelector("summary").focus();
    }
  });
  launcher.querySelector("kbd").textContent = /Mac|iPhone|iPad/.test(
    navigator.platform,
  )
    ? "⌘ K"
    : "Ctrl K";
  const resize = () => {
    root.style.setProperty(
      "--dock-measured",
      document.querySelector("header").offsetHeight + "px",
    );
    if (!narrow.matches && drawer.open) drawer.close();
  };
  new ResizeObserver(resize).observe(document.querySelector("header"));
  narrow.addEventListener("change", resize);

  function centerLink(container, link) {
    const box = link.getBoundingClientRect(),
      area = container.getBoundingClientRect();
    if (box.top < area.top + 36 || box.bottom > area.bottom - 12)
      container.scrollTop += box.top - area.top - area.height * 0.36;
  }
  opener.addEventListener("click", () => {
    drawer.append(menu);
    drawer.showModal();
    opener.setAttribute("aria-expanded", "true");
    const link = menu.querySelector('[aria-current="page"]');
    link.closest("details").open = true;
    link.focus({ preventScroll: true });
    centerLink(drawer, link);
  });
  drawer.addEventListener("close", () => {
    rail.append(menu);
    opener.setAttribute("aria-expanded", "false");
  });
  for (const dialog of [drawer, finder]) {
    dialog.querySelector("button").onclick = () => dialog.close();
    dialog.addEventListener("click", (e) => {
      const r = dialog.getBoundingClientRect();
      if (
        e.target === dialog &&
        (e.clientX < r.left ||
          e.clientX > r.right ||
          e.clientY < r.top ||
          e.clientY > r.bottom)
      )
        dialog.close();
    });
  }

  let outline = [];
  const idFromHash = (hash) => {
    try {
      return decodeURIComponent(hash.slice(1));
    } catch {
      return "";
    }
  };
  function locate() {
    const limit = document.querySelector("header").offsetHeight + 70;
    const here =
      outline
        .filter((x) => x.target.getBoundingClientRect().top <= limit)
        .at(-1) ?? outline[0];
    for (const entry of outline) {
      for (const link of entry.links) {
        if (here === entry) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      }
    }
  }
  function showChapter(initial = false) {
    const hit = byId(idFromHash(location.hash));
    if (hit?.matches(".old")) {
      location.replace(hit.href);
      return;
    }
    const current = hit?.closest(".chapter") ?? chapters[0];
    const slug = current.dataset.slug;
    if (!initial && single && hit && !hit.closest(".chapter") && location.hash)
      return;
    for (const chapter of chapters) chapter.hidden = chapter !== current;
    for (const link of all("a[data-page]", menu)) {
      if (link.dataset.page === slug) {
        link.setAttribute("aria-current", "page");
        link.closest("details").open = true;
        centerLink(rail, link);
      } else link.removeAttribute("aria-current");
    }
    const title = current.querySelector("h1");
    document.title = title.textContent + " · Basset Docs";
    const links = all(".outline nav a,.outline-small a", current);
    outline = Array.from(new Set(links.map((a) => a.hash))).map((hash) => ({
      target: byId(idFromHash(hash)),
      links: links.filter((a) => a.hash === hash),
    }));
    const jump = hit?.closest(".chapter") ? hit : title;
    if (jump.closest("details")) jump.closest("details").open = true;
    if (!initial || hit) {
      jump.tabIndex = -1;
      jump.focus({ preventScroll: true });
      if (jump === title || jump === current) window.scrollTo(0, 0);
      else jump.scrollIntoView({ block: "start", inline: "nearest" });
    }
    locate();
  }
  addEventListener("hashchange", () => showChapter());
  let pending = false;
  addEventListener(
    "scroll",
    () => {
      if (!pending) {
        pending = true;
        requestAnimationFrame(() => {
          pending = false;
          locate();
        });
      }
    },
    { passive: true },
  );
  document.addEventListener("click", (e) => {
    const link = e.target.closest("a[href]");
    if (
      !link ||
      e.defaultPrevented ||
      e.metaKey ||
      e.ctrlKey ||
      e.altKey ||
      e.shiftKey
    )
      return;
    if (drawer.open) drawer.close();
    if (finder.open) finder.close();
    if (link.closest(".outline-small")) link.closest("details").open = false;
    if (link.closest("#release-picker")) version.open = false;
    if (link.hash && link.href === location.href) {
      e.preventDefault();
      showChapter();
    }
  });

  // Preserve punctuation in flags and property paths. Accept both array spellings.
  const norm = (value) => value.toLowerCase().replaceAll("[]", "");
  const entries = [];
  for (const p of pages) {
    for (const [id, title, body, section] of p.parts) {
      const label = title === p.title ? p.title : p.title + " · " + title;
      entries.push({
        page: p,
        section,
        id,
        title,
        body,
        label,
        needle: norm([p.group, section, label, body].join(" ")),
      });
    }
  }
  function address(item) {
    const { slug } = item.page;
    if (single) return "#" + slug + (item.id ? "--" + item.id : "");
    return (
      document.body.dataset.base +
      "docs/" +
      (slug === "introduction" ? "" : slug + "/") +
      "index.html" +
      (item.id ? "#" + item.id : "")
    );
  }
  function score(entry, q, raw) {
    const title = norm(entry.title);
    if (entry.title === raw) return 0;
    if (title === q) return 1;
    if (entry.label === raw) return 2;
    if (title.startsWith(q)) return 3;
    if (title.includes(q)) return 4;
    if (entry.body.includes(raw)) return 5;
    if (norm(entry.body).includes(q)) return 6;
    if (norm(entry.label).includes(q)) return 7;
    return 8;
  }
  function excerpt(el, text, part) {
    const index = text.toLowerCase().indexOf(part);
    const from = Math.max(0, index - 33),
      to = Math.min(text.length, from + 140);
    if (from) el.append("…");
    if (index >= 0 && part) {
      el.append(text.slice(from, index));
      const mark = document.createElement("mark");
      mark.textContent = text.slice(index, index + part.length);
      el.append(
        mark,
        text.slice(index + part.length, Math.max(to, index + part.length)),
      );
    } else el.append(text.slice(0, 140));
    if (to < text.length) el.append("…");
  }
  let selected = 0;
  function select(index, scroll = true) {
    const list = all("a", results);
    if (!list.length) return;
    selected = (index + list.length) % list.length;
    list.forEach((a, i) =>
      i === selected
        ? a.setAttribute("aria-current", "true")
        : a.removeAttribute("aria-current"),
    );
    if (scroll) {
      list[selected].scrollIntoView({ block: "nearest" });
      byId("announce").textContent =
        list[selected].querySelector("strong").textContent +
        ", " +
        (selected + 1) +
        " of " +
        list.length;
    }
  }
  function search() {
    const raw = input.value.trim();
    const q = norm(raw);
    const words = q.split(/\s+/).filter(Boolean);
    let list = q
      ? entries.filter((e) => words.every((w) => e.needle.includes(w)))
      : entries.filter(
          (e) =>
            !e.id &&
            [
              "quick-start",
              "test-your-first-skill",
              "basset-json",
              "test-schema",
              "cli",
              "troubleshooting",
            ].includes(e.page.slug),
        );
    if (q) list.sort((a, b) => score(a, q, raw) - score(b, q, raw));
    const message = !q
      ? "Suggested pages"
      : list.length
        ? (list.length > 32 ? "Showing the first 32 of " : "") +
          list.length +
          (list.length === 1 ? " result" : " results")
        : "No results. Try a shorter term, a module name or a command flag.";
    byId("matches").textContent = message;
    results.replaceChildren();
    for (const entry of list.slice(0, 32)) {
      const a = document.createElement("a");
      a.href = address(entry);
      const group = document.createElement("small");
      group.textContent = entry.section
        ? entry.page.group + " · " + entry.section
        : entry.page.group;
      const title = document.createElement("strong");
      title.textContent = entry.label;
      a.append(group, title);
      if (q) {
        const body = document.createElement("span");
        const match =
          words.find((w) => entry.body.toLowerCase().includes(w)) ?? "";
        excerpt(body, entry.body, match);
        a.append(body);
      }
      results.append(a);
    }
    results.scrollTop = 0;
    select(0, false);
  }
  function openSearch() {
    if (drawer.open) drawer.close();
    version.open = false;
    if (!finder.open) finder.showModal();
    input.focus();
    input.select();
    search();
  }
  input.addEventListener("input", search);
  launcher.onclick = openSearch;
  document.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (
      ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") ||
      (e.key === "/" &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        !e.target.matches("input,textarea,[contenteditable]"))
    ) {
      e.preventDefault();
      openSearch();
      return;
    }
    if (!finder.open) return;
    if (["ArrowDown", "ArrowUp"].includes(e.key)) {
      e.preventDefault();
      select(selected + (e.key === "ArrowDown" ? 1 : -1));
      input.focus();
    } else if (e.key === "Enter" && e.target === input) {
      e.preventDefault();
      results.children[selected]?.click();
    }
  });
  results.addEventListener("focusin", (e) => {
    if (e.target.matches("a"))
      select(all("a", results).indexOf(e.target), false);
  });

  async function copy(button) {
    const source = button.closest(".snippet").querySelector("code");
    let text;
    try {
      await navigator.clipboard.writeText(source.textContent);
      text = "Copied";
    } catch {
      const range = document.createRange();
      range.selectNodeContents(source);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      text = "Selected";
    }
    button.lastChild.textContent = text;
    announce.textContent =
      text === "Copied" ? "Code copied." : "Code selected. Copy it manually.";
    clearTimeout(button.flash);
    button.flash = setTimeout(() => {
      button.lastChild.textContent = "Copy";
      announce.textContent = "";
    }, 1900);
  }
  function color(block) {
    const element = block.querySelector("pre code"),
      s = element.textContent;
    const tokens =
      /"(?:\\.|[^"\\])*"|'[^'\n]*'|(?:^|(?<=\s))--[\w-]+|\b(?:true|false|null|const|let|await|import|from|export|return|function)\b/g;
    let start = 0;
    const root = document.createDocumentFragment();
    for (const match of s.matchAll(tokens)) {
      const [word] = match;
      const span = document.createElement("span");
      root.append(s.slice(start, match.index));
      start = match.index + word.length;
      span.className = /^["']/.test(word)
        ? s[start] === ":"
          ? "token-key"
          : "token-value"
        : "token-option";
      span.textContent = word;
      root.append(span);
    }
    root.append(s.slice(start));
    element.replaceChildren(root);
  }
  for (const snippet of all(".snippet")) {
    snippet.querySelector("button").onclick = (e) => copy(e.currentTarget);
    color(snippet);
  }
  document.body.classList.add("ready");
  resize();
  showChapter(true);
})();
