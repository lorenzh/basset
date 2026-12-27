// Static handbook content. Only the controlled prose functions accept markup.
export const group = group => (slug, title, summary, ...body) => ({
  group, slug, title, summary, html: body.join("\n")
});
export const h = (id, text) => '<h2 id="' + id + '">' + text + '</h2>';
export const p = text => '<p>' + text + '</p>';
export const steps = (...items) => '<ol>' + items.map(t => '<li>' + t + '</li>').join("") + '</ol>';
export const table = (head, ...rows) => '<table><thead><tr>' +
  head.map(s => '<th scope="col">' + s + '</th>').join("") +
  '</tr></thead><tbody>' + rows.map(row =>
    '<tr>' + row.map(s => '<td>' + s + '</td>').join("") + '</tr>'
  ).join("") + '</tbody></table>';
const escape = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
export const code = (lang, text) => '<pre><code class="language-' + lang + '">' + escape(text) + '</code></pre>';
export const sh = (strings, ...values) => code('bash', String.raw(strings, ...values));
export const json = obj => code("json", JSON.stringify(obj, null, 2));
export const source = (path, label) => '<a href="https://github.com/lorenzh/basset/blob/e594d9002c9237f4fb691f0321c86b21df93a36f/' + path + '">' + label + '</a>';
export const starter = () => p('Run these commands in the <a href="@quick-start">Quick Start suite</a> created with <code>basset init --suite</code>. Use the original files and a fresh output directory for each report.');
export const desk = () => p('Use the <a href="@test-your-first-skill">desk project</a> with its <code>basset.json</code> and <code>skills/pickup-note/SKILL.md</code>. Run commands from that project root.');
