const GROUPS = ['Arts', 'Child Well-being', 'Environment', 'Medical Research'];
const DDF = 'doris-duke-foundation';
const STEP_MS = 1100;

function element(tag, className = '', text = '') {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function selectField(text, className = '') {
  const label = element('label', 'network-field' + (className ? ' ' + className : ''));
  const select = element('select');
  label.append(element('span', '', text), select);
  return { label, select };
}

function rosterIndex(programs, funders) {
  const rosters = new Map(programs.map(program => [program.id, []]));
  for (const funder of funders) {
    for (const id of funder.programIds) rosters.get(id).push(funder);
  }
  for (const roster of rosters.values()) roster.sort((a, b) => a.id.localeCompare(b.id));
  return rosters;
}

function project(programs, rosters) {
  const nodes = new Map();
  const edges = new Map();
  let membershipCount = 0;

  for (const program of programs) {
    const roster = rosters.get(program.id);
    membershipCount += roster.length;
    for (const funder of roster) {
      let node = nodes.get(funder.id);
      if (!node) {
        const assets = funder.endowment?.billions;
        const hasAssets = assets != null;
        node = {
          id: funder.id,
          radius: hasAssets ? 5 + 14 * Math.sqrt(Math.min(assets, 16) / 16) : 7,
          hasAssets,
          groups: [],
          degree: 0,
          programIds: [],
        };
        nodes.set(funder.id, node);
      }
      if (!node.groups.includes(program.group)) node.groups.push(program.group);
      node.programIds.push(program.id);
    }

    const amount = program.amount?.millions;
    for (let index = 0; index < roster.length; index++) {
      const source = roster[index].id;
      for (const funder of roster.slice(index + 1)) {
        const target = funder.id;
        const key = source + '|' + target;
        let edge = edges.get(key);
        if (!edge) {
          edge = { source, target, count: 0, programIds: [], total: null, knownPrograms: 0, unknownPrograms: 0 };
          edges.set(key, edge);
          nodes.get(source).degree++;
          nodes.get(target).degree++;
        }
        edge.count++;
        edge.programIds.push(program.id);
        if (amount == null) {
          edge.unknownPrograms++;
        } else {
          edge.knownPrograms++;
          edge.total = (edge.total ?? 0) + amount;
        }
      }
    }
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()], membershipCount };
}

export function makeNetworkControls(container, programs, funders, onChange) {
  const byId = new Map(programs.map(program => [program.id, program]));
  const rosters = rosterIndex(programs, funders);
  const years = [...new Set(programs.map(program => program.year))].sort((a, b) => a - b);
  const earliest = years[0];
  const latest = years.at(-1);
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const enabledGroups = new Set(GROUPS);
  let fromYear = earliest;
  let throughYear = latest;
  let programId = null;
  let timer = null;
  let projection;
  let renderedProgramIds = '';

  const categories = element('div', 'network-categories');
  categories.setAttribute('role', 'group');
  categories.setAttribute('aria-label', 'Program areas');
  const categoryButtons = new Map(GROUPS.map(group => {
    const button = element('button', 'network-category', group);
    button.type = 'button';
    button.dataset.group = group;
    button.addEventListener('click', () => {
      if (enabledGroups.has(group)) enabledGroups.delete(group);
      else enabledGroups.add(group);
      update();
    });
    categories.append(button);
    return [group, button];
  }));

  const timeline = element('div', 'network-years');
  timeline.setAttribute('role', 'group');
  timeline.setAttribute('aria-label', 'Reported program years');
  const from = selectField('From');
  const through = selectField('Through');
  for (const year of years) {
    from.select.add(new Option(year, year));
    through.select.add(new Option(year, year));
  }
  const play = element('button', 'network-play');
  play.type = 'button';
  const motionNote = element('span', 'network-motion-note', 'Use the year menus with reduced motion enabled.');
  timeline.append(from.label, through.label, play, motionNote);

  const program = selectField('Grant program', 'network-program');
  program.select.add(new Option('All programs', ''));
  container.classList.add('network-controls');
  container.replaceChildren(categories, timeline, program.label);

  function update(notify = true) {
    const active = programs.filter(record => enabledGroups.has(record.group) && record.year >= fromYear && record.year <= throughYear);
    if (!active.some(record => record.id === programId)) programId = null;
    const network = project(active, rosters);
    projection = {
      ...network,
      programs: active,
      programId,
      fromYear,
      throughYear,
      groups: GROUPS.filter(group => enabledGroups.has(group)),
      playing: timer !== null,
      funderCount: network.nodes.length,
      partnerCount: network.nodes.length - Number(network.nodes.some(node => node.id === DDF)),
    };

    for (const [group, button] of categoryButtons) button.setAttribute('aria-pressed', String(enabledGroups.has(group)));
    from.select.value = fromYear;
    through.select.value = throughYear;
    play.textContent = projection.playing ? 'Pause timeline' : 'Play timeline';
    play.disabled = reducedMotion.matches || years.length < 2;
    motionNote.hidden = !reducedMotion.matches;
    const activeIds = active.map(record => record.id).join('|');
    if (renderedProgramIds !== activeIds) {
      const options = [...active].sort((a, b) => a.name.localeCompare(b.name))
        .map(record => new Option(record.name, record.id));
      program.select.replaceChildren(new Option('All programs', ''), ...options);
      renderedProgramIds = activeIds;
    }
    program.select.value = programId ?? '';
    if (notify) onChange(projection);
  }

  function stop() {
    if (timer === null) return false;
    window.clearInterval(timer);
    timer = null;
    return true;
  }

  function pause() {
    if (stop()) update();
  }

  function setProgram(id) {
    const record = byId.get(id);
    if (id && !record) return;
    stop();
    programId = record?.id ?? null;
    if (record) {
      enabledGroups.add(record.group);
      fromYear = Math.min(fromYear, record.year);
      throughYear = Math.max(throughYear, record.year);
    }
    update();
  }

  function reset() {
    stop();
    for (const group of GROUPS) enabledGroups.add(group);
    fromYear = earliest;
    throughYear = latest;
    programId = null;
    update();
  }

  from.select.addEventListener('change', () => {
    stop();
    fromYear = Number(from.select.value);
    throughYear = Math.max(fromYear, throughYear);
    update();
  });
  through.select.addEventListener('change', () => {
    stop();
    throughYear = Number(through.select.value);
    fromYear = Math.min(fromYear, throughYear);
    update();
  });
  program.select.addEventListener('change', () => setProgram(program.select.value));
  play.addEventListener('click', () => {
    if (timer !== null) {
      pause();
      return;
    }
    if (reducedMotion.matches || years.length < 2) return;
    if (fromYear === latest) fromYear = earliest;
    if (throughYear === latest) throughYear = fromYear;
    timer = window.setInterval(() => {
      throughYear = years[years.indexOf(throughYear) + 1];
      if (throughYear === latest) stop();
      update();
    }, STEP_MS);
    update();
  });
  reducedMotion.addEventListener('change', () => {
    if (reducedMotion.matches) stop();
    update();
  });

  update(false);
  return { reset, setProgram, pause, getState: () => projection };
}
