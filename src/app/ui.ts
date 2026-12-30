const paths = {
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  upload: '<path d="M12 16V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  paste: '<rect x="8" y="3" width="8" height="4" rx="1"/><path d="M7 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h6M17 5h1a2 2 0 0 1 2 2v2"/><rect x="11" y="11" width="10" height="11" rx="1"/>',
  shield: '<path d="m12 2 8.5 3.3v6.2c0 4.7-3.6 8.2-8.5 10.5-4.9-2.3-8.5-5.8-8.5-10.5V5.3zM8 12l3 3 5-6"/>',
  info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11v6m0-10v.4"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  arrow: '<path d="M4 12h16m-7-7 7 7-7 7"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  prev: '<path d="m15 6-6 6 6 6"/>',
  arrowUp: '<path d="M12 20V4m-7 7 7-7 7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5"/>',
  undo: '<path d="m9 4-6 6 6 6M3 10h10q8 0 8 7v2"/>',
  redo: '<path d="m15 4 6 6-6 6M21 10H11q-8 0-8 7v2"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  tick: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  warn: '<path d="M10 4 2 18q-1.5 3 2 3h16q3.5 0 2-3L14 4q-2-3-4 0ZM12 9v5m0 3v.1"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18m-12 0v11m6-11v11M3 14.5h18"/>',
  source: '<path d="M15 3H6q-2 0-2 2v14q0 2 2 2h12q2 0 2-2V8zM14 3v6h6M8 13h8m-8 4h6"/>',
  fx: '<path d="M4 21q3 1 4-4l3-11q1-4 5-3M5 10h9m0 4 6 6m-6 0 6-6"/>',
  split: '<circle cx="5" cy="18" r="2"/><circle cx="18" cy="6" r="2"/><circle cx="18" cy="18" r="2"/><path d="M7 18h9M7 18C13 18 10 6 16 6"/>',
  scan: '<path d="M3 8V5q0-2 2-2h3m8 0h3q2 0 2 2v3M3 16v3q0 2 2 2h3m8 0h3q2 0 2-2v-3M2 12h20"/>',
  photo: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="9" r="1.5"/><path d="m21 16-5-5-9 9"/>',
  plus: '<path d="M12 5v14m-7-7h14"/>',
  edit: '<path d="m15 5 4 4M4 20l4-1L21 6l-4-4L4 15z"/>',
  dot: '<circle cx="12" cy="12" r="5" fill="currentColor"/>',
  copy: '<rect x="8" y="8" width="13" height="13" rx="2"/><path d="M5 16q-2 0-2-2V5q0-2 2-2h9q2 0 2 2"/>',
  link: '<path d="m9 15 6-6m-4-2 2-2a4.5 4.5 0 0 1 6 6l-2 2m-4 4-2 2a4.5 4.5 0 0 1-6-6l2-2"/>',
};
export type Icon = keyof typeof paths;
export function icon(key: Icon): string {
  return '<svg class="icon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths[key] + '</svg>';
}
export function esc(value: unknown): string {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
export function get<T extends HTMLElement = HTMLElement>(id: string): T {
  return document.getElementById(id) as T;
}

let clear: ReturnType<typeof setTimeout>;
export function notify(text: string) {
  const el = get('toast');
  el.textContent = text;
  el.classList.add('visible');
  clearTimeout(clear);
  clear = setTimeout(() => el.classList.remove('visible'), 3900);
}
export const modal = get<HTMLDialogElement>('modal');
export function show(title: string, body: string, variant = '') {
  modal.className = variant;
  modal.innerHTML = '<div class="d-head"><h2 id="modalTitle">' + esc(title) +
    '</h2><button class="icon-button" data-action="close" aria-label="Close">' + icon('close') +
    '</button></div>' + body;
  if (!modal.open) modal.showModal();
  modal.scrollTop = 0;
}
export function message(error: unknown): string {
  return error instanceof Error ? error.message : 'The table could not be opened.';
}
export function errorDialog(error: unknown) {
  show('Couldn’t complete that step', '<p>' + esc(message(error)) +
    '</p><div class="dialog-actions"><button class="button primary" data-action="close">Close</button></div>');
}
