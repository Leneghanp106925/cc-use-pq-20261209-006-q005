export const outcomes = {
  passed: '全部通过', failed: '存在不合格', incomplete: '材料不全',
  missing: '缺少报告', unreviewed: '未处置', released: '已放行',
  held: '暂扣', recheck: '待重新核验',
};

export function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (value === false || value === null || value === undefined) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'class') node.className = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

export function button(label, action, kind = '') {
  return el('button', { type: 'button', class: kind, onclick: action }, label);
}

export function panel(title, ...body) {
  return el('section', { class: 'panel' }, el('h2', {}, title), body);
}

export function select(name, choices, selected) {
  const field = el('select', { 'aria-label': name },
    choices.map(item => el('option', { value: item.value, selected: item.value === selected }, item.label)));
  return field;
}

export function input(name, props = {}) {
  return el('input', { 'aria-label': name, ...props });
}

export function field(label, control) {
  return el('label', {}, el('span', {}, label), control);
}

export function label(state) {
  return el('span', { class: 'status ' + state }, outcomes[state] ?? state);
}

export function table(headings, rows, caption = '') {
  return el('div', { class: 'scroll' }, el('table', {},
    caption ? el('caption', {}, caption) : null,
    el('thead', {}, el('tr', {}, headings.map(heading => el('th', { scope: 'col' }, heading)))),
    el('tbody', {}, rows.map(row => el('tr', {}, row.map(value => el('td', {}, value)))))));
}

export function details(title, pairs) {
  return el('section', { class: 'summary' }, el('h3', {}, title),
    el('dl', {}, pairs.map(([key, value]) => [
      el('dt', {}, key), el('dd', {}, value),
    ])));
}

export function errorBox() {
  return el('p', { role: 'status', class: 'message', 'aria-live': 'polite' });
}

export function submit(labelText, output, action) {
  let request = crypto.randomUUID();
  let previous;
  const control = button(labelText, async () => {
    control.disabled = true;
    try {
      const [url, body, finish] = action();
      const signature = JSON.stringify([url, body]);
      if (signature !== previous) {
        request = crypto.randomUUID();
        previous = signature;
      }
      const response = await fetch(url, { method: 'POST',
        headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, request }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      output.textContent = result.replayed ? '已找回原办理结果' : '办理成功';
      await finish(result);
    } catch (error) {
      output.textContent = error.message;
      output.classList.add('problem');
    } finally {
      control.disabled = false;
    }
  }, 'primary');
  return control;
}
