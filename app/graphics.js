// Original marks for the loyalty card and its two café choices.
const shapes = {
  cup:
    '<path d="M3 10h13v4a6 6 0 0 1-6 6H9a6 6 0 0 1-6-6zM16 11h2a2.5 2.5 0 1 1 0 5h-2M2 22h17M7 7c-2-2 2-2 0-5M11 7c-2-2 2-2 0-5"/>',
  sun:
    '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>',
  book: '<path d="M4 3h13a2 2 0 0 1 2 2v16H6a2 2 0 0 1-2-2zM4 18h15M8 3v15M11 8h5m-5 4h4"/>',
  pin: '<path d="M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z"/><circle cx="12" cy="10" r="2.25"/>',
  settings:
    '<path d="m9.5 3 .6-1h3.8l.5 2 1.8 1 2-.6 1.9 3.3-1.4 1.5v2.1l1.5 1.5-1.9 3.4-2-.5-1.9 1-.5 2h-3.8l-.6-2-1.8-1-2 .5-1.9-3.4 1.5-1.5V9.2L4 7.8l1.9-3.4 2 .6 1.8-1z" transform="translate(0 1)"/><circle cx="12" cy="11.8" r="3"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="16" rx="2.5"/><path d="M7.5 3v5m9-5v5m-13 3h17"/>',
  right: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  chevron: '<path d="m9 5 7 7-7 7"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  close: '<path d="m5 5 14 14M19 5 5 19"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/>',
  edit: '<path d="m4 20 4.5-1.1 11-11-3.4-3.4-11 11zM14.5 6.3l3.4 3.4"/>',
  star: '<path d="m12 2 2.7 6.8L22 10l-5.5 5.1 1.4 7L12 18.2l-6 3.9 1.4-7L2 10l7.3-1.2z"/>',
  bookmark: '<path d="M6 3h12v18l-6-4-6 4z"/>',
  back: '<path d="M20 12H4m6-6-6 6 6 6"/>',
  bell: '<path d="M4 17h16l-2-3V9a6 6 0 1 0-12 0v5zM9 20a3 3 0 0 0 6 0"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
  wifi:
    '<path d="m3 3 18 18M3 8a15 15 0 0 1 4-2m5-.5A15 15 0 0 1 21 8M7 12a8 8 0 0 1 4-2m-1 6a3 3 0 0 1 4 0"/>',
  send: '<path d="m2 10 19-7-6 18-4-7zM11 14l10-11"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
  ticket: '<path d="M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4zM15 6v2m0 3v2m0 3v2"/>',
  link: '<path d="M14 3h7v7m-1-6L10 14m0-10H5a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h13a2 2 0 0 0 2-2v-5"/>',
};
export function icon(name, size = 20) {
  return '<svg aria-hidden="true" class="icon" width="' + size + '" height="' + size +
    '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
    (shapes[name] || '') + '</svg>';
}
export function sunburst() {
  const rays = Array.from(
    { length: 17 },
    (_, i) => '<path d="M24 ' + (i % 2 ? 2 : 4) + 'l.4 7" transform="rotate(' + i * 360 / 17 + ' 24 24)"/>',
  ).join('');
  return '<svg class="sunburst" aria-hidden="true" width="40" height="40" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">' +
    rays +
    '<circle cx="24" cy="24" r="10.5"/><circle cx="24" cy="24" r="7.3" stroke-dasharray="15 40" transform="rotate(35 24 24)"/></svg>';
}
export function stamp(type) {
  const coffee =
    '<g fill="currentColor"><path d="M17 38h38c-1 12-6 18-17 19S20 50 17 38Z"/><path d="M15 58c8 5 34 5 43-1-10 2-33 3-43 1Z"/></g><g fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M54 40c13-6 13 11-3 11M24 34c-6-5 6-7 1-13m8 12c-7-6 6-8 1-16m9 16c-4-5 5-7 2-11"/><ellipse cx="36" cy="37" rx="19" ry="2"/></g><path d="M22 41c1 6 3 9 7 11" fill="none" stroke="var(--stamp-bg)" stroke-width="1.6"/>';
  const map =
    '<g stroke="currentColor" stroke-width="2" stroke-linejoin="round" fill="none"><path d="m13 32 15-6 17 5 14-5 3 28-15 6-18-6-14 6Z"/><path d="m28 26 1 28m16-23 2 29" stroke-width="1.3"/><path d="M21 48c7-13 14 6 23-6" stroke-dasharray="2.5 2.5"/></g><path d="M51 19c-6.5 0-10 4-10 9 0 7 10 17 10 17s10-10 10-17c0-5-3.5-9-10-9Z" fill="currentColor" stroke="var(--stamp-bg)" stroke-width="1.7"/><circle cx="51" cy="28" r="3.1" fill="var(--stamp-bg)"/>';
  const holes = Array.from(
    { length: 10 },
    (_, i) =>
      '<circle cx="' + (5 + 7 * i) + '" cy="0" r="2.2"/><circle cx="' + (5 + 7 * i) +
      '" cy="74" r="2.2"/><circle cy="' + (5 + 7 * i) + '" cx="0" r="2.2"/><circle cy="' + (5 + 7 * i) +
      '" cx="74" r="2.2"/>',
  ).join('');
  return '<svg aria-hidden="true" class="stamp ' + type + '" viewBox="-1 -1 76 76"><defs><mask id="tear-' +
    type + '"><rect width="74" height="74" fill="white"/><g fill="black">' + holes +
    '</g></mask></defs><g mask="url(#tear-' + type +
    ')"><rect width="74" height="74" fill="var(--stamp-bg)"/><rect x="5" y="5" width="64" height="64" rx="1" fill="none" stroke="currentColor" stroke-width="1.1"/><rect x="8" y="8" width="58" height="58" rx=".5" fill="none" stroke="currentColor" stroke-width=".55"/>' +
    (type === 'coffee' ? coffee : map) +
    '<g fill="currentColor"><path d="m13 12 1 2 2 1-2 1-1 2-1-2-2-1 2-1Zm50 47 1 2 2 1-2 1-1 2-1-2-2-1 2-1Z"/></g></g></svg>';
}
export function postmark() {
  return '<svg viewBox="0 0 118 65" class="postmark" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.25"><circle cx="34" cy="32" r="26"/><circle cx="34" cy="32" r="22.5" stroke-dasharray="1 1.6"/><path d="M24 29h15v4a7 7 0 0 1-14 0zM39 30c9-3 7 8 0 6m-17 6h22m-15-16c-3-4 4-4 1-8m5 8c-2-4 3-4 1-7"/><path d="M55 22c17-12 36 12 57-1M56 28c18-12 35 12 57-1M55 34c18-12 35 12 57-1M56 40c18-12 35 12 57-1"/></g></svg>';
}
