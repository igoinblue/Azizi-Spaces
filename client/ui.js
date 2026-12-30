export function el(tag, attrs = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) n.setAttribute(k, v === true ? '' : v);
  }
  n.append(...kids.filter((x) => x != null));
  return n;
}

export const prefs = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(`wb.${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`wb.${k}`, JSON.stringify(v)); return true; } catch { return false; } },
};

let toastBox, toastTimer;
export function toast(text) {
  toastBox ??= document.body.appendChild(el('div', { class: 'toast', role: 'status' }));
  toastBox.textContent = text; toastBox.classList.add('on');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => toastBox.classList.remove('on'), 3500);
}

/** A small dialog. Resolves to null if dismissed, 'danger', or the input's text. */
export function ask({ title, text, input, ok = 'OK', danger, secret, max = 80 }) {
  return new Promise((done) => {
    let result = null;
    const field = input === undefined ? null : el('input', { type: secret ? 'password' : 'text', maxlength: max, 'aria-label': title });
    if (field) field.value = input;
    const box = el('dialog', { class: 'ask' }, el('form', { onsubmit: (e) => { e.preventDefault(); result = field ? field.value.trim() : 'ok'; box.close(); } },
      el('h2', {}, title), text ? el('p', {}, text) : null, field,
      el('div', { class: 'row' },
        el('button', { type: 'button', class: 'quiet', onclick: () => box.close() }, 'Cancel'),
        danger ? el('button', { type: 'button', class: 'danger', onclick: () => { result = 'danger'; box.close(); } }, danger) : null,
        el('button', { class: 'primary' }, ok))));
    box.addEventListener('close', () => { box.remove(); done(result); });
    document.body.append(box); box.showModal(); field?.select();
  });
}
