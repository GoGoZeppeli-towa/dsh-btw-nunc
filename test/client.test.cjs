'use strict';

const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

let loaded;
const sessionStore = new Map();
globalThis.window = {
  __ModuleLoader__: { load(def) { loaded = def; } },
  sessionStorage: {
    getItem: (key) => (sessionStore.has(key) ? sessionStore.get(key) : null),
    setItem: (key, value) => { sessionStore.set(key, String(value)); },
    removeItem: (key) => { sessionStore.delete(key); },
  },
};
require('../client.js');

const windowEvents = new Map();
const documentEvents = new Map();

function listen(store, type, fn) {
  let set = store.get(type);
  if (set === undefined) store.set(type, set = new Set());
  set.add(fn);
}

function unlisten(store, type, fn) {
  const set = store.get(type);
  if (set !== undefined) set.delete(fn);
}

function fire(store, type, event) {
  for (const fn of [...(store.get(type) || [])]) fn(event);
}

window.innerHeight = 800;
window.innerWidth = 1200;
window.addEventListener = (type, fn) => listen(windowEvents, type, fn);
window.removeEventListener = (type, fn) => unlisten(windowEvents, type, fn);
window.fireEvent = (type, event) => fire(windowEvents, type, event);

globalThis.document = {
  body: { nodeType: 1 },
  addEventListener: (type, fn) => listen(documentEvents, type, fn),
  removeEventListener: (type, fn) => unlisten(documentEvents, type, fn),
  fireEvent: (type, event) => fire(documentEvents, type, event),
};

let hooks, tree, dirty, rendered, currentComponent, currentProps;

function createElement(type, props, ...children) {
  const next = { ...(props || {}) };
  if (children.length === 1) next.children = children[0];
  else if (children.length > 0) next.children = children;
  return { type, props: next };
}

function textOf(node) {
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node !== 'object') return String(node);
  return textOf(node.props.children);
}

function elements(node, out = []) {
  for (const el of Array.isArray(node) ? node : [node]) {
    if (el == null || typeof el !== 'object') continue;
    out.push(el);
    elements(el.props.children, out);
  }
  return out;
}

const triggerOf = (t) => elements(t).find((el) => el.type === 'button' && textOf(el) === '旁问');
const inputOf = (t) => elements(t).find((el) => el.type === 'input' && el.props.type === 'text');
const switchOf = (t) => elements(t).find((el) => el.type === 'input' && el.props.role === 'switch');
const askButton = (t) => elements(t).find((el) => el.type === 'button' && textOf(el) === '问');
const cancelButton = (t) => elements(t).find((el) => el.type === 'button' && textOf(el) === '取消');
const collapseButton = (t) => elements(t).find((el) => el.type === 'button' && textOf(el) === '收起');
const portalOf = (t) => elements(t).find((el) => el.type === 'portal');
const portals = (t) => elements(t).filter((el) => el.type === 'portal');
const dialogOf = (t) => {
  const portal = portalOf(t);
  return portal === undefined ? undefined : portal.props.children;
};
const answerBlock = (t) => elements(t).find((el) => el.props.style && el.props.style.whiteSpace === 'pre-wrap');
const tick = () => new Promise((resolve) => setImmediate(resolve));

const triggerNode = (h) => triggerOf(h.tree).props.ref.current;
const dialogNode = (h) => dialogOf(h.tree).props.ref.current;
const inputNode = (h) => inputOf(h.tree).props.ref.current;

function scheduleEffect(effect, deps) {
  const i = hooks.cursor++;
  const prev = hooks.effects[i];
  const changed = !prev || !deps || deps.length !== prev.length || deps.some((d, j) => !Object.is(d, prev[j]));
  if (changed) {
    hooks.effects[i] = deps;
    hooks.pending.push({ index: i, effect });
  }
}

const React = {
  createElement,
  Fragment: Symbol.for('react.fragment'),
  useState(initial) {
    const owner = hooks;
    const i = owner.cursor++;
    if (!(i in owner.states)) owner.states[i] = typeof initial === 'function' ? initial() : initial;
    return [owner.states[i], (value) => {
      const next = typeof value === 'function' ? value(owner.states[i]) : value;
      if (Object.is(next, owner.states[i])) return;
      owner.states[i] = next;
      if (owner === hooks) dirty = true;
    }];
  },
  useRef(initial) {
    const i = hooks.cursor++;
    if (!(i in hooks.refs)) hooks.refs[i] = { current: initial };
    return hooks.refs[i];
  },
  useSyncExternalStore(subscribe, getSnapshot) {
    const i = hooks.cursor++;
    if (!(i in hooks.subscribed)) hooks.subscribed[i] = subscribe(() => { dirty = true; });
    return getSnapshot();
  },
  useEffect(effect, deps) {
    scheduleEffect(effect, deps);
  },
  useLayoutEffect(effect, deps) {
    scheduleEffect(effect, deps);
  },
};

const ReactDOM = {
  createPortal(node, container) {
    return { type: 'portal', props: { children: node, container } };
  },
};

const plugin = loaded.factory((id) => {
  if (id === 'react') return React;
  assert.equal(id, 'react-dom');
  return ReactDOM;
});

/** The little a real DOM gives the component: a box, containment, focus. */
function domNode(type) {
  const node = {
    type,
    parent: null,
    rect: { top: 600, right: 700, bottom: 622, left: 600, width: 100, height: 22 },
    focused: 0,
    getBoundingClientRect() { return node.rect; },
    contains(target) {
      for (let n = target; n != null; n = n.parent) if (n === node) return true;
      return false;
    },
    focus() { node.focused += 1; },
  };
  return node;
}

function attachRefs(node, ancestors = []) {
  for (const el of Array.isArray(node) ? node : [node]) {
    if (el == null || typeof el !== 'object') continue;
    const ref = el.props.ref;
    let next = ancestors;
    if (ref) {
      if (ref.current === null) ref.current = domNode(el.type);
      ref.current.parent = ancestors.length > 0 ? ancestors[ancestors.length - 1] : null;
      next = [...ancestors, ref.current];
    }
    attachRefs(el.props.children, next);
  }
}

function flush() {
  for (let n = 0; n < 50 && (dirty || !rendered); n++) {
    dirty = false;
    hooks.cursor = 0;
    hooks.pending = [];
    tree = currentComponent(currentProps);
    rendered = true;
    attachRefs(tree);
    for (const { index, effect } of hooks.pending) {
      const cleanup = hooks.cleanups[index];
      hooks.cleanups[index] = undefined;
      if (typeof cleanup === 'function') cleanup();
      const next = effect();
      hooks.cleanups[index] = typeof next === 'function' ? next : undefined;
    }
  }
  return tree;
}

function unmountHooks(owner) {
  if (owner.unmounted) return;
  owner.unmounted = true;
  for (let i = 0; i < owner.cleanups.length; i++) {
    const cleanup = owner.cleanups[i];
    owner.cleanups[i] = undefined;
    if (typeof cleanup === 'function') cleanup();
  }
}

/** A stand-in for the settings form the Host serves for this plugin's namespace. */
function makeForm(showButton = true, options = {}) {
  let snapshot = {
    status: options.status || 'ready',
    value: { showButton, ...options.value },
    writable: options.writable !== false,
    revision: 1,
  };
  const listeners = new Set();
  const writes = [];
  const publish = (next) => {
    snapshot = { ...snapshot, ...next, revision: snapshot.revision + 1 };
    for (const listener of [...listeners]) listener();
  };
  return {
    writes,
    publish,
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(field, value) {
      writes.push([field, value]);
      if (options.fail === 'throw') return Promise.reject(new Error('nope'));
      if (options.fail) return Promise.resolve(false);
      publish({ value: { ...snapshot.value, [field]: value } });
      return Promise.resolve(true);
    },
  };
}

let liveHarness = null;

function mount(options = {}) {
  if (liveHarness !== null) liveHarness.unmount();

  const calls = [];
  const registrations = [];
  const execute = options.execute || (() => Promise.reject(new Error('unexpected execute')));
  const form = options.form === undefined ? makeForm() : options.form;
  let running = options.running !== false;
  const ctx = {
    slots: {
      inject(name, callback) { callback(name); },
      register(meta, Component) { registrations.push({ meta, Component }); return () => {}; },
    },
    remote: {
      commands: {
        execute(...args) { calls.push(args); return execute(...args); },
      },
    },
    get(name) {
      if (name === 'configForms') {
        if (form === null) return undefined;
        return { get(entryId) { assert.equal(entryId, 'dsh-btw-nunc'); return form; } };
      }
      return undefined;
    },
  };
  plugin.apply(ctx);

  const dock = registrations.find((r) => r.meta.name === 'conversation.composer.dock');
  assert.ok(dock, 'dock slot registration');
  const overlay = registrations.find((r) => r.meta.name === 'shell.overlay');
  assert.ok(overlay, 'overlay slot registration');
  const entry = options.slot === undefined ? dock : registrations.find((r) => r.meta.name === options.slot);
  assert.ok(entry, 'slot registration ' + options.slot);
  const hostTree = overlay.Component({});
  let host = null;
  currentComponent = entry.Component;
  currentProps = options.props || (entry === dock
    ? { sessionId: 'session-1', useSession: (select) => select({ running }) }
    : { view: 'page' });
  hooks = { cursor: 0, states: [], refs: [], effects: [], subscribed: [], pending: [], cleanups: [] };
  const ownHooks = hooks;
  dirty = true; rendered = false; tree = null;
  window.innerHeight = 800;
  window.innerWidth = 1200;
  flush();

  const h = {
    get tree() { return tree; }, calls, registrations, form, flush,
    get host() { return host; },
    mountHost() { host = domNode('div'); hostTree.props.ref(host); flush(); },
    unmountHost() { host = null; hostTree.props.ref(null); flush(); },
    setRunning(next) { running = next; dirty = true; flush(); },
    unmount() {
      unmountHooks(ownHooks);
      host = null;
      hostTree.props.ref(null);
      if (liveHarness === h) liveHarness = null;
    },
  };
  h.mountHost();
  liveHarness = h;
  return h;
}

afterEach(() => {
  if (liveHarness !== null) {
    liveHarness.unmount();
    liveHarness = null;
  }
  sessionStore.clear();
});

function openByClick(h) {
  triggerOf(h.tree).props.onClick();
  h.flush();
}

function type(h, value) {
  inputOf(h.tree).props.onChange({ target: { value } });
  h.flush();
}

async function mountWithAnswer(options = {}) {
  const h = mount({
    running: true,
    execute: () => Promise.resolve({ ok: true, value: { result: { kind: 'success', text: '还在跑。' } } }),
    ...options,
  });
  if (dialogOf(h.tree) === undefined) openByClick(h);
  type(h, '进度');
  askButton(h.tree).props.onClick();
  h.flush();
  await tick();
  h.flush();
  return h;
}

test('the plugin registers a dock button, an overlay host, a settings page and a command view', () => {
  const h = mount({ running: false });
  const dock = h.registrations.filter((r) => r.meta.name === 'conversation.composer.dock');
  assert.equal(dock.length, 1);
  assert.equal(dock[0].meta.id, 'btw');
  const overlay = h.registrations.filter((r) => r.meta.name === 'shell.overlay');
  assert.equal(overlay.length, 1);
  assert.equal(overlay[0].meta.id, 'btw');
  const settings = h.registrations.filter((r) => r.meta.name === 'plugins.bundle.config');
  assert.equal(settings.length, 1);
  assert.equal(settings[0].meta.key, 'dsh-btw-nunc');
  assert.equal(h.registrations.filter((r) => r.meta.name === 'conversation.chat.commandview').length, 1);
  assert.equal(h.registrations.some((r) => r.meta.name === 'plugins.row.config'), false);

  const buttons = elements(h.tree).filter((el) => el.type === 'button');
  assert.equal(buttons.length, 1);
  assert.equal(textOf(buttons[0]), '旁问');
  assert.equal(buttons[0].props['aria-haspopup'], 'dialog');
  assert.equal(buttons[0].props['aria-expanded'], false);
  assert.equal(dialogOf(h.tree), undefined, 'the dialog starts closed');
});

test('clicking the button opens a dialog above the dock button, clear of the right edge', () => {
  const h = mount({ running: false });
  openByClick(h);

  const dialog = dialogOf(h.tree);
  assert.ok(dialog);
  assert.equal(dialog.props.role, 'dialog');
  assert.equal(dialog.props['aria-label'], '旁问');
  assert.equal(dialog.props.style.position, 'fixed');
  assert.equal(dialog.props.style.right, '220px', 'the desktop pet keeps the corner');
  assert.equal(dialog.props.style.width, 'min(420px, calc(100vw - 236px))', 'and a narrow window still fits it');
  assert.equal(dialog.props.style.bottom, '206px', '6px above the dock button');
  assert.equal(dialog.props.style.maxHeight, 'min(50vh, 420px)');
  assert.equal(dialog.props.style.overflowY, 'auto');
  assert.equal(portalOf(h.tree).props.container, h.host, 'the dialog lives in the overlay host');
  assert.notEqual(h.host, document.body);
  assert.equal(triggerOf(h.tree).props['aria-expanded'], true);

  assert.equal(inputOf(h.tree).props.placeholder, '想知道主任务做到哪了？');
  assert.equal(inputOf(h.tree).props['aria-label'], '问问主任务');
  assert.equal(inputOf(h.tree).props.style.outline, undefined, 'the input keeps the browser focus ring');
  assert.equal(switchOf(h.tree), undefined, 'the dialog has no settings of its own');
  assert.equal(answerBlock(h.tree), undefined, 'no answer yet');
  assert.ok(collapseButton(h.tree));
});

test('the dialog waits for the overlay host and returns when the host remounts', () => {
  const h = mount({ running: false });
  h.unmountHost();
  openByClick(h);
  assert.equal(portalOf(h.tree), undefined, 'no dialog without a host to hold it');

  h.mountHost();
  assert.equal(portalOf(h.tree).props.container, h.host);

  h.unmountHost();
  assert.equal(portalOf(h.tree), undefined);
});

test('the dock button is hidden while the setting says so, and returns when it does not', () => {
  const form = makeForm(false);
  const h = mount({ running: true, form });
  assert.equal(h.tree, null, 'nothing in the dock');
  assert.equal(h.registrations.filter((r) => r.meta.name === 'conversation.chat.commandview').length, 1, '/btw keeps its card');

  form.publish({ value: { showButton: true } });
  h.flush();
  assert.equal(textOf(triggerOf(h.tree)), '旁问');
});

test('the dialog stays above the dock button and clear of the corner when the window resizes', () => {
  const h = mount({ running: false });
  openByClick(h);
  assert.equal(dialogOf(h.tree).props.style.bottom, '206px');

  window.innerHeight = 500;
  triggerNode(h).rect = { top: 400, right: 900 };
  window.fireEvent('resize');
  h.flush();

  assert.equal(dialogOf(h.tree).props.style.bottom, '106px');
  assert.equal(dialogOf(h.tree).props.style.right, '220px');
});

test('the settings page shows the dock button switch and writes changes back', async () => {
  const form = makeForm(true);
  const h = mount({ slot: 'plugins.bundle.config', form });
  assert.equal(switchOf(h.tree).props['aria-checked'], true);
  assert.equal(switchOf(h.tree).props.checked, true);
  assert.equal(switchOf(h.tree).props.disabled, false);
  assert.ok(textOf(h.tree).includes('在输入框右下角显示「旁问」按钮'));
  assert.ok(textOf(h.tree).includes('关掉后只能用 /btw'));

  switchOf(h.tree).props.onChange();
  h.flush();
  assert.equal(switchOf(h.tree).props.disabled, true, 'locked while the write is in flight');
  await tick();
  h.flush();

  assert.deepEqual(form.writes, [['showButton', false]]);
  assert.equal(switchOf(h.tree).props['aria-checked'], false, 'the saved value comes back through the form');
  assert.equal(switchOf(h.tree).props.disabled, false);
});

test('a failed or rejected save keeps the switch where it was and says so', async () => {
  for (const fail of [true, 'throw']) {
    const form = makeForm(true, { fail });
    const h = mount({ slot: 'plugins.bundle.config', form });
    switchOf(h.tree).props.onChange();
    h.flush();
    await tick();
    h.flush();

    assert.deepEqual(form.writes, [['showButton', false]], String(fail));
    assert.equal(switchOf(h.tree).props['aria-checked'], true, String(fail));
    assert.equal(switchOf(h.tree).props.disabled, false, String(fail));
    assert.ok(textOf(h.tree).includes('保存失败，设置未改变。'), String(fail));
  }
});

test('the switch is locked while the setting cannot be read or written', () => {
  const cases = [
    ['no settings service', null, '当前无法在这里修改此设置。'],
    ['still loading', makeForm(true, { status: 'loading' }), '正在读取设置…'],
    ['not served', makeForm(true, { status: 'unavailable' }), '当前无法在这里修改此设置。'],
    ['read only', makeForm(true, { writable: false }), '当前无法在这里修改此设置。'],
  ];
  for (const [name, form, hint] of cases) {
    const h = mount({ slot: 'plugins.bundle.config', form });
    assert.equal(switchOf(h.tree).props.disabled, true, name);
    switchOf(h.tree).props.onChange();
    h.flush();
    assert.ok(textOf(h.tree).includes(hint), name);
  }
});

test('the settings entry renders nothing outside the page view', () => {
  const h = mount({ slot: 'plugins.bundle.config', props: { view: 'summary' } });
  assert.equal(h.tree, null);
});

test('the dialog submits the question as a /btw command', async (t) => {
  // The request never answers, so its 60 second timer must not outlive the test.
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = mount({ running: true, execute: () => new Promise(() => {}) });
  openByClick(h);
  type(h, '进度');
  askButton(h.tree).props.onClick();
  h.flush();
  await tick();

  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].slice(0, 3), ['session-1', '/btw 进度', []]);
  assert.ok(h.calls[0][3] instanceof AbortSignal, 'a 4th argument carries the abort signal');
});

test('a dialog opened by hand never closes by itself', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = mount({ running: true });
  openByClick(h);
  assert.ok(dialogOf(h.tree));

  h.setRunning(false);
  t.mock.timers.tick(10000);
  h.flush();
  assert.ok(dialogOf(h.tree));
});

test('a running flicker does not clear the typed question or the last answer', async () => {
  const h = await mountWithAnswer();
  assert.ok(dialogOf(h.tree));

  type(h, '下一问');
  h.setRunning(false);
  assert.equal(inputOf(h.tree).props.value, '下一问', 'the question survives running false');
  assert.equal(textOf(answerBlock(h.tree)), '还在跑。', 'the answer survives running false');

  h.setRunning(true);
  assert.equal(inputOf(h.tree).props.value, '下一问');
  assert.equal(textOf(answerBlock(h.tree)), '还在跑。');
});

test('empty questions are not submitted', async () => {
  const h = mount({ running: true });
  openByClick(h);
  let prevented = 0;
  inputOf(h.tree).props.onKeyDown({ key: 'Enter', preventDefault() { prevented += 1; } });
  h.flush();
  assert.equal(prevented, 1);
  await tick();
  assert.equal(h.calls.length, 0);

  askButton(h.tree).props.onClick();
  h.flush();
  await tick();
  assert.equal(h.calls.length, 0);

  type(h, '   ');
  assert.equal(askButton(h.tree).props.disabled, true);
  inputOf(h.tree).props.onKeyDown({ key: 'Enter', preventDefault() {} });
  h.flush();
  await tick();
  assert.equal(h.calls.length, 0);
});

test('pressing Enter while an IME composition is active does not submit', async () => {
  const h = mount({ running: true });
  openByClick(h);
  type(h, '进度');
  let prevented = 0;
  inputOf(h.tree).props.onKeyDown({
    key: 'Enter',
    nativeEvent: { isComposing: true },
    preventDefault() { prevented += 1; },
  });
  h.flush();
  await tick();
  assert.equal(prevented, 0, 'the composing Enter is left to the IME');
  assert.equal(h.calls.length, 0);
  assert.equal(askButton(h.tree).props.disabled, false, 'the non-empty draft is still submittable');
});

test('a successful answer clears the question and shows it in the dialog', async () => {
  let release;
  const pendingResult = new Promise((resolve) => { release = resolve; });
  const h = mount({ running: true, execute: () => pendingResult });
  openByClick(h);
  type(h, '进度');
  askButton(h.tree).props.onClick();
  h.flush();
  await tick();
  h.flush();

  assert.equal(h.calls.length, 1);
  assert.deepEqual(h.calls[0].slice(0, 3), ['session-1', '/btw 进度', []]);
  assert.equal(h.calls[0].length, 4);
  assert.ok(h.calls[0][3] instanceof AbortSignal, 'a 4th argument carries the abort signal');
  assert.equal(inputOf(h.tree).props.disabled, true, 'the input is disabled while asking');
  assert.equal(cancelButton(h.tree).props.disabled, false, 'cancel stays clickable');
  assert.equal(askButton(h.tree), undefined, 'the submit button becomes cancel');
  assert.equal(textOf(answerBlock(h.tree)), '正在看主任务…');

  inputOf(h.tree).props.onKeyDown({
    key: 'Enter',
    nativeEvent: { isComposing: false },
    preventDefault() {},
  });
  h.flush();
  await tick();
  assert.equal(h.calls.length, 1, 'only one request can be in flight');

  release({ ok: true, value: { result: { kind: 'success', text: '已完成 1/3 步' } } });
  await tick();
  h.flush();

  assert.equal(inputOf(h.tree).props.value, '', 'success clears the question');
  assert.equal(inputOf(h.tree).props.disabled, false);
  assert.ok(askButton(h.tree));
  assert.equal(portals(h.tree).length, 1);
  assert.match(textOf(dialogOf(h.tree)), /旁问 · 截至 \d{2}:\d{2}:\d{2}/);
  assert.equal(textOf(answerBlock(h.tree)), '已完成 1/3 步');
});

test('success and every failure shape render their own text in the dialog', async () => {
  const errorColor = 'var(--dsw-alias-state-error-primary)';
  const cases = [
    ['success', { ok: true, value: { result: { kind: 'success', text: '已完成 1/3 步' } } }, '已完成 1/3 步', 'var(--dsw-alias-label-primary)'],
    ['transport failure', { ok: false, error: { message: '网络断了' } }, '旁问请求失败：网络断了', errorColor],
    ['unknown command', { ok: true, value: undefined }, '未知命令 /btw', errorColor],
    ['command error', { ok: true, value: { result: { kind: 'error', text: '旁问失败：模型超时' } } }, '旁问失败：模型超时', errorColor],
    ['empty success', { ok: true, value: { result: { kind: 'success', text: null } } }, '', 'var(--dsw-alias-label-primary)'],
    ['no outcome', { ok: true, value: {} }, '旁问请求失败', errorColor],
    ['no result', null, '旁问请求失败', errorColor],
  ];
  for (const [name, result, text, color] of cases) {
    const h = mount({ running: true, execute: () => Promise.resolve(result) });
    openByClick(h);
    type(h, '进度');
    askButton(h.tree).props.onClick();
    h.flush();
    await tick();
    h.flush();

    assert.ok(dialogOf(h.tree), name + ': the dialog is open');
    assert.equal(textOf(answerBlock(h.tree)), text, name + ': answer text');
    assert.equal(answerBlock(h.tree).props.style.color, color, name + ': answer color');
    assert.equal(inputOf(h.tree).props.value, name === 'success' || name === 'empty success' ? '' : '进度', name + ': question handling');
    assert.equal(inputOf(h.tree).props.disabled, false, name + ': back to idle');
    assert.ok(askButton(h.tree), name + ': the submit button comes back');
  }
});

test('a thrown or rejected execute shows the failure prefix with its message', async () => {
  const cases = [
    ['synchronous throw', () => { throw new Error('网络断了'); }, '旁问请求失败：网络断了'],
    ['rejected error', () => Promise.reject(new Error('连接中断')), '旁问请求失败：连接中断'],
    ['rejected string', () => Promise.reject('断线'), '旁问请求失败：断线'],
  ];
  for (const [name, execute, text] of cases) {
    const h = mount({ running: true, execute });
    openByClick(h);
    type(h, '进度');
    askButton(h.tree).props.onClick();
    h.flush();
    await tick();
    h.flush();

    assert.equal(textOf(answerBlock(h.tree)), text, name);
    assert.equal(inputOf(h.tree).props.value, '进度', name + ': the question stays');
  }
});

test('cancelling a request returns to idle, keeps the question, and shows no answer', async () => {
  const h = mount({
    running: true,
    execute: (sessionId, line, attachments, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  });
  openByClick(h);
  type(h, '它卡在哪了？');
  askButton(h.tree).props.onClick();
  h.flush();
  await tick();
  h.flush();

  const signal = h.calls[0][3];
  assert.equal(signal.aborted, false);
  cancelButton(h.tree).props.onClick();
  h.flush();
  assert.equal(signal.aborted, true);
  await tick();
  h.flush();

  assert.equal(answerBlock(h.tree), undefined, 'no answer after a user cancel');
  assert.equal(inputOf(h.tree).props.value, '它卡在哪了？');
  assert.equal(inputOf(h.tree).props.disabled, false);
  assert.ok(askButton(h.tree));
  assert.equal(cancelButton(h.tree), undefined);
});

test('a request that runs past 60 seconds is aborted and shows the timeout text', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = mount({
    running: true,
    execute: (sessionId, line, attachments, signal) => new Promise((resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')));
    }),
  });
  openByClick(h);
  type(h, '还卡着吗？');
  askButton(h.tree).props.onClick();
  h.flush();
  await tick();
  h.flush();

  const signal = h.calls[0][3];
  t.mock.timers.tick(59999);
  h.flush();
  assert.equal(signal.aborted, false);
  assert.equal(textOf(answerBlock(h.tree)), '正在看主任务…');

  t.mock.timers.tick(1);
  assert.equal(signal.aborted, true);
  await tick();
  h.flush();

  assert.equal(textOf(answerBlock(h.tree)), '旁问超过 60 秒没有返回，已取消');
  assert.equal(answerBlock(h.tree).props.style.color, 'var(--dsw-alias-label-secondary)');
  assert.equal(inputOf(h.tree).props.value, '还卡着吗？');
  assert.equal(inputOf(h.tree).props.disabled, false);
  assert.ok(askButton(h.tree));
});

test('收起, Escape, the button and an outside click close the dialog; clicks inside do not', () => {
  const h = mount({ running: false });
  const trigger = triggerNode(h);
  openByClick(h);
  const dialog = dialogNode(h);

  document.fireEvent('mousedown', { target: dialog });
  h.flush();
  assert.ok(dialogOf(h.tree), 'a click inside the dialog keeps it open');

  document.fireEvent('mousedown', { target: trigger });
  h.flush();
  assert.ok(dialogOf(h.tree), 'a press on the button leaves it open for the click itself');

  collapseButton(h.tree).props.onClick();
  h.flush();
  assert.equal(dialogOf(h.tree), undefined, '收起 closes it');
  assert.ok(triggerOf(h.tree), 'the dock button stays');

  openByClick(h);
  document.fireEvent('keydown', { key: 'Escape' });
  h.flush();
  assert.equal(dialogOf(h.tree), undefined, 'Escape closes it');

  openByClick(h);
  document.fireEvent('mousedown', { target: {} });
  h.flush();
  assert.equal(dialogOf(h.tree), undefined, 'a click outside closes it');

  openByClick(h);
  triggerOf(h.tree).props.onClick();
  h.flush();
  assert.equal(dialogOf(h.tree), undefined, 'clicking the button again closes it');
});

test('an answer that lands after the dialog was closed by hand is dropped', async () => {
  let resolveSecond;
  let request = 0;
  const h = mount({
    running: true,
    execute: () => {
      request += 1;
      if (request === 1) return Promise.resolve({ ok: true, value: { result: { kind: 'success', text: '第一次答案' } } });
      return new Promise((resolve) => { resolveSecond = resolve; });
    },
  });
  openByClick(h);
  type(h, '进度');
  askButton(h.tree).props.onClick();
  h.flush();
  await tick();
  h.flush();
  assert.equal(textOf(answerBlock(h.tree)), '第一次答案');

  type(h, '第二问');
  askButton(h.tree).props.onClick();
  h.flush();
  await tick();
  h.flush();
  assert.equal(textOf(answerBlock(h.tree)), '正在看主任务…', 'the waiting line replaces the old answer');

  collapseButton(h.tree).props.onClick();
  h.flush();
  assert.equal(dialogOf(h.tree), undefined);

  resolveSecond({ ok: true, value: { kind: 'success', text: '第二次答案' } });
  await tick();
  h.flush();

  assert.equal(dialogOf(h.tree), undefined, 'the closed dialog does not reopen');
  assert.equal(triggerOf(h.tree).props['aria-expanded'], false);
});

test('opening by hand puts the cursor in the question box, and closing gives focus back', (t) => {
  t.after(() => { document.activeElement = undefined; });
  const h = mount({ running: false });
  const composer = { focused: 0, focus() { composer.focused += 1; } };
  document.activeElement = composer;

  openByClick(h);
  const input = inputNode(h);
  assert.equal(input.focused, 1, 'the question box takes focus');

  document.activeElement = input;
  collapseButton(h.tree).props.onClick();
  h.flush();
  assert.equal(dialogOf(h.tree), undefined);
  assert.equal(composer.focused, 1, 'focus goes back to where it was');

  const outside = { focused: 0, focus() { outside.focused += 1; } };
  document.activeElement = outside;
  openByClick(h);
  document.fireEvent('mousedown', { target: outside });
  h.flush();
  assert.equal(dialogOf(h.tree), undefined);
  assert.equal(outside.focused, 0, 'closing on an outside click leaves the focus where it is');
});

function commandCard() {
  const h = mount({ running: false });
  const entry = h.registrations.find((r) => r.meta.name === 'conversation.chat.commandview');
  assert.ok(entry, 'command view slot registration');
  return entry.Component;
}

function commandNode(overrides = {}) {
  return {
    kind: 'command',
    seq: 3,
    time: 1700000000000,
    commandId: 'command-1',
    name: 'btw',
    args: '现在做到哪了',
    outcome: { kind: 'success', text: '主任务正在执行第 2 步。' },
    ...overrides,
  };
}

const headerOf = (tree) => elements(tree).find((el) => el.props.style && el.props.style.justifyContent === 'space-between');
const questionOf = (tree) => {
  const header = headerOf(tree);
  assert.ok(header, 'question row');
  return elements(header).find((el) => el.type === 'span' && el.props.style && el.props.style.minWidth === 0);
};
const foldButtonOf = (tree) => elements(tree).find((el) => el.type === 'button');

function mountCard(overrides = {}, sessionId = 'session-1') {
  return mount({
    running: false,
    slot: 'conversation.chat.commandview',
    props: { node: commandNode(overrides), sessionId },
  });
}

const ANSWER_TEXT = '主任务正在执行第 2 步。';

test('apply registers one command view entry keyed btw', () => {
  const h = mount({ running: false });
  const entries = h.registrations.filter((r) => r.meta.name === 'conversation.chat.commandview');
  assert.equal(entries.length, 1);
  assert.equal(entries[0].meta.key, 'btw');
  assert.equal(typeof entries[0].Component, 'function');
});

test('a running command announces the waiting line only', () => {
  const Card = commandCard();
  const tree = Card({ node: commandNode({ outcome: null }) });
  assert.equal(textOf(tree), '正在看主任务…');
  assert.equal(tree.props.style.color, 'var(--dsw-alias-label-tertiary)');
  assert.equal(tree.props['aria-live'], 'polite');
  assert.ok(!textOf(tree).includes('主任务正在执行第 2 步。'));
  assert.ok(!textOf(tree).includes('旁问'));
  assert.equal(foldButtonOf(tree), undefined, 'no fold control while running');
});

test('a success answer renders paragraphs, bullets and bold in full', () => {
  const Card = commandCard();
  const answer = [
    '先看结论：第 2 步正在跑。',
    '它还在核对输入。',
    '',
    '- 已完成 **日志** 收集',
    '- 正在补客户端测试',
  ].join('\n');
  const tree = Card({
    node: commandNode({ args: '  现在做到哪了  ', outcome: { kind: 'success', text: answer } }),
  });

  const card = elements(tree).find((el) => el.props.role === 'group');
  assert.ok(card);
  assert.equal(card.props['aria-label'], '旁问');
  assert.equal(card.props['aria-live'], 'polite');
  assert.equal(card.props.style.background, 'var(--dsw-alias-bg-layer-1)');
  assert.equal(card.props.style.border, '1px solid var(--dsw-alias-border-l2)');
  assert.equal(card.props.style.borderRadius, 'var(--dsw-radius-sm)');
  assert.equal(card.props.style.padding, '8px 12px');
  assert.equal(card.props.style.fontSize, '13px');
  assert.equal(card.props.style.lineHeight, 1.6);
  assert.equal(card.props.style.color, 'var(--dsw-alias-label-primary)');
  assert.equal(card.props.style.overflowWrap, 'anywhere');
  assert.equal(card.props.style.whiteSpace, 'normal');

  const header = headerOf(tree);
  assert.ok(header);
  assert.equal(textOf(questionOf(tree)), '旁问 现在做到哪了');
  assert.equal(header.props.style.color, 'var(--dsw-alias-label-secondary)');
  assert.equal(header.props.style.fontSize, '12px');
  assert.equal(header.props.style.marginBottom, '4px');
  assert.equal(header.props.style.display, 'flex');
  assert.equal(header.props.style.justifyContent, 'space-between');
  assert.equal(header.props.style.alignItems, 'flex-start');
  assert.equal(header.props.style.gap, '8px');

  assert.equal(elements(tree).filter((el) => el.type === 'p').length, 2, 'two paragraphs');
  const items = elements(tree).filter((el) => el.type === 'li');
  assert.equal(items.length, 2, 'two list items');
  assert.deepEqual(items.map(textOf), ['已完成 日志 收集', '正在补客户端测试']);
  const strong = elements(tree).filter((el) => el.type === 'strong');
  assert.equal(strong.length, 1);
  assert.equal(textOf(strong[0]), '日志');
  assert.equal(elements(tree).filter((el) => el.type === 'br').length, 1, 'single newline becomes br');
  assert.equal(elements(tree).some((el) => el.type === 'pre'), false, 'no pre');
  const fold = foldButtonOf(tree);
  assert.equal(elements(tree).filter((el) => el.type === 'button').length, 1, 'one fold control');
  assert.equal(textOf(fold), '收起');
  assert.equal(fold.props.type, 'button');
  assert.equal(fold.props['aria-expanded'], true);
  assert.equal(fold.props.style.color, 'var(--dsw-alias-label-secondary)');
  assert.equal(fold.props.style.fontSize, '12px');
  assert.equal(fold.props.style.fontFamily, 'inherit');
  assert.equal(fold.props.style.flexShrink, 0);
  assert.equal(fold.props.style.background, 'none');
  assert.equal(fold.props.style.border, 'none');
  assert.equal(fold.props.style.padding, 0);
  assert.equal(fold.props.style.cursor, 'pointer');
  assert.equal(elements(tree).some((el) => el.type === 'details' || el.type === 'summary'), false);
  assert.ok(!elements(tree).some((el) => el.props.style && el.props.style.color === 'var(--dsw-alias-state-error-primary)'));

  const full = textOf(tree);
  for (const piece of ['先看结论：第 2 步正在跑。', '它还在核对输入。', '已完成 日志 收集', '正在补客户端测试']) {
    assert.ok(full.includes(piece), 'visible by default: ' + piece);
  }
});

test('a bare /btw falls back to 进度 for null and empty args', () => {
  const Card = commandCard();
  for (const args of [null, '']) {
    const tree = Card({
      node: commandNode({ args, outcome: { kind: 'success', text: '还在跑。' } }),
    });
    assert.equal(textOf(questionOf(tree)), '旁问 进度', JSON.stringify(args));
  }
});

test('an error outcome renders its text with the error color', () => {
  const Card = commandCard();
  const tree = Card({
    node: commandNode({ outcome: { kind: 'error', text: '旁问失败：模型超时' } }),
  });
  const answer = elements(tree).find((el) => textOf(el) === '旁问失败：模型超时');
  assert.ok(answer);
  assert.equal(answer.props.style.color, 'var(--dsw-alias-state-error-primary)');
  assert.ok(textOf(tree).includes('旁问失败：模型超时'));
  assert.equal(headerOf(tree).props.style.color, 'var(--dsw-alias-label-secondary)');
});

test('missing or non-string answer text shows the placeholder without throwing', () => {
  const Card = commandCard();
  const cases = [
    ['missing text', { outcome: { kind: 'success' } }],
    ['numeric text', { outcome: { kind: 'success', text: 42 } }],
    ['null text', { outcome: { kind: 'error', text: null } }],
    ['empty text', { outcome: { kind: 'success', text: '' } }],
    ['missing outcome', { outcome: undefined }],
  ];
  for (const [name, patch] of cases) {
    let tree;
    assert.doesNotThrow(() => { tree = Card({ node: commandNode(patch) }); }, name);
    assert.ok(textOf(tree).includes('（没有内容）'), name + ' shows placeholder');
    assert.ok(textOf(tree).includes('旁问'), name + ' keeps the question line');
  }
  let tree;
  assert.doesNotThrow(() => { tree = Card({ node: { outcome: { kind: 'success', text: '在跑' } } }); });
  assert.equal(textOf(questionOf(tree)), '旁问 进度', 'missing args falls back');
  assert.doesNotThrow(() => Card({ node: {} }));
  assert.ok(textOf(Card({ node: {} })).includes('（没有内容）'));
  assert.doesNotThrow(() => Card({ node: null }));
  assert.doesNotThrow(() => Card({}));
});

test('the fold button hides the answer, keeps the question row, and unfolds again', () => {
  const h = mountCard();
  assert.ok(textOf(h.tree).includes(ANSWER_TEXT));
  assert.equal(textOf(foldButtonOf(h.tree)), '收起');

  foldButtonOf(h.tree).props.onClick();
  h.flush();
  assert.ok(!textOf(h.tree).includes(ANSWER_TEXT), 'folded card hides the answer');
  assert.equal(textOf(questionOf(h.tree)), '旁问 现在做到哪了');
  assert.equal(textOf(foldButtonOf(h.tree)), '展开');
  assert.equal(foldButtonOf(h.tree).props['aria-expanded'], false);
  assert.equal(elements(h.tree).filter((el) => el.type === 'p').length, 0, 'no answer paragraphs');
  assert.equal(headerOf(h.tree).props.style.marginBottom, 0);
  assert.equal(sessionStore.get('dsh-btw-nunc:folded:session-1:command-1'), '1');

  foldButtonOf(h.tree).props.onClick();
  h.flush();
  assert.ok(textOf(h.tree).includes(ANSWER_TEXT), 'unfolding restores the answer');
  assert.equal(textOf(foldButtonOf(h.tree)), '收起');
  assert.equal(foldButtonOf(h.tree).props['aria-expanded'], true);
  assert.equal(sessionStore.has('dsh-btw-nunc:folded:session-1:command-1'), false, 'unfolding clears the stored fold');
});

test('the fold survives a remount of the same card and is scoped to its session', () => {
  let h = mountCard();
  foldButtonOf(h.tree).props.onClick();
  h.flush();
  h.unmount();

  h = mountCard();
  assert.ok(!textOf(h.tree).includes(ANSWER_TEXT), 'remounted card comes back folded');
  assert.equal(textOf(foldButtonOf(h.tree)), '展开');

  h = mountCard({}, 'session-2');
  assert.ok(textOf(h.tree).includes(ANSWER_TEXT), 'another session starts unfolded');

  h = mountCard({ commandId: 'command-2' });
  assert.ok(textOf(h.tree).includes(ANSWER_TEXT), 'another card starts unfolded');

  h = mount({ running: false, slot: 'conversation.chat.commandview', props: { node: commandNode() } });
  foldButtonOf(h.tree).props.onClick();
  h.flush();
  assert.equal(sessionStore.get('dsh-btw-nunc:folded:command-1'), '1', 'a card without a session id keys on the command alone');
});

test('a card without a command id or a usable sessionStorage still folds while mounted', () => {
  let h = mountCard({ commandId: undefined });
  foldButtonOf(h.tree).props.onClick();
  h.flush();
  assert.ok(!textOf(h.tree).includes(ANSWER_TEXT));
  assert.equal(sessionStore.size, 0, 'nothing is stored without a command id');

  const real = window.sessionStorage;
  for (const broken of [undefined, {
    getItem() { throw new Error('denied'); },
    setItem() { throw new Error('denied'); },
    removeItem() { throw new Error('denied'); },
  }]) {
    window.sessionStorage = broken;
    try {
      h = mountCard();
      assert.equal(textOf(foldButtonOf(h.tree)), '收起');
      foldButtonOf(h.tree).props.onClick();
      h.flush();
      assert.ok(!textOf(h.tree).includes(ANSWER_TEXT));
    } finally {
      window.sessionStorage = real;
    }
  }
});
