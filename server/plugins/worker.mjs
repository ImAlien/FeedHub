import { parentPort, workerData } from 'node:worker_threads';
import { getQuickJS } from 'quickjs-emscripten';

// Only this trusted bridge runs in Node. Plugin source runs exclusively in QuickJS/WASM.
try {
  const engine = await getQuickJS();
  const runtime = engine.newRuntime();
  runtime.setMemoryLimit(32 * 1024 * 1024);
  runtime.setMaxStackSize(512 * 1024);
  const deadline = Date.now() + workerData.timeout;
  runtime.setInterruptHandler(() => Date.now() > deadline);
  runtime.setModuleLoader(() => { throw new Error('External imports are disabled'); });
  const vm = runtime.newContext();
  const errorMessage = handle => {
    const error = vm.dump(handle);
    return error && typeof error === 'object' && error.message ? String(error.message) : String(error);
  };
  const pending = new Map();
  let counter = 0;
  const bridge = vm.newFunction('__bridge', (methodHandle, dataHandle) => {
    const method = vm.getString(methodHandle);
    const data = vm.getString(dataHandle);
    if (data.length > 2 * 1024 * 1024) throw new Error('Bridge payload too large');
    const promise = vm.newPromise();
    const id = ++counter;
    pending.set(id, promise);
    parentPort.postMessage({ type: 'rpc', id, method, data });
    return promise.handle;
  });
  vm.setProp(vm.global, '__bridge', bridge);
  bridge.dispose();
  parentPort.on('message', message => {
    const promise = pending.get(message.id);
    if (!promise) return;
    pending.delete(message.id);
    const value = vm.newString(JSON.stringify(message.error ? { error: message.error } : { value: message.value }));
    promise.resolve(value); value.dispose();
    runtime.executePendingJobs();
  });
  const init = vm.evalCode(workerData.code + '\nglobalThis.__fetchFeed = fetchFeed;', 'index.js', { type: 'module' });
  if (init.error) throw new Error(errorMessage(init.error));
  init.value.dispose();
  const call = vm.evalCode(`
    const bridge = globalThis.__bridge;
    delete globalThis.__bridge;
    const rpc = async (method, data) => {
      const result = JSON.parse(await bridge(method, JSON.stringify(data)));
      if (result.error) throw new Error(result.error);
      return result.value;
    };
    const context = Object.freeze({
      input: () => rpc('input', null),
      fetch: async url => {
        const res = await rpc('fetch', String(url));
        return Object.freeze({ ok: true, status: res.status, text: async () => res.body, json: async () => JSON.parse(res.body) });
      },
      logger: Object.freeze({ info: msg => rpc('log', ['info', String(msg)]), warn: msg => rpc('log', ['warn', String(msg)]), error: msg => rpc('log', ['error', String(msg)]) }),
      cache: Object.freeze({ get: key => rpc('cache.get', String(key)), set: (key, value, ttl = 300) => rpc('cache.set', { key: String(key), value, ttl }) }),
      parseFeed: xml => rpc('parseFeed', String(xml)),
      env: Object.freeze({}), timeout: ${workerData.timeout}, rateLimit: Object.freeze({ maxRequests: 25 })
    });
    Promise.resolve(__fetchFeed(${JSON.stringify(workerData.config)}, context)).then(value => JSON.stringify(value));
  `);
  if (call.error) throw new Error(errorMessage(call.error));
  const pump = setInterval(() => runtime.executePendingJobs(), 5);
  const resolved = await vm.resolvePromise(call.value);
  clearInterval(pump);
  if (resolved.error) throw new Error(errorMessage(resolved.error));
  const serialized = vm.getString(resolved.value);
  if (serialized.length > 2 * 1024 * 1024) throw new Error('Plugin result exceeds 2 MB');
  parentPort.postMessage({ type: 'result', value: JSON.parse(serialized) });
} catch (error) {
  parentPort.postMessage({ type: 'error', error: error instanceof Error ? error.message : String(error) });
}
