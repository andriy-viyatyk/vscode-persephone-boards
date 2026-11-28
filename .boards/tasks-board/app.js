// The Tasks board: reads doc/tasks/*/README.md and doc/epics/*.md through window.persephone (files API) and shows them as a grid.
// Untrusted text (file contents) only ever reaches the page through textContent / createTextNode.
(function () {
  'use strict';

  var M = window.TasksModel;
  var P = window.persephone;
  var DOC_FOLDER_KEY = 'docFolder';
  var VIEW_KEY = 'view';
  var BODY_LIMIT = 200000;
  var READ_CONCURRENCY = 6;
  var COLUMNS = [
    { col: 'id', label: 'ID' },
    { col: 'kind', label: 'Kind' },
    { col: 'title', label: 'Title' },
    { col: 'status', label: 'Status' },
    { col: 'epic', label: 'Epic' },
    { col: 'priority', label: 'Priority' },
    { col: 'deps', label: 'Deps' },
    { col: 'updated', label: 'Updated' },
  ];

  var $ = function (id) { return document.getElementById(id); };

  // ---------------------------------------------------------------- DOM helpers

  function el(tag, props) {
    var node = document.createElement(tag);
    if (props) {
      Object.keys(props).forEach(function (key) {
        var value = props[key];
        if (key === 'class') {
          node.className = value;
        } else if (key === 'text') {
          node.textContent = value;
        } else if (key.indexOf('on') === 0) {
          node.addEventListener(key.slice(2), value);
        } else {
          node.setAttribute(key, value);
        }
      });
    }
    for (var i = 2; i < arguments.length; i++) {
      var child = arguments[i];
      if (child !== null && child !== undefined) {
        node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
      }
    }
    return node;
  }

  function errorText(error) {
    var code = error && error.code ? String(error.code) : 'error';
    var message = error && error.message ? String(error.message) : '';
    return code + (message ? ': ' + message : '');
  }

  // ---------------------------------------------------------------- safe markdown renderer

  function openPath(path) {
    try {
      P.openRawLink(absPath(path)).then(undefined, function () { /* no-op */ });
    } catch {
      /* no-op */
    }
  }

  // `dir`: the board path links are resolved against; null shows links as plain text.
  function appendInline(parent, text, dir) {
    M.tokenizeInline(text).forEach(function (token) {
      if (token.type === 'code') {
        parent.appendChild(el('code', { text: token.text }));
      } else if (token.type === 'bold') {
        parent.appendChild(el('strong', { text: token.text }));
      } else if (token.type === 'italic') {
        parent.appendChild(el('em', { text: token.text }));
      } else if (token.type === 'link') {
        var canOpen = dir !== null && dir !== undefined && typeof P.openRawLink === 'function';
        var path = canOpen ? M.resolveDocLink(dir, token.target) : null;
        var label = token.text.replace(/`/g, ''); // inline-code markers inside link text are not rendered
        if (path === null) {
          parent.appendChild(document.createTextNode(label));
        } else {
          parent.appendChild(el('button', { type: 'button', class: 'link', title: path, onclick: function () { openPath(path); }, text: label }));
        }
      } else {
        parent.appendChild(document.createTextNode(token.text));
      }
    });
  }

  function appendListItem(li, text, dir) {
    var task = /^\[( |x|X)\]\s+(.*)$/.exec(text);
    if (task) {
      var box = el('input', { type: 'checkbox', disabled: 'disabled', 'aria-label': task[1] === ' ' ? 'not done' : 'done' });
      box.checked = task[1] !== ' ';
      li.appendChild(box);
      li.appendChild(document.createTextNode(' '));
      appendInline(li, task[2], dir);
    } else {
      appendInline(li, text, dir);
    }
  }

  // Headings, fenced code, flat lists, blockquotes, tables as preformatted text, paragraphs, inline code.
  // Inline: code, bold, italic, links (relative .md targets open in a new tab); raw HTML stays literal text.
  function renderMarkdown(text, container, dir) {
    container.replaceChildren();
    var shown = text;
    var truncated = false;
    if (shown.length > BODY_LIMIT) {
      shown = shown.slice(0, BODY_LIMIT);
      truncated = true;
    }
    var lines = shown.split(/\r?\n/);
    var i = 0;
    while (i < lines.length) {
      var line = lines[i];
      var fence = /^\s*(```+|~~~+)/.exec(line);
      var heading = /^(#{1,4})\s+(.*)$/.exec(line);
      var bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
      var numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
      if (line.trim() === '') {
        i++;
      } else if (fence) {
        var code = [];
        i++;
        while (i < lines.length && !/^\s*(```+|~~~+)\s*$/.test(lines[i])) {
          code.push(lines[i]);
          i++;
        }
        i++;
        container.appendChild(el('pre', null, el('code', { text: code.join('\n') })));
      } else if (heading) {
        var h = el('h' + (heading[1].length + 2));
        appendInline(h, heading[2], dir);
        container.appendChild(h);
        i++;
      } else if (bullet || numbered) {
        var list = el(bullet ? 'ul' : 'ol');
        while (i < lines.length) {
          var item = bullet ? /^\s*[-*+]\s+(.*)$/.exec(lines[i]) : /^\s*\d+[.)]\s+(.*)$/.exec(lines[i]);
          if (!item) {
            break;
          }
          var li = el('li');
          appendListItem(li, item[1], dir);
          list.appendChild(li);
          i++;
        }
        container.appendChild(list);
      } else if (/^\s*>/.test(line)) {
        var quote = el('blockquote');
        while (i < lines.length && /^\s*>/.test(lines[i])) {
          var qp = el('p');
          appendInline(qp, lines[i].replace(/^\s*>\s?/, ''), dir);
          quote.appendChild(qp);
          i++;
        }
        container.appendChild(quote);
      } else if (/^\s*\|/.test(line)) {
        var rows = [];
        while (i < lines.length && /^\s*\|/.test(lines[i])) {
          rows.push(lines[i]);
          i++;
        }
        container.appendChild(el('pre', { text: rows.join('\n') }));
      } else {
        var para = [];
        while (i < lines.length && lines[i].trim() !== '' && !/^\s*(```|~~~|#{1,4}\s|>|\|)/.test(lines[i]) &&
          !/^\s*([-*+]|\d+[.)])\s+/.test(lines[i])) {
          para.push(lines[i].trim());
          i++;
        }
        if (para.length === 0) {
          para.push(lines[i].trim());
          i++;
        }
        var p = el('p');
        appendInline(p, para.join(' '), dir);
        container.appendChild(p);
      }
    }
    if (truncated) {
      container.appendChild(el('p', { class: 'muted', text: '(truncated)' }));
    }
  }

  // ---------------------------------------------------------------- state

  var model = M.buildModel([]);
  var view = M.emptyView();
  var groupByEpic = false;
  var selectedId = '';
  var detailsOpen = false;
  var currentTab = 'grid';
  var base = '';
  var baseKnown = false;
  var scanning = false;
  var scanAgain = false;
  var scannedAt = null;
  var visible = [];
  var detailsToken = 0;
  var openError = '';
  var saveTimer = 0;

  function loadView(saved) {
    if (!saved || typeof saved !== 'object') {
      return;
    }
    var list = function (value) { return Array.isArray(value) ? value.filter(function (v) { return typeof v === 'string'; }) : []; };
    if (saved.scope === 'all' || saved.scope === 'active') {
      view.scope = saved.scope;
    }
    if (saved.kind === 'task' || saved.kind === 'epic' || saved.kind === 'all') {
      view.kind = saved.kind;
    }
    view.status = list(saved.status);
    view.epic = list(saved.epic);
    view.priority = list(saved.priority);
    if (typeof saved.text === 'string') {
      view.text = saved.text.slice(0, 200);
    }
    if (saved.sort && COLUMNS.some(function (c) { return c.col === saved.sort.col; }) && (saved.sort.dir === 'asc' || saved.sort.dir === 'desc')) {
      view.sort = { col: saved.sort.col, dir: saved.sort.dir };
    }
    groupByEpic = saved.group === true;
  }

  function saveViewSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(function () {
      var value = {
        scope: view.scope, kind: view.kind, status: view.status.slice(), epic: view.epic.slice(), priority: view.priority.slice(),
        text: view.text, sort: { col: view.sort.col, dir: view.sort.dir }, group: groupByEpic,
      };
      try {
        P.storage.set(VIEW_KEY, value).then(undefined, function () { /* not remembered */ });
      } catch { /* not remembered */ }
    }, 300);
  }

  // ---------------------------------------------------------------- scanning

  function showMessage(text) {
    var box = $('message');
    box.hidden = text === '';
    box.textContent = text;
  }

  function setBanner(text) {
    var box = $('banner');
    box.hidden = text === '';
    box.textContent = text;
  }

  async function pool(paths, worker) {
    var results = new Array(paths.length);
    var next = 0;
    var runners = [];
    for (var r = 0; r < Math.min(READ_CONCURRENCY, paths.length); r++) {
      runners.push((async function () {
        while (next < paths.length) {
          var index = next++;
          results[index] = await worker(paths[index]);
        }
      })());
    }
    await Promise.all(runners);
    return results;
  }

  // Items carry paths relative to the doc folder (`tasks/US-1-x/README.md`, `/` separators); the host path is joined on use.
  function absPath(rel) {
    return M.joinPath(base, rel);
  }

  // Lists a folder through the cursor pages (a cursor is single use); returns { files, truncated } with host paths.
  async function listAll(folder, options) {
    var files = [];
    var truncated = false;
    var cursor;
    do {
      var page = await P.listFolder(folder, Object.assign({}, options, cursor ? { cursor: cursor } : {}));
      page.entries.forEach(function (entry) {
        if (!entry.isDirectory) {
          files.push(entry.path);
        }
      });
      truncated = truncated || page.truncated === true;
      cursor = page.nextCursor;
    } while (cursor);
    return { files: files, truncated: truncated };
  }

  // The relative paths of the documents under one sub folder; a missing sub folder is not an error here.
  async function listDocs(sub, options) {
    var folder = M.joinPath(base, sub);
    try {
      var found = await listAll(folder, options);
      var rels = [];
      found.files.forEach(function (path) {
        var rel = M.toRelative(base, path);
        if (rel !== null) {
          rels.push(rel);
        }
      });
      return { rels: rels, truncated: found.truncated, missing: false };
    } catch (error) {
      if (error && error.code === 'not-found') {
        return { rels: [], truncated: false, missing: true };
      }
      throw error;
    }
  }

  async function scanOnce() {
    try {
      var found = await Promise.all([
        listDocs('tasks', { recursive: true, masks: ['README.md'] }),
        listDocs('epics', { masks: ['*.md'] }),
      ]);
      if (found[0].missing && found[1].missing) {
        showMessage('No tasks folder found in ' + base + '.');
        model = M.buildModel([]);
        renderAll();
        return;
      }
      var truncated = found[0].truncated || found[1].truncated;
      // tasks/<id>/README.md and epics/*.md only: the masks match any depth and any name, the layout is checked here.
      var paths = found[0].rels.filter(function (rel) { return /^tasks\/[^/]+\/README\.md$/i.test(rel); })
        .concat(found[1].rels.filter(function (rel) { return /^epics\/[^/]+\.md$/i.test(rel); }))
        .filter(function (rel) { return M.isDocumentPath(rel); });
      paths.sort();
      var docs = await pool(paths, async function (path) {
        try {
          return { path: path, text: await P.readFile(absPath(path)) };
        } catch (error) {
          return { path: path, error: errorText(error) };
        }
      });
      model = M.buildModel(docs);
      scannedAt = new Date();
      setBanner(truncated ? 'More task documents exist than were listed; the list is incomplete.' : '');
      showMessage('');
      if (docs.length === 0) {
        showMessage('No task documents found: expected tasks/*/README.md and epics/*.md in ' + base + '.');
      }
    } catch (error) {
      showMessage('Could not read the task documents: ' + errorText(error));
      model = M.buildModel([]);
    }
    renderAll();
  }

  async function scan() {
    if (!baseKnown) {
      return;
    }
    if (scanning) {
      scanAgain = true;
      return;
    }
    scanning = true;
    try {
      do {
        scanAgain = false;
        await scanOnce();
      } while (scanAgain);
    } finally {
      scanning = false;
    }
  }

  // ---------------------------------------------------------------- rendering: header and toolbar

  function statusChip(status, kind) {
    var known = (kind === 'epic' ? M.EPIC_STATUS_ORDER : M.TASK_STATUS_ORDER).indexOf(status) >= 0;
    return el('span', { class: 'chip st-' + (known ? status : 'unknown'), text: status || 'no status' });
  }

  function renderHeader() {
    var s = model.summary;
    $('summary').textContent = s.tasks + ' tasks, ' + s.epics + ' epics - ' + s.active + ' active';
    $('scanned').textContent = scannedAt ? 'scanned ' + scannedAt.toLocaleTimeString() : '';
    var warn = $('warnBtn');
    warn.hidden = s.withWarnings === 0;
    warn.textContent = s.withWarnings + (s.withWarnings === 1 ? ' document with problems' : ' documents with problems');
    warn.setAttribute('aria-pressed', String(view.onlyWarnings));
    $('scopeActive').setAttribute('aria-pressed', String(view.scope === 'active'));
    $('scopeAll').setAttribute('aria-pressed', String(view.scope === 'all'));
  }

  function renderFacet(id, facet) {
    var details = $(id);
    var list = details.querySelector('.facet-list');
    var options = M.facetCounts(model.items, view, facet);
    var selected = new Set(view[facet]);
    list.replaceChildren();
    if (options.length === 0) {
      list.appendChild(el('div', { class: 'none muted', text: 'Nothing to filter' }));
    }
    options.forEach(function (option) {
      var box = el('input', { type: 'checkbox' });
      box.checked = selected.has(option.value);
      box.addEventListener('change', function () {
        var next = new Set(view[facet]);
        if (box.checked) {
          next.add(option.value);
        } else {
          next.delete(option.value);
        }
        view[facet] = Array.from(next);
        saveViewSoon();
        renderAll();
      });
      list.appendChild(el('label', null, box, option.value + ' (' + option.count + ')'));
    });
    var summary = details.querySelector('summary');
    var label = facet.charAt(0).toUpperCase() + facet.slice(1);
    summary.textContent = view[facet].length > 0 ? label + ' (' + view[facet].length + ')' : label;
  }

  function renderToolbar() {
    renderFacet('facetStatus', 'status');
    renderFacet('facetEpic', 'epic');
    renderFacet('facetPriority', 'priority');
    $('kind').value = view.kind;
    $('group').checked = groupByEpic;
    $('clear').hidden = !M.hasActiveFilters(view);
  }

  function renderHead() {
    var row = $('headRow');
    row.replaceChildren();
    COLUMNS.forEach(function (column) {
      var th = el('th', { scope: 'col', class: 'col-' + column.col });
      var sorted = view.sort.col === column.col;
      th.setAttribute('aria-sort', sorted ? (view.sort.dir === 'asc' ? 'ascending' : 'descending') : 'none');
      var button = el('button', { type: 'button', title: 'Sort by ' + column.label }, column.label + (sorted ? (view.sort.dir === 'asc' ? ' \u25B2' : ' \u25BC') : ''));
      button.addEventListener('click', function () {
        view.sort = sorted ? { col: column.col, dir: view.sort.dir === 'asc' ? 'desc' : 'asc' } : { col: column.col, dir: 'asc' };
        saveViewSoon();
        renderAll();
      });
      th.appendChild(button);
      row.appendChild(th);
    });
  }

  // ---------------------------------------------------------------- rendering: grid

  function warningBadge(item) {
    return el('span', { class: 'warn-badge', title: item.warnings.join('\n'), text: '!' });
  }

  function titleCell(item) {
    var cell = el('td', { class: 'col-title' });
    appendInline(cell, item.title, null);
    if (item.scheduled) {
      cell.appendChild(el('span', { class: 'marker' + (item.due ? ' due' : ''), text: (item.due ? 'due ' : 'scheduled ') + item.notBefore }));
    }
    if (item.blockedBy.length > 0 && M.isActive(item)) {
      cell.appendChild(el('span', { class: 'marker blocked', text: 'blocked by ' + item.blockedBy.join(', ') }));
    }
    return cell;
  }

  function epicCell(item) {
    var cell = el('td', { class: 'col-epic' });
    if (item.kind === 'epic') {
      var progress = item.progress || { done: 0, total: 0 };
      var percent = progress.total > 0 ? Math.round((progress.done * 100) / progress.total) : 0;
      var fill = el('span');
      fill.style.width = percent + '%';
      cell.appendChild(el('span', { class: 'bar', role: 'img', 'aria-label': progress.done + ' of ' + progress.total + ' done' }, fill));
      cell.appendChild(document.createTextNode(progress.done + '/' + progress.total));
    } else if (item.epic !== '') {
      cell.appendChild(el('span', { title: item.epicTitle || '', text: item.epic }));
    }
    return cell;
  }

  function buildRow(item, isChild) {
    var selected = item.id === selectedId;
    var row = el('tr', {
      'data-id': item.id, 'data-key': item.key, tabindex: selected ? '0' : '-1', 'aria-selected': String(selected),
      class: (item.kind === 'epic' ? 'epic-row' : '') + (isChild ? ' child' : ''),
    });
    var idCell = el('td', { class: 'col-id' });
    if (item.warnings.length > 0) {
      idCell.appendChild(warningBadge(item));
    }
    idCell.appendChild(document.createTextNode(item.id));
    row.appendChild(idCell);
    row.appendChild(el('td', { class: 'col-kind', text: item.kind }));
    row.appendChild(titleCell(item));
    row.appendChild(el('td', { class: 'col-status' }, statusChip(item.status, item.kind)));
    row.appendChild(epicCell(item));
    row.appendChild(el('td', { class: 'col-priority', text: item.priority }));
    row.appendChild(el('td', { class: 'col-deps', text: item.dependsOn.join(', ') }));
    row.appendChild(el('td', { class: 'col-updated', text: item.updated }));
    row.addEventListener('click', function () {
      selectItem(item.id, { focus: false, details: false });
    });
    row.addEventListener('dblclick', function () {
      showDetails(item.id);
    });
    row.addEventListener('contextmenu', function (event) {
      showRowMenu(event, item);
    });
    return row;
  }

  function renderGrid() {
    var body = $('rows');
    var hadFocus = body.contains(document.activeElement);
    var list = M.applyView(model.items, view);
    if (groupByEpic) {
      list = M.groupByEpic(list);
    }
    visible = list;
    if (selectedId !== '' && !list.some(function (item) { return item.id === selectedId; })) {
      selectedId = '';
      detailsOpen = false;
    }
    body.replaceChildren();
    if (list.length === 0 && model.items.length > 0) {
      var cell = el('td', { colspan: String(COLUMNS.length), class: 'empty' });
      if (M.hasActiveFilters(view)) {
        cell.appendChild(document.createTextNode('No items match the filters. '));
        cell.appendChild(el('button', { type: 'button', class: 'link', onclick: clearFilters, text: 'Clear filters' }));
      } else {
        cell.appendChild(document.createTextNode('No active items. '));
        cell.appendChild(el('button', { type: 'button', class: 'link', onclick: function () { setScope('all'); }, text: 'Switch to All' }));
      }
      body.appendChild(el('tr', null, cell));
    }
    var epicIds = new Set(list.filter(function (item) { return item.kind === 'epic'; }).map(function (item) { return item.id; }));
    var focusable = list.length > 0 && selectedId === '';
    list.forEach(function (item, index) {
      var row = buildRow(item, groupByEpic && item.kind !== 'epic' && epicIds.has(item.epic));
      if (focusable && index === 0) {
        row.setAttribute('tabindex', '0');
      }
      body.appendChild(row);
    });
    $('count').textContent = model.items.length > 0 ? 'Showing ' + list.length + ' of ' + model.items.length : '';
    if (hadFocus) {
      var selectedRow = body.querySelector('tr[tabindex="0"]');
      if (selectedRow) {
        selectedRow.focus({ preventScroll: true });
      }
    }
  }

  // ---------------------------------------------------------------- selection and details

  function rowFor(id) {
    var rows = $('rows').querySelectorAll('tr[data-id]');
    for (var i = 0; i < rows.length; i++) {
      if (rows[i].getAttribute('data-id') === id) {
        return rows[i];
      }
    }
    return null;
  }

  function selectItem(id, options) {
    selectedId = id;
    var rows = $('rows').querySelectorAll('tr[data-id]');
    rows.forEach(function (row) {
      var on = row.getAttribute('data-id') === id;
      row.setAttribute('aria-selected', String(on));
      row.setAttribute('tabindex', on ? '0' : '-1');
    });
    var row = rowFor(id);
    if (row && options.focus) {
      row.focus();
    }
    if (row) {
      row.scrollIntoView({ block: 'nearest' });
    }
    if (options.details || detailsOpen) {
      detailsOpen = true;
      renderDetails();
    }
  }

  function selectedItem() {
    for (var i = 0; i < model.items.length; i++) {
      if (model.items[i].id === selectedId) {
        return model.items[i];
      }
    }
    return null;
  }

  function jumpTo(id) {
    var target = model.byId[id];
    if (!target) {
      return;
    }
    if (!visible.some(function (item) { return item.id === id; })) {
      view = Object.assign(M.emptyView(), { scope: 'all', sort: view.sort });
      saveViewSoon();
      renderAll();
    }
    selectItem(id, { focus: true, details: true });
  }

  async function openDocument(item) {
    if (typeof P.openRawLink !== 'function') {
      return;
    }
    openError = '';
    try {
      await P.openRawLink(absPath(item.path));
    } catch (error) {
      openError = errorText(error);
    }
    var note = detailsOpen ? $('openError') : null;
    if (note) {
      note.textContent = openError;
    } else if (openError !== '') {
      showMessage('Could not open ' + item.path + ': ' + openError);
    }
  }

  function showDetails(id) {
    hideRowMenu();
    selectItem(id, { focus: false, details: true });
  }

  // ---------------------------------------------------------------- row context menu

  var menuItem = null;

  function showRowMenu(event, item) {
    event.preventDefault();
    selectItem(item.id, { focus: false, details: false });
    menuItem = item;
    var menu = $('rowMenu');
    menu.hidden = false;
    var x = event.clientX;
    var y = event.clientY;
    if (x === 0 && y === 0) {
      // Opened from the keyboard (context-menu key or Shift+F10): place it under the row.
      var rect = event.currentTarget.getBoundingClientRect();
      x = rect.left + 24;
      y = rect.bottom;
    }
    menu.style.left = Math.max(0, Math.min(x, window.innerWidth - menu.offsetWidth - 4)) + 'px';
    menu.style.top = Math.max(0, Math.min(y, window.innerHeight - menu.offsetHeight - 4)) + 'px';
    menu.querySelector('button').focus();
  }

  function hideRowMenu(refocus) {
    var menu = $('rowMenu');
    if (menu.hidden) {
      return;
    }
    menu.hidden = true;
    menuItem = null;
    var row = rowFor(selectedId);
    if (refocus && row) {
      row.focus();
    }
  }

  function wireRowMenu() {
    var menu = $('rowMenu');
    $('menuDetails').addEventListener('click', function () {
      var item = menuItem;
      hideRowMenu(false);
      if (item) {
        showDetails(item.id);
      }
    });
    $('menuOpen').addEventListener('click', function () {
      var item = menuItem;
      hideRowMenu(true);
      if (item) {
        openDocument(item);
      }
    });
    menu.addEventListener('keydown', function (event) {
      var buttons = Array.prototype.slice.call(menu.querySelectorAll('button'));
      var index = buttons.indexOf(document.activeElement);
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        var step = event.key === 'ArrowDown' ? 1 : -1;
        buttons[(index + step + buttons.length) % buttons.length].focus();
      } else if (event.key === 'Escape' || event.key === 'Tab') {
        hideRowMenu(true);
      } else {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
    });
    document.addEventListener('mousedown', function (event) {
      if (!menu.contains(event.target)) {
        hideRowMenu(false);
      }
    });
    window.addEventListener('blur', function () { hideRowMenu(false); });
    window.addEventListener('resize', function () { hideRowMenu(false); });
    $('rows').closest('.grid-wrap').addEventListener('scroll', function () { hideRowMenu(false); });
  }

  function idButton(id) {
    if (model.byId[id]) {
      return el('button', { type: 'button', class: 'link', onclick: function () { jumpTo(id); }, text: id });
    }
    return el('span', { class: 'error', title: 'not found', text: id });
  }

  function fieldRows(item) {
    var rows = [
      ['id', item.id], ['kind', item.kind], ['status', item.status], ['epic', item.epic], ['priority', item.priority],
      ['phase', item.phase === null ? '' : String(item.phase)], ['dependsOn', item.dependsOn.join(', ')],
      ['notBefore', item.notBefore], ['created', item.created], ['updated', item.updated], ['completed', item.completed],
      ['tags', item.tags.join(', ')],
    ].filter(function (pair) { return pair[1] !== ''; });
    Object.keys(item.extra).forEach(function (key) {
      var value = item.extra[key];
      rows.push([key, Array.isArray(value) ? value.join(', ') : String(value)]);
    });
    return rows;
  }

  // Static icon geometry (16x16, stroked with currentColor so it follows the theme).
  var ICON_OPEN = 'M9 2.5h4.5V7M13.5 2.5 7.5 8.5M12 9.5v3.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-8a.5.5 0 0 1 .5-.5H7';
  var ICON_CLOSE = 'M3.5 3.5l9 9M12.5 3.5l-9 9';

  function iconButton(pathData, label, onclick) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('aria-hidden', 'true');
    var path = document.createElementNS(ns, 'path');
    path.setAttribute('d', pathData);
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.3');
    path.setAttribute('stroke-linecap', 'round');
    path.setAttribute('stroke-linejoin', 'round');
    svg.appendChild(path);
    var button = el('button', { type: 'button', class: 'icon-btn', title: label, 'aria-label': label, onclick: onclick });
    button.appendChild(svg);
    return button;
  }

  function renderDetails() {
    var pane = $('details');
    var item = selectedItem();
    if (!detailsOpen || !item) {
      if (pane.open) {
        pane.close();
      }
      pane.replaceChildren();
      return;
    }
    pane.replaceChildren();
    if (!pane.open) {
      pane.showModal();
    }
    var token = ++detailsToken;
    // Fixed header (title, open error, icon buttons); everything after it goes into the scrolling body.
    var header = el('div', { class: 'details-header' });
    header.appendChild(el('h2', null, item.id + ': ' + item.title + ' ', statusChip(item.status, item.kind)));
    header.appendChild(el('span', { id: 'openError', class: 'error', role: 'status', text: openError }));
    if (typeof P.openRawLink === 'function') {
      header.appendChild(iconButton(ICON_OPEN, 'Open in new tab', function () {
        openDocument(item).then(function () {
          if (openError === '') {
            closeDetails();
          }
        });
      }));
    }
    var closeButton = iconButton(ICON_CLOSE, 'Close (Escape)', closeDetails);
    closeButton.id = 'detailsClose';
    header.appendChild(closeButton);
    pane.appendChild(header);
    var scroller = el('div', { class: 'details-body' });
    pane.appendChild(scroller);
    pane = scroller;
    pane.appendChild(el('div', { class: 'path', text: item.path }));
    if (item.warnings.length > 0) {
      var warnList = el('ul', { class: 'warnings' });
      item.warnings.forEach(function (warning) { warnList.appendChild(el('li', { text: warning })); });
      pane.appendChild(warnList);
    }
    var table = el('table', { class: 'fields' });
    fieldRows(item).forEach(function (pair) {
      table.appendChild(el('tr', null, el('th', { scope: 'row', text: pair[0] }), el('td', { text: pair[1] })));
    });
    pane.appendChild(table);
    if (item.kind === 'task' && item.epic !== '') {
      pane.appendChild(el('h3', { class: 'sub', text: 'Epic' }));
      pane.appendChild(el('div', null, idButton(item.epic), item.epicTitle ? ' ' + item.epicTitle : ''));
    }
    if (item.dependsOn.length > 0) {
      pane.appendChild(el('h3', { class: 'sub', text: 'Depends on' }));
      var deps = el('ul', { class: 'rel-list' });
      item.dependsOn.forEach(function (id) {
        var target = model.byId[id];
        deps.appendChild(el('li', null, idButton(id), target ? ' ' + target.title + ' ' : '', target ? statusChip(target.status, target.kind) : null));
      });
      pane.appendChild(deps);
    }
    if (item.kind === 'epic') {
      pane.appendChild(el('h3', { class: 'sub', text: 'Tasks' }));
      var tasks = model.items.filter(function (other) { return other.kind === 'task' && other.epic === item.id; });
      tasks.sort(function (a, b) { return M.compareIds(a.id, b.id); });
      var taskList = el('ul', { class: 'rel-list' });
      tasks.forEach(function (task) {
        taskList.appendChild(el('li', null, idButton(task.id), ' ' + task.title + ' ', statusChip(task.status, task.kind)));
      });
      pane.appendChild(tasks.length > 0 ? taskList : el('div', { class: 'muted', text: 'No tasks.' }));
    }
    var body = el('div', { class: 'md' }, el('span', { class: 'muted', text: 'Loading...' }));
    pane.appendChild(body);
    P.readFile(absPath(item.path)).then(function (text) {
      if (token !== detailsToken) {
        return;
      }
      var lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
      var start = M.parseFrontmatter(text).bodyLine;
      renderMarkdown(lines.slice(start).join('\n'), body, item.path.split('/').slice(0, -1).join('/'));
    }, function (error) {
      if (token === detailsToken) {
        body.replaceChildren(el('span', { class: 'error', text: 'Could not read the document: ' + errorText(error) }));
      }
    });
  }

  function closeDetails() {
    detailsOpen = false;
    renderDetails();
  }

  function wireDetails() {
    var pane = $('details');
    // Escape (native dialog cancel), the Close button and a click outside all end here.
    pane.addEventListener('close', function () {
      if (detailsOpen) {
        detailsOpen = false;
        pane.replaceChildren();
      }
      var row = rowFor(selectedId);
      if (row) {
        row.focus();
      }
    });
    pane.addEventListener('click', function (event) {
      if (event.target !== pane) {
        return;
      }
      var rect = pane.getBoundingClientRect();
      var inside = event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
      if (!inside) {
        closeDetails();
      }
    });
  }

  // ---------------------------------------------------------------- actions

  function renderAll() {
    renderHeader();
    renderToolbar();
    renderHead();
    renderGrid();
    renderDetails();
  }

  function setScope(scope) {
    view.scope = scope;
    saveViewSoon();
    renderAll();
  }

  function clearFilters() {
    view = Object.assign(M.emptyView(), { scope: view.scope, sort: view.sort });
    $('search').value = '';
    saveViewSoon();
    renderAll();
  }

  function moveSelection(delta) {
    if (visible.length === 0) {
      return;
    }
    var index = -1;
    visible.forEach(function (item, i) { if (item.id === selectedId) { index = i; } });
    var next = delta === 'first' ? 0 : delta === 'last' ? visible.length - 1 : Math.max(0, Math.min(visible.length - 1, (index < 0 ? 0 : index) + delta));
    selectItem(visible[next].id, { focus: true, details: false });
  }

  function isTyping(target) {
    return target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA');
  }

  function wire() {
    wireDetails();
    wireRowMenu();
    $('scopeActive').addEventListener('click', function () { setScope('active'); });
    $('scopeAll').addEventListener('click', function () { setScope('all'); });
    $('rescan').addEventListener('click', function () { scan(); });
    $('warnBtn').addEventListener('click', function () {
      view.onlyWarnings = !view.onlyWarnings;
      renderAll();
    });
    $('clear').addEventListener('click', clearFilters);
    $('search').addEventListener('input', function (event) {
      view.text = event.target.value;
      saveViewSoon();
      renderAll();
    });
    $('search').addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && event.target.value !== '') {
        event.target.value = '';
        view.text = '';
        saveViewSoon();
        renderAll();
        event.stopPropagation();
      }
    });
    $('kind').addEventListener('change', function (event) {
      view.kind = event.target.value;
      saveViewSoon();
      renderAll();
    });
    $('group').addEventListener('change', function (event) {
      groupByEpic = event.target.checked;
      saveViewSoon();
      renderAll();
    });
    $('tabGrid').addEventListener('click', function () { setTab('grid'); });
    $('tabDash').addEventListener('click', function () { setTab('dash'); });
    $('rows').addEventListener('keydown', function (event) {
      var item = selectedItem();
      if (event.key === 'ArrowDown') {
        moveSelection(1);
      } else if (event.key === 'ArrowUp') {
        moveSelection(-1);
      } else if (event.key === 'Home') {
        moveSelection('first');
      } else if (event.key === 'End') {
        moveSelection('last');
      } else if ((event.key === 'Enter' || event.key === ' ') && item && !event.ctrlKey && !event.metaKey) {
        showDetails(item.id);
      } else {
        return;
      }
      event.preventDefault();
    });
    document.addEventListener('keydown', function (event) {
      if (currentTab !== 'grid') {
        return;
      }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && selectedItem()) {
        openDocument(selectedItem());
        event.preventDefault();
      } else if (detailsOpen) {
        return; // the modal dialog owns the keyboard
      } else if (!event.ctrlKey && !event.metaKey && !event.altKey && !isTyping(event.target)) {
        if (event.key === '/') {
          $('search').focus();
          event.preventDefault();
        } else if (event.key === 'a' && event.target.tagName !== 'SUMMARY') {
          setScope(view.scope === 'active' ? 'all' : 'active');
          event.preventDefault();
        }
      }
    });
    document.addEventListener('click', function (event) {
      document.querySelectorAll('details.facet[open]').forEach(function (details) {
        if (!details.contains(event.target)) {
          details.removeAttribute('open');
        }
      });
    });
  }

  function setTab(tab) {
    currentTab = tab;
    $('tabGrid').setAttribute('aria-selected', String(tab === 'grid'));
    $('tabDash').setAttribute('aria-selected', String(tab === 'dash'));
    $('gridView').hidden = tab !== 'grid' || !$('pickPanel').hidden;
    $('dashView').hidden = tab !== 'dash';
  }

  // ---------------------------------------------------------------- dashboard tab

  async function startDashboard() {
    var body = $('dashBody');
    var show = function (text) { renderMarkdown(text, body, ''); };
    var content;
    try {
      content = await P.host.getContent();
    } catch {
      // Not the editor of a document (a plain tab): there is no dashboard text.
      body.appendChild(el('p', { class: 'muted', text: 'The dashboard text is available when this board is opened as the editor of doc/active-work.md (Open With... > Persephone Board).' }));
      return;
    }
    show(content);
    // Not called for this board's own writes (it makes none): a change comes from the host (the user edits the file).
    P.host.onContentChange(function (next) { show(next); });
  }

  // ---------------------------------------------------------------- bootstrap

  // The doc folder is the folder of the hosted active-work.md, else the folder saved from an earlier pick. Access to it is
  // checked without prompting; when it is missing the user is asked once to choose the repository folder.
  async function candidateFolder() {
    var hosted;
    try {
      hosted = await P.getFilePath();
    } catch { /* not a file editor */ }
    if (typeof hosted === 'string' && hosted !== '') {
      return M.normalizeSeparators(hosted).split('/').slice(0, -1).join('/');
    }
    try {
      var saved = await P.storage.get(DOC_FOLDER_KEY);
      return typeof saved === 'string' ? saved : '';
    } catch {
      return '';
    }
  }

  async function hasReadAccess(folder) {
    if (folder === '') {
      return false;
    }
    try {
      return (await P.getFileAccess(folder)).read === true;
    } catch {
      return false;
    }
  }

  function showPicker(candidate, problem) {
    $('pickPanel').hidden = false;
    $('gridView').hidden = true;
    $('pickError').textContent = problem || '';
    $('pickText').textContent = candidate === ''
      ? 'This board reads the task documents (doc/tasks, doc/epics) of a repository. Choose the repository folder; the board asks once and remembers it.'
      : 'This board needs read access to ' + candidate + '. Choose the repository folder; the board asks once and remembers it.';
  }

  async function pickFolder(candidate) {
    $('pickError').textContent = '';
    try {
      var picked = await P.openFolderDialog({ title: 'Choose the repository folder', defaultPath: candidate === '' ? undefined : candidate.replace(/[\\/]doc$/i, '') });
      var folder = picked && picked[0];
      if (!folder) {
        return;
      }
      // A repository folder holds doc/; a folder that is already the doc folder is accepted as it is.
      var docFolder = /(^|[\\/])doc$/i.test(folder) ? folder : M.joinPath(folder, 'doc');
      if (!(await P.rememberFolder(folder))) {
        $('pickError').textContent = 'Access to that folder was not granted.';
        return;
      }
      await P.storage.set(DOC_FOLDER_KEY, docFolder).then(undefined, function () { /* asked again next time */ });
      $('pickPanel').hidden = true;
      $('gridView').hidden = false;
      await beginScan(docFolder);
    } catch (error) {
      $('pickError').textContent = 'Could not use that folder: ' + errorText(error);
    }
  }

  var unwatch = null;

  function relevantChange(path) {
    var rel = M.toRelative(base, path);
    if (rel === null) {
      return false;
    }
    return /^tasks\/.+\/README\.md$/i.test(rel) || /^epics\/[^/]+\.md$/i.test(rel);
  }

  async function beginScan(folder) {
    base = M.normalizeSeparators(folder);
    baseKnown = true;
    await scan();
    if (unwatch) {
      unwatch();
      unwatch = null;
    }
    try {
      unwatch = await P.watch(base, function (batch) {
        if (batch.ended) {
          $('liveNote').hidden = false;
        } else if (batch.rescan === true || batch.changes.some(function (change) { return relevantChange(change.path); })) {
          scan();
        }
      }, { recursive: true });
    } catch {
      $('liveNote').hidden = false;
    }
  }

  async function start() {
    wire();
    renderHead();
    try {
      loadView(await P.storage.get(VIEW_KEY));
    } catch { /* view not remembered */ }
    $('search').value = view.text;
    $('pickBtn').addEventListener('click', function () { pickFolder(pickCandidate); });
    pickCandidate = await candidateFolder();
    // The dashboard links resolve against the doc folder; the dashboard text needs no folder access.
    startDashboard();
    var docFolder = pickCandidate;
    if (docFolder !== '' && await hasReadAccess(docFolder)) {
      await beginScan(docFolder);
      return;
    }
    // Tab mode (no hosted file, nothing saved), a revoked grant, or a first run.
    showPicker(pickCandidate, '');
    renderAll();
  }

  var pickCandidate = '';

  start().catch(function (error) {
    showMessage('The board failed to start: ' + errorText(error));
  });
})();
