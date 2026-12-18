// run_script: the model writes a short JavaScript function that calls our browser tools in loops and conditions, so a task like
// "open 20 pages and read one value from each" costs one model turn instead of one per page.
//
// The code runs inside QuickJS (a JavaScript engine compiled to WebAssembly): it has no process, require, fetch, file or timer
// access, only the functions injected below. Every tools.x() call goes back to the host's callTool, which is the normal tool
// path with its approvals, private-tab rule, secret-field refusal and activity log, so the script cannot skip any of them.
import { getQuickJS } from 'quickjs-emscripten';

// What a script may call: the batch tools plus the reading tools. Nothing that asks the user, writes files, runs commands or uses connectors.
export const SCRIPT_TOOLS = new Set(['navigate', 'click', 'type', 'press_key', 'select_option', 'fill_form', 'scroll', 'back', 'wait', 'read_elements', 'page_map', 'read_network', 'snapshot']);
export const LIMITS = { calls: 60, ms: 120000, memory: 32 * 1024 * 1024, stack: 512 * 1024, out: 6000, failsInRow: 3 };

let qjs;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const show = (v) => { try { return typeof v === 'string' ? v : JSON.stringify(v) ?? String(v); } catch { return String(v); } };

/** Run `code` (the body of an async function; use await and return) and report what it logged and returned. Never throws. */
/**
 * A script that only waits and looks, over and over (a for/while loop of wait, snapshot or read_elements with no action), is polling for
 * a result. It cannot tell when the result has arrived unless it guesses the page right, and it runs out its count or its time either
 * way. The wait tool does this properly, so such a script is refused with that advice. '' when the script is fine.
 */
export function pollingLoop(code) {
  const c = String(code || '');
  const loop = /\b(for|while)\s*\(|\bdo\s*\{/.test(c);
  const looks = /tools\.(wait|snapshot|read_elements|read_network)\s*\(/.test(c);
  const acts = /tools\.(navigate|click|type|press_key|select_option|fill_form|back|scroll)\s*\(/.test(c);
  return loop && looks && !acts ? 'Not run: this script only waits and reads in a loop, which is polling for a result. Use the wait tool instead (not in a script): wait with text (what the result says when it is there), gone (a "Generating", "In corso" or "Loading" label), and settled: true for a reply still being written. It returns the moment the result is there, and asks the user on a long wait.' : '';
}

export async function runScript(code, { callTool, isStopped = () => false, limits = {}, clock = { waited: 0, since: 0 } }) {
  // clock.waited: milliseconds the host spent waiting for the user (an approval card), clock.since: when a wait that is still going on began.
  // That time does not count against the limit.
  const L = { ...LIMITS, ...limits };
  qjs ||= await getQuickJS();
  const rt = qjs.newRuntime();
  const vm = rt.newContext();
  const logs = [];
  const handles = [];
  const deferreds = [];
  let calls = 0, failsInRow = 0, abort = '', chain = Promise.resolve();
  const deadline = Date.now() + L.ms;
  const late = () => Date.now() > deadline + (clock.waited || 0) + (clock.since ? Date.now() - clock.since : 0);
  try {
    rt.setMemoryLimit(L.memory);
    rt.setMaxStackSize(L.stack);
    rt.setInterruptHandler(() => !!abort || isStopped() || late()); // ends a busy loop in the script

    const log = vm.newFunction('__log', (...args) => { if (logs.join('\n').length < L.out) logs.push(args.map((a) => show(vm.dump(a))).join(' ')); });
    handles.push(log);
    vm.setProp(vm.global, '__log', log);

    const call = vm.newFunction('__call', (nameH, argsH) => {
      const name = vm.getString(nameH), argsJson = vm.getString(argsH);
      const d = vm.newPromise();
      deferreds.push(d);
      const settle = (fn, text) => { const h = fn === 'resolve' ? vm.newString(text) : vm.newError(text); try { d[fn](h); } finally { h.dispose(); } };
      // Actions run one at a time, in the order the script asked, even when it starts several without waiting (Promise.all).
      chain = chain.then(async () => {
        try {
          if (abort) throw new Error(abort);
          if (isStopped()) { abort = 'The user pressed Stop.'; throw new Error(abort); }
          if (!SCRIPT_TOOLS.has(name)) throw new Error(`tools.${name} does not exist here. Available: ${[...SCRIPT_TOOLS].join(', ')}.`);
          if (++calls > L.calls) { abort = `Stopped: a script may make at most ${L.calls} tool calls.`; throw new Error(abort); }
          let args = {}; try { args = JSON.parse(argsJson) || {}; } catch { /* no arguments */ }
          const r = String(await callTool(name, args));
          if (/^denied/i.test(r)) { abort = 'Stopped: the user did not approve an action. Do not do it another way.'; throw new Error(r); }
          failsInRow = 0;
          settle('resolve', r);
        } catch (e) {
          if (++failsInRow >= L.failsInRow && !abort) abort = `Stopped: ${L.failsInRow} tool calls failed in a row.`;
          settle('reject', String(e?.message || e));
        }
      });
      d.settled.then(() => { try { rt.executePendingJobs(); } catch { /* the runtime is being closed */ } });
      return d.handle;
    });
    handles.push(call);
    vm.setProp(vm.global, '__call', call);

    const pre = vm.evalCode('globalThis.tools = new Proxy({}, { get: (_, n) => (a) => __call(String(n), JSON.stringify(a ?? {})) });\nglobalThis.console = { log: (...a) => __log(...a) };\n0');
    if (pre.error) { pre.error.dispose(); return { ok: false, text: 'The script sandbox could not start.' }; }
    pre.value.dispose();

    const started = vm.evalCode(`(async () => {\n${code}\n})()`, 'script.js');
    if (started.error) { const e = vm.dump(started.error); started.error.dispose(); return { ok: false, text: `The script did not compile: ${e?.message || show(e)}` }; }
    const promise = started.value;
    handles.push(promise);

    let state, graceEnd = 0;
    for (;;) {
      try { rt.executePendingJobs(); } catch { /* an uncaught error shows in the promise state */ }
      state = vm.getPromiseState(promise);
      if (state.type !== 'pending') break;
      if (late()) { abort ||= `Stopped: the script ran longer than ${Math.round(L.ms / 1000)} seconds.`; break; }
      if (abort && graceEnd && Date.now() > graceEnd) break; // it was told to stop and still has not: leave it
      if (abort) graceEnd ||= Date.now() + 1000;
      await Promise.race([chain, sleep(15)]);
    }

    const head = logs.length ? `Script output:\n${logs.join('\n')}\n` : '';
    const cut = (s) => (s.length > L.out ? `${s.slice(0, L.out)}\n[cut: the output is limited to ${L.out} characters]` : s);
    if (state.type === 'fulfilled') {
      const v = vm.dump(state.value); state.value.dispose();
      return { ok: true, text: cut(`${head}Script returned: ${v === undefined ? '(nothing)' : show(v)}${abort ? `\n${abort}` : ''}`) };
    }
    if (state.type === 'rejected') {
      const e = vm.dump(state.error); state.error.dispose();
      const msg = e?.message === 'interrupted' ? (isStopped() ? 'The user pressed Stop.' : `The script ran longer than ${Math.round(L.ms / 1000)} seconds and was stopped.`) : (e?.message ?? show(e));
      return { ok: false, text: cut(`${head}Script failed: ${abort || msg}`) };
    }
    return { ok: false, text: cut(`${head}${abort || 'The script did not finish.'}`) };
  } catch (e) {
    return { ok: false, text: `The script could not run: ${String(e?.message || e).slice(0, 300)}` };
  } finally {
    abort ||= 'closed'; // anything still queued does nothing
    await Promise.race([chain, sleep(1000)]).catch(() => {});
    for (const d of deferreds) { try { d.dispose(); } catch { /* already gone */ } }
    for (const h of handles) { try { if (h.alive) h.dispose(); } catch { /* already gone */ } }
    try { vm.dispose(); } catch { /* leaked handles: the runtime is dropped anyway */ }
    try { rt.dispose(); } catch { /* same */ }
  }
}
