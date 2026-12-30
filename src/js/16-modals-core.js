'use strict';

/* ============================================================================
   14. MODALS
   ============================================================================ */
/* ---- Modal system (stacked dialogs, focus trap, Escape, focus restore) ---- */
const modalStack = [];
let modalSeq = 0;

function getFocusable(root) {
  if (!root) return [];
  const sel = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  return Array.from(root.querySelectorAll(sel)).filter((el) => {
    if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
    if (el.closest('[hidden]')) return false;
    return el.getClientRects().length > 0 || el === document.activeElement;
  });
}

function openModal(opts) {
  opts = opts || {};
  const id = opts.id || ('modal_' + (++modalSeq));
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  const modal = document.createElement('div');
  modal.className = 'modal modal-box' +
    (opts.size === 'lg' ? ' modal-lg' : opts.size === 'sm' ? ' modal-sm' : '') +
    (opts.className ? ' ' + opts.className : '');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  const titleId = id + '_title';
  modal.setAttribute('aria-labelledby', titleId);
  modal.tabIndex = -1;
  modal.innerHTML =
    '<div class="modal-head">' +
      '<h3 id="' + titleId + '">' + escapeHtml(opts.title || '') + '</h3>' +
      '<button type="button" class="icon-btn modal-close" data-modal-close aria-label="Close dialog" title="Close (Esc)">' +
        '<svg class="ico ico-sm" aria-hidden="true"><use href="#i-close"/></svg>' +
      '</button>' +
    '</div>' +
    '<div class="modal-body">' + (opts.bodyHtml || '') + '</div>' +
    (opts.actionsHtml ? '<div class="modal-actions">' + opts.actionsHtml + '</div>' : '');
  overlay.appendChild(modal);
  document.body.appendChild(overlay);

  const entry = {
    id,
    overlay,
    modal,
    body: modal.querySelector('.modal-body'),
    actions: modal.querySelector('.modal-actions'),
    returnFocus: document.activeElement,
    onClose: opts.onClose || null,
    close: null,
  };
  entry.close = (result) => closeModal(entry, result);
  modalStack.push(entry);

  overlay.addEventListener('mousedown', (e) => {
    if (e.target === overlay) entry.close();
  });
  modal.querySelectorAll('[data-modal-close]').forEach((btn) => {
    btn.addEventListener('click', () => entry.close());
  });
  modal.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      entry.close();
      return;
    }
    if (e.key === 'Tab') {
      const items = getFocusable(modal);
      if (items.length === 0) { e.preventDefault(); modal.focus(); return; }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!modal.contains(active)) { e.preventDefault(); first.focus(); return; }
      if (e.shiftKey && (active === first || active === modal)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && active === last) { e.preventDefault(); first.focus(); }
    }
  });

  const focusTarget =
    (opts.initialFocus && modal.querySelector(opts.initialFocus)) ||
    getFocusable(entry.body)[0] ||
    getFocusable(modal)[0] ||
    modal;
  try { focusTarget.focus({ preventScroll: true }); } catch (e) { try { focusTarget.focus(); } catch (e2) {} }
  if (typeof opts.onMount === 'function') {
    try { opts.onMount(entry); } catch (err) { console.error('Modal mount failed:', err); }
  }
  return entry;
}

function closeModal(entry, result) {
  const idx = modalStack.indexOf(entry);
  if (idx < 0) return;
  modalStack.splice(idx, 1);
  entry.overlay.remove();
  const rf = entry.returnFocus;
  if (rf && rf !== document.body && document.contains(rf) && typeof rf.focus === 'function') {
    try { rf.focus({ preventScroll: true }); } catch (e) { try { rf.focus(); } catch (e2) {} }
  }
  if (typeof entry.onClose === 'function') {
    try { entry.onClose(result); } catch (err) { console.error('Modal close failed:', err); }
  }
}

function showPromptModal(opts) {
  const maxLen = opts.maxLength || 80;
  const bodyHtml =
    (opts.label ? '<label class="field-label" for="promptModalInput">' + escapeHtml(opts.label) + '</label>' : '') +
    '<input type="text" id="promptModalInput" maxlength="' + maxLen + '" autocomplete="off" spellcheck="false" ' +
      'placeholder="' + escapeHtml(opts.placeholder || '') + '" value="' + escapeHtml(opts.value || '') + '" ' +
      'aria-describedby="promptModalError" />' +
    '<div class="modal-error" id="promptModalError" role="alert"></div>';
  const actionsHtml =
    '<button type="button" class="btn-ghost" data-modal-close>Cancel</button>' +
    '<button type="button" class="btn-primary" id="promptModalSubmit">' + escapeHtml(opts.confirmLabel || 'Save') + '</button>';

  return openModal({
    title: opts.title || '',
    size: 'sm',
    bodyHtml,
    actionsHtml,
    initialFocus: '#promptModalInput',
    onMount: (m) => {
      const input = m.body.querySelector('#promptModalInput');
      const errorEl = m.body.querySelector('#promptModalError');
      const submit = () => {
        const value = input.value.trim().replace(/\s+/g, ' ');
        let error = '';
        if (!value) error = opts.emptyMessage || 'Please enter a name.';
        else if (opts.validate) error = opts.validate(value) || '';
        if (error) {
          errorEl.textContent = error;
          errorEl.classList.add('show');
          input.focus();
          return;
        }
        m.close();
        if (typeof opts.onSubmit === 'function') opts.onSubmit(value);
      };
      input.addEventListener('input', () => {
        errorEl.textContent = '';
        errorEl.classList.remove('show');
      });
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
      m.actions.querySelector('#promptModalSubmit').addEventListener('click', submit);
      try { input.select(); } catch (e) {}
    },
  });
}

function showConfirmModal(opts) {
  const bodyHtml =
    '<div class="modal-icon-warning" aria-hidden="true"><svg class="ico ico-sm"><use href="#i-trash"/></svg></div>' +
    '<p style="margin:0 0 4px;">' + escapeHtml(opts.message || 'Are you sure?') + '</p>' +
    (opts.detail ? '<p class="settings-hint" style="max-width:none;">' + escapeHtml(opts.detail) + '</p>' : '');
  const actionsHtml =
    '<button type="button" class="btn-ghost" data-modal-close>Cancel</button>' +
    '<button type="button" class="btn-primary" id="confirmModalOk">' + escapeHtml(opts.confirmLabel || 'Confirm') + '</button>';
  return openModal({
    title: opts.title || 'Confirm',
    size: 'sm',
    bodyHtml,
    actionsHtml,
    initialFocus: '[data-modal-close]',
    onMount: (m) => {
      m.actions.querySelector('#confirmModalOk').addEventListener('click', () => {
        m.close();
        if (typeof opts.onConfirm === 'function') opts.onConfirm();
      });
    },
  });
}

function showAddYouTubeModal() {
  const bodyHtml =
    '<label class="field-label" for="ytUrlInput">Playlist or video URL</label>' +
    '<input type="text" id="ytUrlInput" placeholder="https://youtube.com/playlist?list=…" autocomplete="off" spellcheck="false" />' +
    '<div class="modal-error" id="ytUrlError" role="alert"></div>' +
    '<p class="settings-hint" style="max-width:455px;margin-top:10px;">Paste a public YouTube playlist (list=…), a single video (watch?v=… or youtu.be/…), or a channel URL. No API key needed — titles are filled in from YouTube\'s public oEmbed endpoint when available.</p>';
  const actionsHtml =
    '<button type="button" class="btn-ghost" data-modal-close>Cancel</button>' +
    '<button type="button" class="btn-primary" id="ytAddBtn">Add</button>';
  openModal({
    title: 'Add YouTube Playlist or Video',
    bodyHtml,
    actionsHtml,
    initialFocus: '#ytUrlInput',
    onMount: (m) => {
      const input = m.body.querySelector('#ytUrlInput');
      const errorEl = m.body.querySelector('#ytUrlError');
      const submit = async () => {
        const url = input.value.trim();
        if (!url) { m.close(); return; }
        if (!parseYouTubeUrl(url)) {
          errorEl.textContent = 'That doesn\'t look like a YouTube playlist or video URL.';
          errorEl.classList.add('show');
          input.focus();
          return;
        }
        m.close();
        await addYouTubeSource(url);
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submit(); }
      });
      input.addEventListener('input', () => errorEl.classList.remove('show'));
      m.actions.querySelector('#ytAddBtn').addEventListener('click', submit);
    },
  });
}
