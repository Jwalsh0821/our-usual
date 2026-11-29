// Only the grip and title handle the drag. The rest of the morning scrolls normally.
export function installVisitSheetSizing(sheet) {
  const phone = window.matchMedia('(max-width: 660px)');
  let visitId = null, expandedId = null, drag = null, skipClick = false;

  function updateSize() {
    const expanded = Boolean(visitId && expandedId === visitId);
    sheet.classList.toggle('visit-sheet', Boolean(visitId));
    sheet.classList.toggle('visit-expanded', expanded);
    const button = sheet.querySelector('.visit-grip');
    if (button) {
      button.setAttribute('aria-expanded', String(expanded));
      button.setAttribute('aria-label', expanded ? 'Collapse morning' : 'Expand morning');
    }
  }

  function endDrag() {
    drag = null;
    sheet.style.removeProperty('--visit-drag-height');
    sheet.classList.remove('visit-dragging');
  }

  sheet.addEventListener('pointerdown', event => {
    const handle = event.target.closest('.visit-grip, .sheet-head');
    if (!visitId || !phone.matches || !handle || event.button !== 0 || !event.isPrimary) return;
    skipClick = false;
    drag = { pointer: event.pointerId, y: event.clientY, height: sheet.getBoundingClientRect().height };
    handle.setPointerCapture(event.pointerId);
  });

  sheet.addEventListener('pointermove', event => {
    if (event.pointerId !== drag?.pointer) return;
    const distance = drag.y - event.clientY;
    if (Math.abs(distance) < 6 && !drag.moved) return;
    drag.moved = true;
    const height = drag.height + (expandedId === visitId ? Math.min(distance, 0) : Math.max(distance, 0));
    sheet.style.setProperty('--visit-drag-height', Math.max(120, height) + 'px');
    sheet.classList.add('visit-dragging');
  });

  sheet.addEventListener('pointerup', event => {
    if (event.pointerId !== drag?.pointer) return;
    const distance = drag.y - event.clientY;
    skipClick = Boolean(drag.moved);
    if (distance > 32) expandedId = visitId;
    if (distance < -32) expandedId = null;
    endDrag();
    updateSize();
  });
  sheet.addEventListener('lostpointercapture', event => {
    if (event.pointerId === drag?.pointer) endDrag();
  });
  sheet.addEventListener('click', event => {
    if (!event.target.closest('.visit-grip')) return;
    event.stopPropagation();
    if (!(skipClick && event.detail)) {
      expandedId = expandedId === visitId ? null : visitId;
      updateSize();
    }
    skipClick = false;
  });
  sheet.addEventListener('close', () => {
    if (sheet.open) return;
    visitId = expandedId = null;
    endDrag();
    updateSize();
  });

  return function setVisit(id) {
    endDrag();
    if (id && id !== expandedId) expandedId = null;
    visitId = id;
    updateSize();
  };
}
