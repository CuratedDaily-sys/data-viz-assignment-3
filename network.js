import { createForceLayout } from './force-layout.js';

const ddf = 'doris-duke-foundation';
const centers = {
  Arts: [.30, .49],
  Environment: [.59, .22],
  'Child Well-being': [.83, .48],
  'Medical Research': [.66, .79],
};
const pairKey = (a, b) => a < b ? a + '|' + b : b + '|' + a;
const ends = edge => [edge.source, edge.target];
const ddfEdge = edge => edge.source === ddf || edge.target === ddf;
const identity = () => ({ k: 1, x: 0, y: 0 });
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

export function createFunderView(graph, { records, groupColors, onFunder, onEdge, onClear }) {
  const canvas = graph.querySelector('canvas');
  const context = canvas.getContext('2d');
  const layer = graph.querySelector('.force-nodes');
  const tooltip = graph.querySelector('.force-tip');
  const controls = graph.parentElement.querySelector('.network-zoom');
  const buttons = new Map();
  const screen = new Map();
  const pointers = new Map();
  let layout;
  let projection;
  let selection = {};
  let layoutKey;
  let frame;
  let settling = false;
  let camera = identity();
  let tween;
  let hover;
  let hoverEdge;
  let tabStop;
  let gesture;
  let width = 0;
  let height = 0;
  let visibility = false;
  let onScreen = false;

  function makeButton(node) {
    const record = records.get(node.id);
    const button = document.createElement('button');
    const dot = document.createElement('span');
    const label = document.createElement('span');
    button.type = 'button';
    button.className = 'force-node';
    button.dataset.id = node.id;
    button.tabIndex = -1;
    button.setAttribute('aria-label', record.shortName === record.name ? record.name : record.shortName + ' — ' + record.name);
    button.setAttribute('aria-pressed', 'false');
    button.toggleAttribute('data-hub', node.id === ddf);
    dot.className = 'force-dot';
    label.className = 'force-label';
    label.textContent = record.shortName;
    dot.setAttribute('aria-hidden', 'true');
    label.setAttribute('aria-hidden', 'true');
    button.append(dot, label);
    button.addEventListener('click', event => {
      if (event.detail === 0) onFunder(node.id);
    });
    button.addEventListener('focus', () => {
      tabStop = node.id;
      updateTabStop();
    });
    layer.append(button);
    buttons.set(node.id, button);
    return button;
  }

  function updateNodes() {
    const active = new Set(projection.nodes.map(node => node.id));
    for (const [id, button] of buttons) {
      if (active.has(id)) continue;
      button.remove();
      buttons.delete(id);
    }
    for (const node of projection.nodes) {
      const button = buttons.get(node.id) || makeButton(node);
      const colors = node.groups.map(group => groupColors[group]).filter(Boolean);
      const fill = colors.length > 1
        ? 'conic-gradient(' + colors.map((color, i) => color + ' ' + (100 * i / colors.length) + '% ' + (100 * (i + 1) / colors.length) + '%').join(', ') + ')'
        : colors[0] || '#456c5e';
      button.style.setProperty('--funder-fill', node.id === ddf ? '#153e36' : fill);
      button.style.setProperty('--funder-rim', node.id === ddf ? '#153e36' : colors[0] || '#456c5e');
      button.toggleAttribute('data-unknown', !node.hasAssets);
      button.toggleAttribute('data-label', node.id === ddf || (node.programIds.length >= 3 && node.hasAssets));
    }
    updateTabStop();
  }

  function updateTabStop() {
    if (!buttons.has(tabStop)) tabStop = buttons.has(ddf) ? ddf : buttons.keys().next().value;
    for (const [id, button] of buttons) button.tabIndex = id === tabStop ? 0 : -1;
  }

  function rebuild(key) {
    const prior = new Map(layout?.nodes.map(node => [node.id, node]) || []);
    const input = projection.nodes.map(node => {
      const previous = prior.get(node.id);
      return previous ? { ...node, x: previous.x, y: previous.y } : node;
    });
    layout = createForceLayout(input, projection.edges, { width, height, centers });
    layoutKey = key;
    settle();
  }

  function settle() {
    settling = !motion.matches;
    if (settling) return;
    for (let i = 0; i < 8 && layout.step(24); i++) { /* Settle before drawing. */ }
  }

  function measure() {
    const nextWidth = graph.clientWidth;
    const nextHeight = graph.clientHeight;
    if (!nextWidth || !nextHeight || (nextWidth === width && nextHeight === height)) return;
    if (layout && width && height) {
      camera.x *= nextWidth / width;
      camera.y *= nextHeight / height;
    }
    width = nextWidth;
    height = nextHeight;
    const ratio = Math.min(2.5, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    if (layout) {
      layout.resize(width, height);
      settle();
    }
    schedule();
  }

  function edgesInFocus() {
    if (hover) return projection.edges.filter(edge => ends(edge).includes(hover));
    if (hoverEdge) return [hoverEdge];
    if (selection.edge) return [selection.edge];
    if (selection.funder) return projection.edges.filter(edge => ends(edge).includes(selection.funder));
    if (selection.program) return projection.edges.filter(edge => edge.programIds.includes(selection.program));
    return [];
  }

  function drawEdges(active) {
    const focused = new Set(active);
    for (const emphasize of [false, true]) {
      for (const edge of projection.edges) {
        if (focused.has(edge) !== emphasize) continue;
        const a = screen.get(edge.source);
        const b = screen.get(edge.target);
        if (!a || !b) continue;
        const hub = ddfEdge(edge);
        const knownWidth = edge.total == null ? 1 : 1.15 + 4.3 * clamp(Math.log(Math.max(edge.total, 2) / 2) / Math.log(300), 0, 1);
        context.lineWidth = hub ? knownWidth : emphasize ? 1.3 : .75;
        context.strokeStyle = emphasize ? '#16735e' : hub ? '#48766b' : '#52746d';
        context.globalAlpha = emphasize ? (hub || active.length < 12 ? .8 : .39) : active.length ? .035 : hub ? .28 : .115;
        context.setLineDash(edge.total == null ? [4, 4] : []);
        context.beginPath();
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
      }
    }
    context.globalAlpha = 1;
    context.setLineDash([]);
  }

  function draw() {
    if (!layout || !projection || !width) return;
    context.clearRect(0, 0, width, height);
    const active = edgesInFocus();
    const highlighted = new Set(active.flatMap(ends));
    screen.clear();
    for (const node of layout.nodes) {
      const x = node.x * camera.k + camera.x;
      const y = node.y * camera.k + camera.y;
      screen.set(node.id, { x, y });
      const button = buttons.get(node.id);
      const picked = selection.funder === node.id || !!selection.edge && ends(selection.edge).includes(node.id);
      const dim = highlighted.size > 0 && !highlighted.has(node.id);
      const size = Math.min(61, 2 * node.radius * Math.sqrt(camera.k));
      button.style.transform = 'translate3d(' + x + 'px,' + y + 'px,0) translate(-50%, -50%)';
      button.style.setProperty('--funder-diameter', size + 'px');
      button.classList.toggle('force-dim', dim);
      button.classList.toggle('force-hot', highlighted.has(node.id));
      button.classList.toggle('force-labeled', picked || hover === node.id || (camera.k >= 2.15 && highlighted.has(node.id)));
      button.setAttribute('aria-pressed', String(picked));
    }
    drawEdges(active);
    placeTooltip();
    controls.querySelector('[data-zoom="in"]').disabled = camera.k >= 5.99;
    controls.querySelector('[data-zoom="out"]').disabled = camera.k <= 1.01;
  }

  function animate(now) {
    frame = 0;
    if (!visibility) return;
    const simulate = onScreen || !!gesture?.dragging;
    if (settling && simulate) settling = layout.step() || !!gesture?.dragging;
    if (tween) {
      const progress = Math.min(1, (now - tween.start) / tween.duration);
      const ease = 1 - Math.pow(1 - progress, 3);
      camera = {
        k: tween.from.k + (tween.to.k - tween.from.k) * ease,
        x: tween.from.x + (tween.to.x - tween.from.x) * ease,
        y: tween.from.y + (tween.to.y - tween.from.y) * ease,
      };
      if (progress === 1) tween = null;
    }
    draw();
    if ((settling && simulate) || tween) schedule();
  }

  function schedule() {
    if (visibility && layout && !frame) frame = requestAnimationFrame(animate);
  }

  function moveCamera(next, duration = 320) {
    if (motion.matches || !duration) {
      tween = null;
      camera = next;
    } else {
      tween = { from: { ...camera }, to: next, start: performance.now(), duration };
    }
    schedule();
  }

  function zoom(k, x = width / 2, y = height / 2, duration) {
    k = clamp(k, 1, 6);
    const scale = k / camera.k;
    moveCamera(k === 1 ? identity() : {
      k,
      x: clamp(x - (x - camera.x) * scale, width * (1 - k), 0),
      y: clamp(y - (y - camera.y) * scale, height * (1 - k), 0),
    }, duration);
  }

  function fit(ids) {
    const points = layout?.nodes.filter(node => ids.has(node.id)) || [];
    if (points.length < 2) {
      moveCamera(identity());
      return;
    }
    const xs = points.map(node => node.x);
    const ys = points.map(node => node.y);
    const [left, right] = [Math.min(...xs), Math.max(...xs)];
    const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
    const padding = width < 520 ? 82 : 110;
    const k = clamp(Math.min(width / (right - left + padding), height / (bottom - top + padding)), 1, 5);
    moveCamera(k === 1 ? identity() : {
      k,
      x: clamp(width / 2 - k * (left + right) / 2, width * (1 - k), 0),
      y: clamp(height / 2 - k * (top + bottom) / 2, height * (1 - k), 0),
    }, 480);
  }

  function point(event) {
    const rect = graph.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function nearestEdge(point, candidates = projection.edges) {
    let closest = null;
    let shortest = 6.5;
    for (const edge of candidates) {
      const a = screen.get(edge.source);
      const b = screen.get(edge.target);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const distance = dx * dx + dy * dy;
      if (distance < 1) continue;
      const fraction = clamp(((point.x - a.x) * dx + (point.y - a.y) * dy) / distance, 0, 1);
      const offset = Math.hypot(point.x - a.x - dx * fraction, point.y - a.y - dy * fraction);
      if (offset >= shortest) continue;
      closest = edge;
      shortest = offset;
    }
    return closest;
  }

  function placeTooltip() {
    if (!hover && !hoverEdge) {
      tooltip.hidden = true;
      return;
    }
    const anchor = hover ? screen.get(hover) : hoverAt;
    if (!anchor) return;
    tooltip.hidden = false;
    tooltip.style.left = clamp(anchor.x + 13, 5, width - tooltip.offsetWidth - 5) + 'px';
    tooltip.style.top = clamp(anchor.y - tooltip.offsetHeight - 11, 5, height - tooltip.offsetHeight - 5) + 'px';
  }

  let hoverAt;
  function preview(id, edge, location) {
    if (id !== hover || edge !== hoverEdge) {
      hover = id;
      hoverEdge = edge;
      tooltip.replaceChildren();
      if (id || edge) {
        const node = id && projection.nodes.find(candidate => candidate.id === id);
        const programs = node ? node.programIds : edge.programIds;
        const title = document.createElement('strong');
        title.textContent = node ? records.get(id).name : ends(edge).map(id => records.get(id).shortName).join(' and ');
        const copy = document.createElement('span');
        const noun = node ? 'program' : 'shared program';
        copy.textContent = programs.length + ' ' + noun + (programs.length === 1 ? '' : 's');
        tooltip.append(title, copy);
        for (const programId of programs.slice(0, 3)) {
          const program = document.createElement('span');
          program.textContent = records.get(programId).shortName;
          tooltip.append(program);
        }
        if (programs.length > 3) {
          const more = document.createElement('span');
          more.textContent = '+' + (programs.length - 3) + ' more';
          tooltip.append(more);
        }
      }
    }
    hoverAt = location;
    schedule();
  }

  function twoPointers() {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  graph.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !layout) return;
    const start = point(event);
    const current = event.target.closest('.force-node');
    pointers.set(event.pointerId, start);
    graph.setPointerCapture(event.pointerId);
    tween = null;
    preview(null, null);
    if (pointers.size === 2) {
      if (gesture?.dragging && gesture.id && gesture.id !== ddf) layout.release(gesture.id);
      gesture = { pinch: true, ...twoPointers(), camera: { ...camera } };
    } else if (pointers.size === 1) {
      gesture = { start, id: current?.dataset.id, camera: { ...camera }, pointerId: event.pointerId };
    }
  });

  graph.addEventListener('pointermove', event => {
    if (!layout) return;
    const location = point(event);
    if (pointers.has(event.pointerId)) pointers.set(event.pointerId, location);
    if (gesture?.pinch && pointers.size >= 2) {
      const now = twoPointers();
      const k = clamp(gesture.camera.k * now.distance / Math.max(1, gesture.distance), 1, 6);
      const scale = k / gesture.camera.k;
      moveCamera({
        k,
        x: clamp(now.x - (gesture.x - gesture.camera.x) * scale, width * (1 - k), 0),
        y: clamp(now.y - (gesture.y - gesture.camera.y) * scale, height * (1 - k), 0),
      }, 0);
      return;
    }
    if (gesture?.pointerId === event.pointerId) {
      const dx = location.x - gesture.start.x;
      const dy = location.y - gesture.start.y;
      if (!gesture.dragging && Math.hypot(dx, dy) < 6) return;
      gesture.dragging = true;
      if (gesture.id && gesture.id !== ddf) {
        const initial = screen.get(gesture.id);
        if (!gesture.offset && initial) gesture.offset = { x: initial.x - gesture.start.x, y: initial.y - gesture.start.y };
        const offset = gesture.offset || { x: 0, y: 0 };
        layout.pin(gesture.id, (location.x + offset.x - camera.x) / camera.k, (location.y + offset.y - camera.y) / camera.k);
        settling = !motion.matches;
        schedule();
      } else if (!gesture.id) {
        moveCamera({
          k: camera.k,
          x: clamp(gesture.camera.x + dx, width * (1 - camera.k), 0),
          y: clamp(gesture.camera.y + dy, height * (1 - camera.k), 0),
        }, 0);
      }
      return;
    }
    if (!gesture && event.pointerType !== 'touch') {
      const id = event.target.closest('.force-node')?.dataset.id;
      const choices = selection.funder
        ? projection.edges.filter(edge => ends(edge).includes(selection.funder))
        : projection.edges.filter(ddfEdge);
      preview(id, id ? null : nearestEdge(location, choices), location);
    }
  });

  function finish(event, cancel) {
    if (!pointers.delete(event.pointerId)) return;
    const current = gesture;
    if (current?.pinch) {
      if (!pointers.size) gesture = null;
      return;
    }
    if (!current || current.pointerId !== event.pointerId) return;
    gesture = null;
    if (current.dragging && current.id && current.id !== ddf) {
      layout.release(current.id);
      settle();
      schedule();
    } else if (!cancel && !current.dragging) {
      if (current.id) {
        onFunder(current.id);
      } else {
        const edge = nearestEdge(point(event));
        if (edge) onEdge(edge);
        else onClear();
      }
    }
  }
  graph.addEventListener('pointerup', event => finish(event, false));
  graph.addEventListener('pointercancel', event => finish(event, true));
  graph.addEventListener('lostpointercapture', event => finish(event, true));
  graph.addEventListener('pointerleave', () => { if (!gesture) preview(null, null); });
  graph.addEventListener('wheel', event => {
    if (!event.ctrlKey && !event.shiftKey) return;
    event.preventDefault();
    const at = point(event);
    zoom(camera.k * Math.exp(-event.deltaY * .008), at.x, at.y, 0);
  }, { passive: false });

  graph.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      onClear();
      return;
    }
    const direction = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[event.key];
    const origin = screen.get(event.target.dataset.id);
    if (!direction || !origin) return;
    event.preventDefault();
    const [dx, dy] = direction;
    let nearest;
    let best = Infinity;
    for (const [id, candidate] of screen) {
      if (candidate.x < 0 || candidate.x > width || candidate.y < 0 || candidate.y > height) continue;
      const forward = (candidate.x - origin.x) * dx + (candidate.y - origin.y) * dy;
      const sideways = (candidate.x - origin.x) * dy + (candidate.y - origin.y) * dx;
      const cost = forward + 2.1 * Math.abs(sideways);
      if (forward > 2 && cost < best) {
        best = cost;
        nearest = id;
      }
    }
    if (nearest) buttons.get(nearest).focus({ preventScroll: true });
  });

  controls.addEventListener('click', event => {
    const action = event.target.closest('button')?.dataset.zoom;
    if (action === 'in') zoom(camera.k * 1.43);
    if (action === 'out') zoom(camera.k / 1.43);
    if (action === 'fit') moveCamera(identity());
  });
  new ResizeObserver(measure).observe(graph);
  new IntersectionObserver(([entry]) => {
    onScreen = entry.intersectionRatio >= .25;
    if (onScreen) schedule();
  }, { threshold: .25 }).observe(graph);
  motion.addEventListener('change', () => {
    if (!layout) return;
    if (tween && motion.matches) moveCamera(tween.to, 0);
    settle();
    schedule();
  });

  return {
    setView(next, nextSelection, shouldFit = false) {
      projection = next;
      selection = nextSelection;
      const key = next.programs.map(program => program.id).join('|');
      preview(null, null);
      measure();
      if (!width || !height) return;
      if (key !== layoutKey) {
        updateNodes();
        rebuild(key);
      }
      if (selection.funder && buttons.has(selection.funder)) {
        tabStop = selection.funder;
        updateTabStop();
      }
      if (shouldFit) {
        const focused = edgesInFocus();
        fit(new Set(focused.flatMap(ends)));
      }
      schedule();
    },
    setVisible(visible) {
      visibility = visible;
      if (visible) {
        measure();
        schedule();
      } else if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
    resetCamera() { moveCamera(identity()); },
    pairKey,
  };
}
