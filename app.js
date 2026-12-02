import { createFunderView } from './network.js';
import { makeNetworkControls } from './network-controls.js';

const $ = id => document.getElementById(id);
const graph = $('graph');
const canvas = $('connections');
const ctx = canvas.getContext('2d');
const search = $('search');
const results = $('search-results');
const inspector = $('inspector');
const category = $('category');
const first = $('first-program');
const second = $('second-program');
const ddfId = 'doris-duke-foundation';
const groups = {
  Arts: '#326f71',
  Environment: '#56713c',
  'Child Well-being': '#9e4e2d',
  'Medical Research': '#6f548e',
};
const colors = { primary: '#15634e', second: '#a04b25', shared: '#634599' };
const state = { mode: 'network', selected: null, keyboardNode: '', hover: '', pair: null };
const networkHistory = [];
let networkControls;
let networkProjection;
let networkView;
let syncFromDetail = false;
const points = new Map();
const buttons = new Map();
const toCurrency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 0, maximumFractionDigits: 3 });
let programs;
let funders;
let byId;
let edges;
let members;
let adjacent;
let orderedFunders;

function el(tag, text, className) {
  const item = document.createElement(tag);
  if (text != null) item.textContent = text;
  if (className) item.className = className;
  return item;
}

function option(value, label) {
  const item = el('option', label);
  item.value = value;
  return item;
}

function plural(count, noun) {
  return count + ' ' + noun + (count === 1 ? '' : 's');
}

function link(text, url) {
  if (!url) return null;
  const item = el('a', text, 'small-link');
  item.href = url;
  item.target = '_blank';
  item.rel = 'noopener';
  return item;
}

function pick(record, label, onPick = () => select(record, true)) {
  const button = el('button', null, 'pick');
  button.type = 'button';
  button.append(el('span', record.name), el('span', label));
  button.addEventListener('click', onPick);
  return button;
}

function makeNode(record) {
  const button = el('button', null, 'node node-' + record.type);
  button.type = 'button';
  button.dataset.id = record.id;
  const label = record.type === 'program' && record.shortName !== record.name
    ? record.shortName + ' — ' + record.name
    : record.name;
  button.setAttribute('aria-label', label + ', ' + record.type);
  button.setAttribute('aria-pressed', 'false');
  button.tabIndex = -1;

  if (record.type === 'program') {
    button.style.setProperty('--node-color', groups[record.group]);
    button.append(el('span', record.shortName, 'label'));
  }
  if (record.id === ddfId) button.classList.add('doris');
  button.append(el('span', null, 'pin'));
  button.addEventListener('click', () => {
    state.keyboardNode = record.id;
    if (state.mode === 'compare' && record.type === 'program') {
      if (record.id !== first.value) second.value = record.id;
      render();
    } else {
      select(record);
    }
  });
  button.addEventListener('focus', () => {
    state.keyboardNode = record.id;
    updateTabStop();
    showTip(record);
  });
  button.addEventListener('blur', () => hideTip(record.id));
  button.addEventListener('pointerenter', event => {
    if (event.pointerType !== 'touch') showTip(record);
  });
  button.addEventListener('pointerleave', () => {
    if (document.activeElement !== button) hideTip(record.id);
  });
  buttons.set(record.id, button);
  $('nodes').append(button);
}

const tip = el('span', null, 'node-tip');
tip.hidden = true;
tip.setAttribute('aria-hidden', 'true');
graph.append(tip);

function showTip(record) {
  const point = points.get(record.id);
  if (!point) return;
  state.hover = record.id;
  tip.textContent = record.name;
  tip.hidden = false;
  const half = tip.offsetWidth / 2 + 3;
  tip.style.left = Math.min(graph.clientWidth - half, Math.max(half, point.x)) + 'px';
  tip.style.top = Math.max(tip.offsetHeight + 1, point.y - 11) + 'px';
}

function hideTip(id) {
  if (id === state.hover) {
    state.hover = '';
    tip.hidden = true;
  }
}

function layout() {
  const width = graph.clientWidth;
  const height = graph.clientHeight;
  if (!width || !height) return;
  const ratio = Math.max(1, window.devicePixelRatio || 1);
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const programWidth = Math.min(222, Math.round(width * .43));
  const programEdge = programWidth - 6;
  const lastX = width - 15;
  const firstX = Math.round(width * .57);
  const columns = Math.min(8, Math.max(3, 1 + Math.floor((lastX - firstX) / 30)));
  const rows = Math.ceil(orderedFunders.length / columns);
  const ddf = { x: Math.round(width * .49), y: height * .5 };
  points.set(ddfId, ddf);
  programs.forEach((program, index) => {
    const y = 17 + index * (height - 34) / (programs.length - 1);
    const button = buttons.get(program.id);
    button.style.width = programWidth + 'px';
    button.style.left = '2px';
    button.style.top = y + 'px';
    points.set(program.id, { x: programEdge, y });
  });
  orderedFunders.forEach((funder, index) => {
    const row = Math.floor(index / columns);
    const col = index % columns;
    points.set(funder.id, {
      x: firstX + col * (lastX - firstX) / (columns - 1),
      y: 15 + row * (height - 30) / (rows - 1),
    });
  });
  for (const funder of funders) {
    const { x, y } = points.get(funder.id);
    const button = buttons.get(funder.id);
    button.style.left = x + 'px';
    button.style.top = y + 'px';
  }
  if (state.hover) showTip(byId.get(state.hover));
  paint();
}

function comparison() {
  const a = first.value;
  const b = second.value;
  const left = members.get(a);
  const right = members.get(b);
  const shared = new Set([...left].filter(id => right.has(id)));
  return { a, b, left, right, shared };
}

function scope() {
  const mode = state.mode;
  const filter = mode === 'explore' ? category.value : '';
  const visiblePrograms = new Set(programs.filter(p => !filter || p.group === filter).map(p => p.id));
  const visibleFunders = new Set(edges.filter(edge => visiblePrograms.has(edge.program)).map(edge => edge.funder));
  const active = new Map();
  if (mode === 'compare') {
    const { a, b, left, right, shared } = comparison();
    active.set(a, 'primary');
    active.set(b, 'second');
    for (const id of left) active.set(id, 'primary');
    for (const id of right) active.set(id, shared.has(id) ? 'shared' : 'second');
  } else if (state.selected) {
    const record = byId.get(state.selected);
    active.set(record.id, 'primary');
    const linked = record.type === 'program' ? members.get(record.id) : record.programIds;
    for (const id of linked) active.set(id, 'primary');
  }
  return { visiblePrograms, visibleFunders, active };
}

function paint() {
  if (!points.size) return;
  const { active, visiblePrograms } = scope();
  ctx.clearRect(0, 0, graph.clientWidth, graph.clientHeight);
  const inScope = edges.filter(edge => visiblePrograms.has(edge.program));
  const hasSelection = active.size > 0;
  function draw(edge, color, alpha, width) {
    const start = points.get(edge.program);
    const stop = points.get(edge.funder);
    const mid = start.x + (stop.x - start.x) * .58;
    ctx.strokeStyle = color;
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(start.x, start.y);
    ctx.bezierCurveTo(mid, start.y, mid, stop.y, stop.x, stop.y);
    ctx.stroke();
  }
  function highlighted(edge) {
    if (state.mode === 'compare') return edge.program === first.value || edge.program === second.value;
    return state.selected === edge.program || state.selected === edge.funder;
  }
  for (const edge of inScope.filter(edge => !highlighted(edge))) {
    const color = edge.funder === ddfId ? '#507865' : groups[byId.get(edge.program).group];
    draw(edge, color, hasSelection ? .065 : .26, hasSelection ? .8 : 1);
  }
  for (const edge of inScope.filter(highlighted)) {
    const tone = active.get(edge.funder) === 'shared' ? 'shared' : active.get(edge.program);
    draw(edge, colors[tone] || colors.primary, .8, 1.8);
  }
  ctx.globalAlpha = 1;
}

function updateTabStop() {
  const visible = [...buttons.values()].filter(button => !button.hidden);
  const current = buttons.get(state.keyboardNode);
  if (!current || current.hidden) state.keyboardNode = visible[0]?.dataset.id;
  for (const button of buttons.values()) button.tabIndex = button.dataset.id === state.keyboardNode ? 0 : -1;
}

graph.addEventListener('keydown', event => {
  const origin = points.get(event.target.dataset.id);
  if (!origin) return;
  const directions = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const visible = [...buttons.values()].filter(button => !button.hidden);
  if (event.key === 'Home' || event.key === 'End') {
    event.preventDefault();
    (event.key === 'Home' ? visible[0] : visible.at(-1))?.focus();
    return;
  }
  const direction = directions[event.key];
  if (!direction) return;
  event.preventDefault();
  const [dx, dy] = direction;
  const next = visible.map(button => {
    const point = points.get(button.dataset.id);
    const forward = (point.x - origin.x) * dx + (point.y - origin.y) * dy;
    const side = (point.x - origin.x) * dy + (point.y - origin.y) * dx;
    return { button, score: forward > 2 ? forward + 2 * Math.abs(side) : Infinity };
  }).filter(item => Number.isFinite(item.score)).sort((a, b) => a.score - b.score)[0];
  next?.button.focus();
});

function addHeading(label, title) {
  inspector.append(el('p', label, 'mini-label'));
  const heading = el('h3', title);
  heading.id = 'details-title';
  heading.tabIndex = -1;
  inspector.append(heading);
}

function list(title, records, description) {
  inspector.append(el('h4', title));
  for (const record of records) inspector.append(pick(record, description(record)));
}

function showOverview() {
  addHeading('Network overview', 'Start anywhere');
  inspector.append(el('p', 'Search for a name or choose a program below. Select a funder to see all its programs and co-funders.', 'empty-copy'));
  const inArea = programs.filter(program => !category.value || program.group === category.value);
  const featured = [...inArea].sort((a, b) => members.get(b.id).size - members.get(a.id).size).slice(0, 3);
  list('Programs to explore', featured, record => plural(members.get(record.id).size, 'funder'));
  inspector.append(el('p', 'Doris Duke Foundation appears on every program in this network.', 'detail-copy'));
  inspector.append(pick(byId.get(ddfId), plural(programs.length, 'program')));
}

function amount(value, unit, basis, qualifier = '') {
  const leading = qualifier ? qualifier[0].toUpperCase() + qualifier.slice(1) + ' ' : '';
  const figure = toCurrency.format(value);
  const text = el('p', null, 'detail-meta');
  text.append(el('strong', leading + figure + unit), document.createTextNode(' · ' + basis));
  return text;
}

function showProgram(program) {
  const roster = [...members.get(program.id)].map(id => byId.get(id));
  addHeading(program.group + ' · ' + program.year, program.name);
  if (program.amount) {
    const { millions, basis, qualifier } = program.amount;
    inspector.append(amount(millions, 'M', basis, qualifier));
  } else {
    inspector.append(el('p', 'Program amount unavailable in the reference.', 'detail-copy'));
  }
  if (program.sourceUrl) inspector.append(link('Program source ↗', program.sourceUrl));
  for (const [index, url] of (program.additionalSourceUrls ?? []).entries()) {
    inspector.append(link('Supporting source ' + (index + 1) + ' ↗', url));
  }
  if (program.scopeNote) inspector.append(el('p', program.scopeNote, 'detail-copy'));
  const compare = el('button', 'Compare this program', 'quiet');
  compare.type = 'button';
  compare.addEventListener('click', () => {
    first.value = program.id;
    enterCompare();
    second.focus();
  });
  inspector.append(compare);
  list(plural(roster.length, 'funder'), roster, record => record.id === ddfId ? 'DDF' : plural(record.programIds.length, 'program'));
}

function showFunder(funder) {
  addHeading('Funder', funder.name);
  if (funder.endowment) {
    const { billions, basis } = funder.endowment;
    inspector.append(billions < 1 ? amount(billions * 1000, 'M', basis) : amount(billions, 'B', basis));
  } else {
    inspector.append(el('p', 'Asset figure unavailable in the reference.', 'detail-copy'));
  }
  if (funder.websiteUrl) inspector.append(link('Funder website ↗', funder.websiteUrl));
  const networking = state.mode === 'network';
  const visibleFund = networking ? networkProjection.nodes.find(node => node.id === funder.id) : null;
  const programIds = visibleFund?.programIds || funder.programIds;
  if (programIds.length < funder.programIds.length) {
    inspector.append(el('p', programIds.length + ' of ' + plural(funder.programIds.length, 'program') + ' in the current filters.', 'detail-copy'));
  }
  list(plural(programIds.length, 'program'), programIds.map(id => byId.get(id)), record => record.group + ' · ' + record.year);
  const ties = networking ? networkProjection.edges.filter(edge => edge.source === funder.id || edge.target === funder.id) : [];
  const connections = networking
    ? ties.map(edge => [edge.source === funder.id ? edge.target : edge.source, edge.count, edge])
    : [...adjacent.get(funder.id)];
  connections.sort(([a, aCount], [b, bCount]) => bCount - aCount || byId.get(a).name.localeCompare(byId.get(b).name));
  const disclosure = el('details', null, 'compare-list');
  disclosure.append(el('summary', plural(connections.length, 'co-funder')));
  disclosure.append(el('p', networking
    ? 'Choose a co-funder to see the programs they share.'
    : 'Co-funders appear with this funder on at least one program roster.', 'detail-copy'));
  for (const [id, count, edge] of connections) {
    const label = plural(count, 'shared program');
    const row = edge ? pick(byId.get(id), label, () => selectPair(edge, true)) : pick(byId.get(id), label);
    disclosure.append(row);
  }
  inspector.append(disclosure);
}

function showPair(edge) {
  const left = byId.get(edge.source);
  const right = byId.get(edge.target);
  const sharedPrograms = edge.programIds.map(id => byId.get(id));
  addHeading('Co-funder tie · ' + plural(edge.count, 'shared program'), left.shortName + ' and ' + right.shortName);
  inspector.append(el('p', 'These funders appear together on the program rosters below.', 'detail-copy'));
  inspector.append(pick(left, 'Funder'), pick(right, 'Funder'));
  inspector.append(el('h4', 'Reported amounts across shared programs'));
  if (edge.total == null) {
    inspector.append(el('p', 'Program amounts are unavailable for this tie.', 'detail-copy'));
  } else {
    const lowerBound = sharedPrograms.some(program => program.amount?.qualifier === 'more than');
    inspector.append(amount(edge.total, 'M', 'Sum of available figures with mixed reporting bases.', lowerBound ? 'more than' : ''));
    if (edge.unknownPrograms) {
      inspector.append(el('p', 'Amount unavailable for ' + plural(edge.unknownPrograms, 'shared program') + '.', 'detail-copy'));
    }
  }
  for (const program of sharedPrograms) {
    const item = el('div', null, 'edge-prog');
    item.append(pick(program, String(program.year)), el('p', program.group, 'detail-copy'));
    if (program.amount) {
      const { millions, basis, qualifier } = program.amount;
      item.append(amount(millions, 'M', basis, qualifier));
    } else {
      item.append(el('p', 'Program amount unavailable in the reference.', 'detail-copy'));
    }
    if (program.sourceUrl) item.append(link('Program source ↗', program.sourceUrl));
    inspector.append(item);
  }
}

function showComparison() {
  const { a, b, left, right, shared } = comparison();
  const leftOnly = [...left].filter(id => !shared.has(id));
  const rightOnly = [...right].filter(id => !shared.has(id));
  addHeading('Program comparison', plural(shared.size, 'shared funder'));
  inspector.append(el('p', byId.get(a).shortName + ' and ' + byId.get(b).shortName, 'detail-copy'));
  const counts = el('div', null, 'compare-count');
  for (const [count, label, className] of [[leftOnly.length, 'A only', ''], [shared.size, 'Shared', 'shared-count'], [rightOnly.length, 'B only', '']]) {
    const item = el('span', null, className);
    item.append(el('strong', count), document.createTextNode(label));
    counts.append(item);
  }
  inspector.append(counts);
  inspector.append(el('p', 'A diamond marks a funder listed in both programs.', 'detail-copy'));
  list('Shared funders', [...shared].map(id => byId.get(id)), () => 'Shared');
  for (const [ids, label] of [[leftOnly, 'Program A only'], [rightOnly, 'Program B only']]) {
    const detail = el('details', null, 'compare-list');
    detail.append(el('summary', label + ' (' + ids.length + ')'));
    if (!ids.length) detail.append(el('p', 'Every funder is shared.', 'detail-copy'));
    for (const id of ids) detail.append(pick(byId.get(id), 'Funder'));
    inspector.append(detail);
  }
}

const summary = el('a', null, 'mobile-details');
summary.href = '#details-title';
summary.hidden = true;
summary.addEventListener('click', event => {
  event.preventDefault();
  $('details-title')?.focus();
});
$('work-grid').before(summary);

function render(shouldFit = false) {
  const networking = state.mode === 'network';
  const comparing = state.mode === 'compare';
  const { visiblePrograms, visibleFunders, active } = scope();
  $('network-mode').setAttribute('aria-pressed', String(networking));
  $('explore-mode').setAttribute('aria-pressed', String(state.mode === 'explore'));
  $('compare-mode').setAttribute('aria-pressed', String(comparing));
  $('compare-tools').hidden = !comparing;
  category.parentElement.hidden = comparing || networking;
  $('network-control-panel').hidden = !networking;
  $('force-panel').hidden = !networking;
  $('program-panel').hidden = networking;
  inspector.classList.toggle('force-inspector', networking);
  networkView.setVisible(networking);
  if (networking) {
    renderNetwork(shouldFit === true);
    return;
  }
  $('graph-help').textContent = comparing
    ? 'Choose two programs to see which funders they share.'
    : 'Each line links a program to a funder. Choose either to trace its connections.';
  $('chart-programs').textContent = visiblePrograms.size;
  $('chart-funders').textContent = visibleFunders.size;
  for (const [id, button] of buttons) {
    const record = byId.get(id);
    button.hidden = !(record.type === 'program' ? visiblePrograms : visibleFunders).has(id);
    button.classList.toggle('is-dim', active.size > 0 && !active.has(id));
    for (const tone of Object.keys(colors)) button.classList.toggle('is-' + tone, active.get(id) === tone);
    button.setAttribute('aria-pressed', String(comparing ? id === first.value || id === second.value : id === state.selected));
  }
  updateTabStop();
  tip.hidden = true;
  state.hover = '';
  inspector.replaceChildren();
  inspector.scrollTop = 0;
  const selected = byId.get(state.selected);
  if (comparing) showComparison();
  else if (!selected) showOverview();
  else if (selected.type === 'program') showProgram(selected);
  else showFunder(selected);
  summary.hidden = !selected && !comparing;
  if (!summary.hidden) summary.textContent = 'View details · ' + (comparing ? plural(comparison().shared.size, 'shared funder') : selected.shortName) + ' ↓';
  $('feedback').textContent = comparing
    ? 'Comparing ' + byId.get(first.value).shortName + ' and ' + byId.get(second.value).shortName + '. ' + plural(comparison().shared.size, 'shared funder') + '.'
    : selected
      ? selected.name + ' selected. ' + (selected.type === 'program' ? plural(members.get(selected.id).size, 'funder') : plural(selected.programIds.length, 'program')) + '.'
      : plural(visiblePrograms.size, 'program') + ' and ' + plural(visibleFunders.size, 'funder') + ' shown.';
  for (const opt of second.options) opt.disabled = opt.value === first.value;
  if (points.size) paint();
}


function currentPair(edge) {
  if (!edge) return null;
  const key = networkView.pairKey(edge.source, edge.target);
  return networkProjection.edges.find(candidate => networkView.pairKey(candidate.source, candidate.target) === key) || null;
}

function validateNetworkSelection() {
  const record = byId.get(state.selected);
  if (record?.type === 'funder' && !networkProjection.nodes.some(node => node.id === record.id)) state.selected = null;
  if (record?.type === 'program' && networkProjection.programId !== record.id) state.selected = null;
  state.pair = currentPair(state.pair);
}

function handleNetworkChange(next) {
  const previous = networkProjection;
  networkProjection = next;
  if (syncFromDetail || state.mode !== 'network') return;
  const pickChanged = previous?.programId !== next.programId;
  if (pickChanged && next.programId) {
    rememberNetworkDetail();
    state.selected = next.programId;
    state.pair = null;
  }
  validateNetworkSelection();
  if (!state.selected && !state.pair && !next.programId) networkView.resetCamera();
  render(pickChanged && !!next.programId);
}

function rememberNetworkDetail() {
  if (!state.selected && !state.pair) return;
  networkHistory.push({ selected: state.selected, pair: state.pair });
  if (networkHistory.length > 20) networkHistory.shift();
}

function syncNetworkProgram(id) {
  syncFromDetail = true;
  try {
    networkControls.setProgram(id);
  } finally {
    syncFromDetail = false;
  }
}

function clearNetworkSelection() {
  if (!state.selected && !state.pair && !networkProjection.programId) return;
  state.selected = null;
  state.pair = null;
  networkHistory.length = 0;
  syncNetworkProgram(null);
  render();
}

function backNetworkSelection() {
  const previous = networkHistory.pop();
  if (!previous) return;
  state.selected = previous.selected;
  state.pair = previous.pair;
  const record = byId.get(state.selected);
  syncNetworkProgram(record?.type === 'program' ? record.id : null);
  validateNetworkSelection();
  render(true);
  $('details-title').focus();
}

function selectPair(edge, focusDetails = false) {
  const pair = currentPair(edge);
  if (!pair) return;
  if (state.pair !== pair) rememberNetworkDetail();
  state.selected = null;
  state.pair = pair;
  syncNetworkProgram(null);
  state.pair = currentPair(pair);
  render(true);
  if (focusDetails) $('details-title').focus();
}

function renderNetwork(shouldFit) {
  const chosen = byId.get(state.selected);
  const { programs, edges, funderCount, programId, playing, throughYear } = networkProjection;
  const counts = [plural(programs.length, 'program'), plural(funderCount, 'funder'), plural(edges.length, 'tie')].join(' · ');
  $('network-counts').textContent = counts + (playing ? ' · Through ' + throughYear : '');
  $('network-empty').hidden = programs.length !== 0;
  $('graph-help').textContent = 'Each line connects two funders that share a program. Choose a funder or line for details.';
  networkView.setView(networkProjection, {
    program: programId,
    funder: chosen?.type === 'funder' ? chosen.id : null,
    edge: state.pair,
  }, shouldFit);

  inspector.replaceChildren();
  inspector.scrollTop = 0;
  const hasDetails = !!chosen || !!state.pair;
  if (hasDetails) {
    const navigation = el('div', null, 'detail-nav');
    if (networkHistory.length) {
      const back = el('button', '← Back');
      back.type = 'button';
      back.addEventListener('click', backNetworkSelection);
      navigation.append(back);
    }
    const clear = el('button', 'Clear selection');
    clear.type = 'button';
    clear.addEventListener('click', () => {
      clearNetworkSelection();
      $('details-title').focus();
    });
    navigation.append(clear);
    inspector.append(navigation);
  }
  if (state.pair) showPair(state.pair);
  else if (chosen?.type === 'funder') showFunder(chosen);
  else if (chosen) showProgram(chosen);
  else {
    addHeading('Network overview', 'Follow the funding ties');
    inspector.append(el('p', 'Select a dot to see a funder’s programs, or select a line to see which programs two funders share.', 'empty-copy'));
    if (funderCount) {
      const features = networkProjection.nodes
        .filter(node => node.id !== ddfId)
        .sort((a, b) => b.programIds.length - a.programIds.length || byId.get(a.id).name.localeCompare(byId.get(b.id).name))
        .slice(0, 3);
      list('Funders to explore', features.map(node => byId.get(node.id)), record => {
        const node = features.find(node => node.id === record.id);
        return plural(node.programIds.length, 'program');
      });
      const hub = networkProjection.nodes.find(node => node.id === ddfId);
      if (hub) inspector.append(pick(byId.get(ddfId), plural(hub.programIds.length, 'program')));
    } else {
      inspector.append(el('p', 'Turn on a program area or expand the year range to restore the network.', 'detail-copy'));
    }
  }
  summary.hidden = !hasDetails;
  if (hasDetails) summary.textContent = 'View details · ' + (chosen?.shortName || plural(state.pair.count, 'shared program')) + ' ↓';
  $('feedback').textContent = state.pair
    ? byId.get(state.pair.source).shortName + ' and ' + byId.get(state.pair.target).shortName + '. ' + plural(state.pair.count, 'shared program') + '.'
    : chosen ? chosen.name + ' selected. ' + counts + '.' : counts + '.';
}

function dismissSearch() {
  results.hidden = true;
}

function select(record, focusDetails = false) {
  if (state.mode === 'network') {
    if (state.selected !== record.id) rememberNetworkDetail();
    state.selected = record.id;
    state.pair = null;
    if (record.type === 'program') {
      syncNetworkProgram(record.id);
    } else if (networkProjection.nodes.some(node => node.id === record.id)) {
      syncNetworkProgram(null);
    } else {
      syncFromDetail = true;
      try {
        networkControls.reset();
      } finally {
        syncFromDetail = false;
      }
    }
    search.value = '';
    dismissSearch();
    render(true);
    if (focusDetails) $('details-title').focus();
    return;
  }
  state.mode = 'explore';
  state.selected = record.id;
  state.keyboardNode = record.id;
  if (category.value && record.group !== category.value) category.value = '';
  search.value = '';
  dismissSearch();
  render();
  if (focusDetails) $('details-title').focus();
}

function enterCompare() {
  state.mode = 'compare';
  networkControls.pause();
  if (first.value === second.value) second.value = programs.find(program => program.id !== first.value).id;
  render();
}

function searchFor(query) {
  const normalized = value => value.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const words = normalized(query).trim().split(/\s+/);
  return [...programs, ...funders].filter(record => {
    const text = normalized(record.name + ' ' + record.shortName);
    return words.every(word => text.includes(word));
  }).sort((a, b) => Number(!normalized(a.name).startsWith(words[0])) - Number(!normalized(b.name).startsWith(words[0])) || a.name.localeCompare(b.name));
}

function renderSearch() {
  const query = search.value.trim();
  results.replaceChildren();
  if (!query) {
    dismissSearch();
    return;
  }
  const matches = searchFor(query);
  if (!matches.length) {
    results.append(el('div', 'No matches. Try another name.', 'result-message detail-copy'));
  }
  for (const record of matches) results.append(pick(record, record.type === 'program' ? 'Program' : 'Funder'));
  results.hidden = false;
  $('feedback').textContent = matches.length ? plural(matches.length, 'search result') + '.' : 'No search results.';
}

search.addEventListener('input', renderSearch);
search.addEventListener('focus', () => { if (search.value) renderSearch(); });
search.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    search.value = '';
    dismissSearch();
    return;
  }
  if (results.hidden) return;
  const candidate = results.querySelector('button');
  if (!candidate) return;
  if (event.key === 'ArrowDown') {
    event.preventDefault();
    candidate.focus();
  } else if (event.key === 'Enter') {
    event.preventDefault();
    candidate.click();
  }
});
results.addEventListener('keydown', event => {
  if (event.key === 'Escape') {
    search.focus();
    dismissSearch();
  }
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault();
    const buttons = [...results.querySelectorAll('button')];
    const index = buttons.indexOf(event.target);
    (buttons[index + (event.key === 'ArrowDown' ? 1 : -1)] || search).focus();
  }
});
document.querySelector('.search').addEventListener('focusout', event => {
  if (!event.currentTarget.contains(event.relatedTarget)) dismissSearch();
});
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.search')) dismissSearch();
});

$('network-mode').addEventListener('click', () => {
  if (state.mode === 'network') return;
  state.mode = 'network';
  state.pair = null;
  networkHistory.length = 0;
  const record = byId.get(state.selected);
  if (record) select(record);
  else {
    syncNetworkProgram(null);
    render();
  }
});
$('explore-mode').addEventListener('click', () => {
  state.mode = 'explore';
  networkControls.pause();
  render();
});
$('compare-mode').addEventListener('click', () => {
  if (byId.get(state.selected)?.type === 'program') first.value = state.selected;
  enterCompare();
});
$('reset').addEventListener('click', () => {
  state.mode = 'network';
  state.selected = null;
  state.pair = null;
  networkHistory.length = 0;
  state.keyboardNode = programs[0].id;
  category.value = '';
  first.value = programs[0].id;
  second.value = programs[1].id;
  search.value = '';
  dismissSearch();
  networkView.resetCamera();
  networkControls.reset();
});
category.addEventListener('change', () => {
  state.selected = null;
  render();
});
first.addEventListener('change', enterCompare);
second.addEventListener('change', render);

function fillDirectory(title, records, description) {
  const section = el('section');
  section.append(el('h3', title));
  for (const record of records) section.append(pick(record, description(record)));
  $('directory').append(section);
}

function indexNetwork(data) {
  programs = data.programs.map(program => ({ ...program, type: 'program' }));
  funders = data.funders.map(funder => ({ ...funder, type: 'funder' }));
  byId = new Map([...programs, ...funders].map(record => [record.id, record]));
  members = new Map(programs.map(program => [program.id, new Set()]));
  adjacent = new Map(funders.map(funder => [funder.id, new Map()]));
  edges = [];
  for (const funder of funders) {
    for (const id of funder.programIds) {
      members.get(id).add(funder.id);
      edges.push({ program: id, funder: funder.id });
    }
  }
  for (const roster of members.values()) {
    for (const id of roster) {
      const peers = adjacent.get(id);
      for (const other of roster) {
        if (id !== other) peers.set(other, (peers.get(other) ?? 0) + 1);
      }
    }
  }
  const order = new Map(programs.map((program, index) => [program.id, index]));
  const center = funder => funder.programIds.reduce((sum, id) => sum + order.get(id), 0) / funder.programIds.length;
  orderedFunders = funders.filter(funder => funder.id !== ddfId)
    .sort((a, b) => center(a) - center(b) || a.name.localeCompare(b.name));
}

try {
  const response = await fetch('./data.json');
  if (!response.ok) throw new Error('Network data request failed');
  indexNetwork(await response.json());
  $('program-total').textContent = programs.length;
  $('funder-total').textContent = funders.length;
  networkView = createFunderView($('force-graph'), {
    records: byId,
    groupColors: groups,
    onFunder: id => select(byId.get(id), window.matchMedia('(max-width: 850px)').matches),
    onEdge: edge => selectPair(edge, window.matchMedia('(max-width: 850px)').matches),
    onClear: clearNetworkSelection,
  });
  networkControls = makeNetworkControls($('network-control-panel'), programs, funders, handleNetworkChange);
  networkProjection = networkControls.getState();
  $('edge-total').textContent = networkProjection.edges.length;
  for (const group of Object.keys(groups)) category.append(option(group, group));
  for (const program of programs) {
    first.append(option(program.id, program.shortName));
    second.append(option(program.id, program.shortName));
  }
  second.value = programs[1].id;
  for (const record of [...programs, ...funders]) makeNode(record);
  fillDirectory('Programs', programs, program => plural(members.get(program.id).size, 'funder'));
  fillDirectory('Funders', funders, funder => plural(funder.programIds.length, 'program'));
  $('work-grid').hidden = false;
  render();
  layout();
  new ResizeObserver(layout).observe(graph);
  for (const control of [search, $('reset'), $('network-mode'), $('explore-mode'), $('compare-mode'), category]) control.disabled = false;
} catch (error) {
  $('load-error').hidden = false;
  for (const control of [search, $('reset'), $('network-mode'), $('explore-mode'), $('compare-mode'), category]) control.disabled = true;
  console.error(error);
}
