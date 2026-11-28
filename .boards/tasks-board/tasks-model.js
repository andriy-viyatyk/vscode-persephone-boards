// Pure model of the Tasks board: frontmatter parser, normalisation, filters, sort, counts.
// No DOM and no host API, so it runs under Node (unit tests) and in the page (window.TasksModel).
// Plain ES2019, no build step.
(function () {
'use strict';

var MAX_FRONTMATTER_LINES = 64;
var KNOWN_KEYS = ['id', 'kind', 'title', 'status', 'epic', 'priority', 'phase', 'dependsOn', 'notBefore', 'created', 'updated', 'completed', 'tags'];
var TASK_STATUS_ORDER = ['implementing', 'implemented', 'ready', 'planned', 'done', 'abandoned'];
var EPIC_STATUS_ORDER = ['active', 'planned', 'done', 'abandoned'];
var ACTIVE_TASK_STATUSES = ['planned', 'ready', 'implementing', 'implemented'];
var ACTIVE_EPIC_STATUSES = ['planned', 'active'];
var PRIORITY_ORDER = ['high', 'medium', 'low'];
var NONE = '(none)';

// ---------------------------------------------------------------- frontmatter

// Splits `inner` on commas that are outside quotes. Returns null when a quote is left open.
function splitFlowList(inner) {
  var items = [];
  var current = '';
  var quote = '';
  for (var i = 0; i < inner.length; i++) {
    var ch = inner[i];
    if (quote) {
      current += ch;
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) {
        current += inner[++i];
      } else if (ch === quote) {
        if (quote === "'" && inner[i + 1] === "'") {
          current += inner[++i];
        } else {
          quote = '';
        }
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ',') {
      items.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  if (quote) {
    return null;
  }
  items.push(current);
  return items;
}

// Parses one scalar. Returns { ok, value }; on a syntax problem ok is false and value is the raw text.
function parseScalar(raw, inList) {
  var text = raw.trim();
  if (text.charAt(0) === '"') {
    var out = '';
    for (var i = 1; i < text.length; i++) {
      var ch = text[i];
      if (ch === '\\' && (text[i + 1] === '"' || text[i + 1] === '\\')) {
        out += text[++i];
      } else if (ch === '"') {
        var rest = text.slice(i + 1).trim();
        if (rest === '' || (!inList && rest.charAt(0) === '#')) {
          return { ok: true, value: out };
        }
        return { ok: false, value: text };
      } else {
        out += ch;
      }
    }
    return { ok: false, value: text };
  }
  if (text.charAt(0) === "'") {
    var single = '';
    for (var j = 1; j < text.length; j++) {
      if (text[j] === "'") {
        if (text[j + 1] === "'") {
          single += "'";
          j++;
        } else {
          var tail = text.slice(j + 1).trim();
          if (tail === '' || (!inList && tail.charAt(0) === '#')) {
            return { ok: true, value: single };
          }
          return { ok: false, value: text };
        }
      } else {
        single += text[j];
      }
    }
    return { ok: false, value: text };
  }
  return { ok: true, value: inList ? text : text.replace(/\s#.*$/, '').trim() };
}

function parseValue(raw, lineNo, warnings) {
  var text = raw.trim();
  if (text.charAt(0) === '[') {
    var body = text.replace(/\s#.*$/, '').trim();
    if (body.charAt(body.length - 1) !== ']') {
      warnings.push('line ' + lineNo + ': unterminated list');
      return text;
    }
    var inner = body.slice(1, -1);
    if (inner.trim() === '') {
      return [];
    }
    var parts = splitFlowList(inner);
    if (!parts) {
      warnings.push('line ' + lineNo + ': unterminated quote');
      return text;
    }
    var list = [];
    for (var i = 0; i < parts.length; i++) {
      var item = parseScalar(parts[i], true);
      if (!item.ok) {
        warnings.push('line ' + lineNo + ': unterminated quote');
        return text;
      }
      list.push(item.value);
    }
    return list;
  }
  var scalar = parseScalar(text, false);
  if (!scalar.ok) {
    warnings.push('line ' + lineNo + ': unterminated quote');
  }
  return scalar.value;
}

// Whole file text in, { data, warnings, bodyLine } out. `bodyLine` is the index of the first line after the block.
function parseFrontmatter(input) {
  var text = String(input).replace(/^\uFEFF/, '');
  var lines = text.split(/\r?\n/);
  var warnings = [];
  var data = {};
  if (lines[0].replace(/\s+$/, '') !== '---') {
    return { data: data, warnings: ['no frontmatter'], bodyLine: 0 };
  }
  var end = -1;
  var limit = Math.min(lines.length, MAX_FRONTMATTER_LINES);
  for (var i = 1; i < limit; i++) {
    if (lines[i].replace(/\s+$/, '') === '---') {
      end = i;
      break;
    }
  }
  if (end < 0) {
    return { data: data, warnings: ['no frontmatter'], bodyLine: 0 };
  }
  for (var n = 1; n < end; n++) {
    var line = lines[n];
    if (line.trim() === '' || line.trim().charAt(0) === '#') {
      continue;
    }
    var match = /^([A-Za-z_][\w-]*):(?:[ \t]+(.*))?$/.exec(line.replace(/\s+$/, ''));
    if (!match) {
      warnings.push('line ' + (n + 1) + ': unsupported YAML');
      continue;
    }
    var key = match[1];
    if (Object.prototype.hasOwnProperty.call(data, key)) {
      warnings.push('line ' + (n + 1) + ': duplicate key ' + key);
    }
    data[key] = parseValue(match[2] === undefined ? '' : match[2], n + 1, warnings);
  }
  return { data: data, warnings: warnings, bodyLine: end + 1 };
}

// ---------------------------------------------------------------- items

function asString(value) {
  return typeof value === 'string' ? value : '';
}

function asList(value) {
  if (Array.isArray(value)) {
    return value.map(String);
  }
  if (typeof value === 'string' && value !== '') {
    return [value];
  }
  return [];
}

function pathSegments(path) {
  return String(path).replace(/\\/g, '/').split('/').filter(function (part) { return part !== ''; });
}

// The id a document's location implies: the folder of a task document, the file name of an epic document.
function idFromPath(path) {
  var parts = pathSegments(path);
  var file = parts.length ? parts[parts.length - 1] : '';
  var folder = parts.length > 1 ? parts[parts.length - 2] : '';
  var match = /^(US-\d+|EPIC-\d+)/i.exec(/^readme\.md$/i.test(file) ? folder : file);
  return match ? match[1].toUpperCase() : '';
}

// Documents of the board: not under a "_" folder (the task template), and epic files are named EPIC-###*.md
// (`epics/completed.md` has no frontmatter and is not a document). `path` is relative to the doc folder.
function isDocumentPath(path) {
  var parts = pathSegments(path);
  if (parts.some(function (part) { return part.charAt(0) === '_'; })) {
    return false;
  }
  return parts.indexOf('epics') < 0 || /^EPIC-\d+/i.test(parts[parts.length - 1] || '');
}

function kindFromPath(path) {
  var parts = pathSegments(path);
  if (parts.indexOf('epics') >= 0) {
    return 'epic';
  }
  if (parts.indexOf('tasks') >= 0) {
    return 'task';
  }
  return 'unknown';
}

function firstHeading(lines, from) {
  for (var i = from; i < lines.length; i++) {
    var match = /^#\s+(.+?)\s*$/.exec(lines[i]);
    if (match) {
      return match[1];
    }
  }
  return '';
}

// doc: { path, text } or { path, error } when the file could not be read.
function normalizeItem(doc) {
  var warnings = [];
  var item = {
    key: doc.path, path: doc.path, kind: 'unknown', id: '', title: '', status: '', epic: '', priority: '', phase: null,
    dependsOn: [], notBefore: '', created: '', updated: '', completed: '', tags: [], extra: {}, warnings: warnings,
    order: 0, scheduled: false, due: false, blockedBy: [], epicTitle: '', progress: null,
  };
  var pathId = idFromPath(doc.path);
  var parsed;
  var lines = [];
  var hasBlock = false;
  if (typeof doc.text === 'string') {
    parsed = parseFrontmatter(doc.text);
    lines = doc.text.replace(/^\uFEFF/, '').split(/\r?\n/);
    Array.prototype.push.apply(warnings, parsed.warnings);
    hasBlock = parsed.warnings.indexOf('no frontmatter') < 0;
  } else {
    parsed = { data: {}, warnings: [], bodyLine: 0 };
    warnings.push('could not be read: ' + asString(doc.error));
  }
  var data = parsed.data;
  var kind = asString(data.kind);
  if (kind === 'task' || kind === 'epic') {
    item.kind = kind;
  } else {
    item.kind = kindFromPath(doc.path);
    if (hasBlock) {
      warnings.push(kind === '' ? 'missing kind' : 'unknown kind "' + kind + '"');
    }
  }
  item.id = asString(data.id);
  if (item.id === '') {
    item.id = pathId;
    if (hasBlock) {
      warnings.push('missing id');
    }
  } else if (pathId !== '' && item.id.toUpperCase() !== pathId) {
    warnings.push('id ' + item.id + ' does not match its location (' + pathId + ')');
  }
  item.title = asString(data.title);
  if (item.title === '') {
    var heading = firstHeading(lines, parsed.bodyLine);
    item.title = heading !== '' ? heading : item.id;
    if (hasBlock) {
      warnings.push('missing title');
    }
  }
  item.status = asString(data.status);
  var order = item.kind === 'epic' ? EPIC_STATUS_ORDER : TASK_STATUS_ORDER;
  if (hasBlock) {
    if (item.status === '') {
      warnings.push('missing status');
    } else if (item.kind !== 'unknown' && order.indexOf(item.status) < 0) {
      warnings.push('unknown status "' + item.status + '"');
    }
  }
  item.epic = asString(data.epic);
  item.priority = asString(data.priority);
  if (item.priority !== '' && PRIORITY_ORDER.indexOf(item.priority) < 0) {
    warnings.push('unknown priority "' + item.priority + '"');
  }
  if (data.phase !== undefined && data.phase !== '') {
    var phase = Number(data.phase);
    item.phase = isFinite(phase) ? phase : null;
    if (item.phase === null) {
      warnings.push('phase is not a number');
    }
  }
  item.dependsOn = asList(data.dependsOn);
  item.tags = asList(data.tags);
  item.notBefore = asString(data.notBefore);
  item.created = asString(data.created);
  item.updated = asString(data.updated);
  item.completed = asString(data.completed);
  Object.keys(data).forEach(function (key) {
    if (KNOWN_KEYS.indexOf(key) < 0) {
      item.extra[key] = data[key];
    }
  });
  return item;
}

function localToday() {
  var now = new Date();
  var pad = function (value) { return (value < 10 ? '0' : '') + value; };
  return now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
}

function isActive(item) {
  if (item.kind === 'epic') {
    return ACTIVE_EPIC_STATUSES.indexOf(item.status) >= 0 || EPIC_STATUS_ORDER.indexOf(item.status) < 0;
  }
  return ACTIVE_TASK_STATUSES.indexOf(item.status) >= 0 || TASK_STATUS_ORDER.indexOf(item.status) < 0;
}

function statusRank(item) {
  var order = item.kind === 'epic' ? EPIC_STATUS_ORDER : TASK_STATUS_ORDER;
  var index = order.indexOf(item.status);
  return index < 0 ? order.length : index;
}

// docs: [{ path, text } | { path, error }]; today: 'YYYY-MM-DD' (default: local date).
function buildModel(docs, today) {
  var day = today || localToday();
  var items = docs.map(function (doc, index) {
    var item = normalizeItem(doc);
    item.order = index;
    return item;
  });
  var byId = {};
  var idCounts = {};
  items.forEach(function (item) {
    if (item.id !== '') {
      idCounts[item.id] = (idCounts[item.id] || 0) + 1;
      byId[item.id] = byId[item.id] || item;
    }
  });
  var epicCounts = {};
  items.forEach(function (item) {
    if (item.id !== '' && idCounts[item.id] > 1) {
      item.warnings.push('duplicate id ' + item.id);
    }
    item.scheduled = item.kind === 'task' && item.status === 'planned' && item.notBefore !== '';
    item.due = item.scheduled && item.notBefore <= day;
    if (item.kind === 'task' && item.epic !== '') {
      var epic = byId[item.epic];
      if (!epic || epic.kind !== 'epic') {
        item.warnings.push('epic ' + item.epic + ' not found');
      } else {
        item.epicTitle = epic.title;
        var counts = epicCounts[epic.id] || (epicCounts[epic.id] = { total: 0, byStatus: {} });
        counts.total++;
        counts.byStatus[item.status] = (counts.byStatus[item.status] || 0) + 1;
      }
    }
    if (item.kind === 'task') {
      item.dependsOn.forEach(function (dep) {
        var target = byId[dep];
        if (!target) {
          item.warnings.push('dependency ' + dep + ' not found');
        } else if (target.status !== 'implemented' && target.status !== 'done') {
          item.blockedBy.push(dep);
        }
      });
    }
  });
  items.forEach(function (item) {
    if (item.kind === 'epic') {
      var counts = epicCounts[item.id] || { total: 0, byStatus: {} };
      item.progress = { done: counts.byStatus.done || 0, total: counts.total, byStatus: counts.byStatus };
    }
  });
  return {
    items: items,
    byId: byId,
    today: day,
    summary: {
      tasks: items.filter(function (item) { return item.kind === 'task'; }).length,
      epics: items.filter(function (item) { return item.kind === 'epic'; }).length,
      active: items.filter(isActive).length,
      withWarnings: items.filter(function (item) { return item.warnings.length > 0; }).length,
    },
  };
}

// ---------------------------------------------------------------- sort

// 'US-9' before 'US-10': prefix as text, number as a number.
function compareIds(a, b) {
  var left = /^(.*?)-?(\d+)(.*)$/.exec(a);
  var right = /^(.*?)-?(\d+)(.*)$/.exec(b);
  if (left && right) {
    if (left[1] !== right[1]) {
      return left[1] < right[1] ? -1 : 1;
    }
    var diff = Number(left[2]) - Number(right[2]);
    if (diff !== 0) {
      return diff < 0 ? -1 : 1;
    }
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareText(a, b) {
  var x = a.toLowerCase();
  var y = b.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

function priorityRank(item) {
  var index = PRIORITY_ORDER.indexOf(item.priority);
  return index < 0 ? PRIORITY_ORDER.length : index;
}

// Ascending comparison of two items on one column; ties are broken by the caller.
function compareColumn(a, b, col) {
  switch (col) {
    case 'id': return compareIds(a.id, b.id);
    case 'kind': return compareText(a.kind, b.kind);
    case 'title': return compareText(a.title, b.title);
    case 'status': return statusRank(a) - statusRank(b) || (a.kind === b.kind ? 0 : a.kind === 'epic' ? -1 : 1);
    case 'epic': {
      var left = a.kind === 'epic' ? a.id : a.epic;
      var right = b.kind === 'epic' ? b.id : b.epic;
      if (left === '' || right === '') {
        return left === right ? 0 : left === '' ? 1 : -1;
      }
      return compareIds(left, right);
    }
    case 'priority': return priorityRank(a) - priorityRank(b);
    case 'deps': return a.dependsOn.length - b.dependsOn.length;
    case 'updated': return a.updated < b.updated ? -1 : a.updated > b.updated ? 1 : 0;
    default: return 0;
  }
}

function compareItems(a, b, sort) {
  var col = (sort && sort.col) || 'status';
  var dir = sort && sort.dir === 'desc' ? -1 : 1;
  var result = compareColumn(a, b, col) * dir;
  if (result !== 0) {
    return result;
  }
  if (col === 'status') {
    result = compareColumn(b, a, 'updated');
    if (result !== 0) {
      return result;
    }
  }
  return compareIds(a.id, b.id) || a.order - b.order;
}

// ---------------------------------------------------------------- view

function emptyView() {
  return { scope: 'active', kind: 'all', status: [], epic: [], priority: [], text: '', onlyWarnings: false, sort: { col: 'status', dir: 'asc' } };
}

function toSet(values) {
  if (values instanceof Set) {
    return values;
  }
  return new Set(Array.isArray(values) ? values : []);
}

function epicValue(item) {
  return item.kind === 'epic' ? item.id : item.epic || NONE;
}

function priorityValue(item) {
  return item.priority || NONE;
}

function searchText(item) {
  return [item.id, item.title, item.kind === 'epic' ? item.id : item.epic, item.status, item.tags.join(' ')].join(' ').toLowerCase();
}

function passes(item, view, skip) {
  if (skip !== 'scope' && view.scope !== 'all' && !isActive(item)) {
    return false;
  }
  if (skip !== 'kind' && view.kind && view.kind !== 'all' && item.kind !== view.kind) {
    return false;
  }
  var status = toSet(view.status);
  if (skip !== 'status' && status.size > 0 && !status.has(item.status)) {
    return false;
  }
  var epic = toSet(view.epic);
  if (skip !== 'epic' && epic.size > 0 && !epic.has(epicValue(item))) {
    return false;
  }
  var priority = toSet(view.priority);
  if (skip !== 'priority' && priority.size > 0 && !priority.has(priorityValue(item))) {
    return false;
  }
  if (view.onlyWarnings && item.warnings.length === 0) {
    return false;
  }
  var words = String(view.text || '').toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    var haystack = searchText(item);
    for (var i = 0; i < words.length; i++) {
      if (haystack.indexOf(words[i]) < 0) {
        return false;
      }
    }
  }
  return true;
}

function applyView(items, view) {
  return items.filter(function (item) { return passes(item, view, ''); }).sort(function (a, b) { return compareItems(a, b, view.sort); });
}

function rankIn(list, value) {
  var index = list.indexOf(value);
  return index < 0 ? list.length : index;
}

// Options of one facet ('status' | 'epic' | 'priority') with counts over the items that pass the OTHER filters.
// Selected values stay listed (count 0) so they can be unchecked.
function facetCounts(items, view, facet) {
  var counts = new Map();
  items.forEach(function (item) {
    if (!passes(item, view, facet)) {
      return;
    }
    var value = facet === 'status' ? item.status || NONE : facet === 'epic' ? epicValue(item) : priorityValue(item);
    counts.set(value, (counts.get(value) || 0) + 1);
  });
  toSet(view[facet]).forEach(function (value) {
    if (!counts.has(value)) {
      counts.set(value, 0);
    }
  });
  var statusOrder = TASK_STATUS_ORDER.concat(EPIC_STATUS_ORDER.filter(function (s) { return TASK_STATUS_ORDER.indexOf(s) < 0; }));
  var values = Array.from(counts.keys());
  values.sort(function (a, b) {
    if (facet === 'status') {
      return rankIn(statusOrder, a) - rankIn(statusOrder, b) || compareText(a, b);
    }
    if (facet === 'priority') {
      return rankIn(PRIORITY_ORDER, a) - rankIn(PRIORITY_ORDER, b);
    }
    if (a === NONE || b === NONE) {
      return a === b ? 0 : a === NONE ? 1 : -1;
    }
    return compareIds(a, b);
  });
  return values.map(function (value) { return { value: value, count: counts.get(value) }; });
}

function hasActiveFilters(view) {
  return (view.kind && view.kind !== 'all') || toSet(view.status).size > 0 || toSet(view.epic).size > 0 ||
    toSet(view.priority).size > 0 || String(view.text || '').trim() !== '' || !!view.onlyWarnings;
}

// Epic rows each followed by their tasks (in list order), then the tasks whose epic is not in the list.
function groupByEpic(list) {
  var epicIds = new Set(list.filter(function (item) { return item.kind === 'epic'; }).map(function (item) { return item.id; }));
  var out = [];
  list.forEach(function (item) {
    if (item.kind === 'epic') {
      out.push(item);
      list.forEach(function (task) {
        if (task.kind !== 'epic' && task.epic === item.id) {
          out.push(task);
        }
      });
    }
  });
  list.forEach(function (item) {
    if (item.kind !== 'epic' && !epicIds.has(item.epic)) {
      out.push(item);
    }
  });
  return out;
}

// Inline markdown to tokens: code, bold, italic, link. Anything unbalanced or unknown stays text.
// Token: { type: 'text'|'code'|'bold'|'italic'|'link', text, target? } (link target is the raw text).
function tokenizeInline(input) {
  var text = String(input);
  var re = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(\[([^\]\n]*)\]\(([^)\s]*)\))|(\*[^*\s][^*\n]*?\*)/g;
  var tokens = [];
  var last = 0;
  var match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      tokens.push({ type: 'text', text: text.slice(last, match.index) });
    }
    if (match[1]) {
      tokens.push({ type: 'code', text: match[1].slice(1, -1) });
    } else if (match[2]) {
      tokens.push({ type: 'bold', text: match[2].slice(2, -2) });
    } else if (match[3]) {
      tokens.push({ type: 'link', text: match[4], target: match[5] });
    } else {
      tokens.push({ type: 'italic', text: match[6].slice(1, -1) });
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) {
    tokens.push({ type: 'text', text: text.slice(last) });
  }
  return tokens;
}

// Resolves a relative `*.md` link target against `dir` (a board path, '' for the root). Returns the board path, or
// null for anything absolute, with a scheme, with a backslash or control character, not markdown, or escaping above
// the root.
function resolveDocLink(dir, target) {
  var raw = String(target).replace(/[?#].*$/, '');
  if (raw === '' || /^[a-z][a-z0-9+.-]*:/i.test(raw) || raw.charAt(0) === '/' || raw.indexOf('\\') >= 0 || !/\.md$/i.test(raw)) {
    return null;
  }
  // eslint-disable-next-line no-control-regex
  if (/[\x00-\x1f]/.test(raw)) {
    return null;
  }
  var out = pathSegments(dir);
  var parts = raw.split('/');
  for (var i = 0; i < parts.length; i++) {
    if (parts[i] === '' || parts[i] === '.') {
      continue;
    }
    if (parts[i] === '..') {
      if (out.length === 0) {
        return null;
      }
      out.pop();
    } else {
      out.push(parts[i]);
    }
  }
  return out.join('/');
}

// Path helpers for the folder the user picked (a host path: `C:\\x\\doc` or `/x/doc`). The model itself only sees
// paths relative to that folder, with `/` separators.
function normalizeSeparators(path) {
  return String(path).replace(/\\/g, '/').replace(/\/+$/, '');
}

// Joins `dir` and a relative `/` path, keeping the separator style of `dir`.
function joinPath(dir, rel) {
  var backslash = String(dir).indexOf('\\') >= 0 && String(dir).indexOf('/') < 0;
  var sep = backslash ? '\\' : '/';
  var head = String(dir).replace(/[\\/]+$/, '');
  var tail = String(rel).split('/').filter(function (part) { return part !== ''; }).join(sep);
  return tail === '' ? head : head + sep + tail;
}

// The part of `path` below `base` with `/` separators, or null when `path` is not inside `base`.
// The comparison ignores case (Windows paths); a prefix match needs a separator after it.
function toRelative(base, path) {
  var b = normalizeSeparators(base);
  var p = normalizeSeparators(path);
  if (p.toLowerCase().indexOf(b.toLowerCase() + '/') !== 0) {
    return null;
  }
  return p.slice(b.length + 1);
}

var api = {
  joinPath: joinPath,
  toRelative: toRelative,
  normalizeSeparators: normalizeSeparators,
  tokenizeInline: tokenizeInline,
  resolveDocLink: resolveDocLink,
  NONE: NONE,
  TASK_STATUS_ORDER: TASK_STATUS_ORDER,
  EPIC_STATUS_ORDER: EPIC_STATUS_ORDER,
  parseFrontmatter: parseFrontmatter,
  isDocumentPath: isDocumentPath,
  normalizeItem: normalizeItem,
  buildModel: buildModel,
  isActive: isActive,
  statusRank: statusRank,
  compareIds: compareIds,
  compareItems: compareItems,
  emptyView: emptyView,
  applyView: applyView,
  facetCounts: facetCounts,
  hasActiveFilters: hasActiveFilters,
  groupByEpic: groupByEpic,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = api;
} else {
  window.TasksModel = api;
}
})();
