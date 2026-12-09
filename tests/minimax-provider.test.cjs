const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const React = require('react');
const { create, act } = require('react-test-renderer');
const ts = require('typescript');

const requests = [];
const exportsObject = {};
const source = readFileSync(resolve('src/components/AIConfig/index.tsx'), 'utf8');
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true },
}).outputText;
vm.runInNewContext(compiled, {
  exports: exportsObject,
  require(name) {
    if (name === '@tauri-apps/api/core') return { invoke: async (command, args) => {
      requests.push(JSON.parse(JSON.stringify({ command, args })));
    } };
    if (name === '../../lib/logger') return { aiLogger: { info() {}, error() {} } };
    if (name === 'react-i18next') return { useTranslation: () => ({ t: key => key }) };
    if (name === 'framer-motion') return { motion: { div: 'div' }, AnimatePresence: ({ children }) => children };
    return require(name);
  },
});
const { ProviderDialog } = exportsObject;
// Read the real Rust catalog so recommendation tests exercise the shipped defaults.
const catalog = readFileSync('src-tauri/src/commands/config.rs', 'utf8')
  .split('id: "minimax".to_string(),')[1].split('id: "venice".to_string(),')[0];
const suggested_models = [...catalog.matchAll(/id: "([^"]+)"\.to_string\(\),\s+name: "([^"]+)"\.to_string\(\),\s+description: Some\("([^"]+)"\.to_string\(\)\),\s+context_window: Some\((\d+)\),\s+max_tokens: Some\((\d+)\),\s+recommended: (true|false)/g)]
  .map(([, id, name, description, context, output, recommended]) => ({
    id, name, description, context_window: Number(context), max_tokens: Number(output), recommended: recommended === 'true',
  }));
const provider = { id: 'minimax', name: 'MiniMax', default_base_url: 'https://api.minimax.io/anthropic', api_type: 'anthropic-messages', suggested_models, requires_api_key: true, docs_url: null };
const text = node => node.children.map(child => typeof child === 'string' ? child : text(child)).join('');
const button = (root, label) => root.findAllByType('button').find(node => text(node) === label);
async function render(editingProvider) {
  requests.length = 0;
  let view;
  await act(async () => { view = create(React.createElement(ProviderDialog, { officialProviders: [provider], editingProvider, onClose() {}, onSave() {} })); });
  if (!editingProvider) await act(async () => view.root.findAllByType('button').find(node => text(node).startsWith('MiniMax')).props.onClick());
  return view;
}
async function save(view) {
  await act(async () => (button(view.root, 'aiConfig.save') || button(view.root, 'aiConfig.update')).props.onClick());
  assert.equal(requests.length, 1);
  assert.equal(requests[0].command, 'save_provider');
  view.unmount();
  return requests[0].args;
}

test('new MiniMax provider recommends only Flash, with M4 and M3 as alternatives', async () => {
  assert.deepEqual(suggested_models.map(m => m.id), ['MiniMax-M3.1-Flash', 'MiniMax-M4', 'MiniMax-M3']);
  const args = await save(await render());
  assert.equal(args.baseUrl, 'https://api.minimax.io/anthropic');
  assert.equal(args.apiType, 'anthropic-messages');
  assert.deepEqual(args.models.map(m => m.id), ['MiniMax-M3.1-Flash']);
  assert.equal(args.models[0].context_window, 1000000);
  assert.equal(args.models[0].max_tokens, 524288);
  assert.deepEqual(args.models[0].input, ['text', 'image', 'video']);
  assert.equal(args.models[0].reasoning, true);
  assert.deepEqual(args.models[0].cost, { input: 0.15, output: 0.6, cache_read: 0.015, cache_write: null });
});

test('selecting M4 saves its direct model limits, capabilities and pricing', async () => {
  const view = await render();
  await act(async () => view.root.findAllByType('button').find(node => text(node).includes('Fast adaptive reasoning')).props.onClick());
  await act(async () => view.root.findAllByType('button').find(node => text(node).includes('Multimodal adaptive reasoning')).props.onClick());
  const args = await save(view);
  assert.deepEqual(args.models.map(model => model.id), ['MiniMax-M4']);
  const [model] = args.models;
  assert.equal(model.context_window, 1000000);
  assert.equal(model.max_tokens, 262144);
  assert.deepEqual(model.input, ['text', 'image', 'video']);
  assert.equal(model.reasoning, true);
  assert.deepEqual(model.cost, { input: 0.8, output: 3.1, cache_read: 0.05, cache_write: null });
});

test('M3 remains an explicit alternative with standard-tier pricing', async () => {
  const view = await render();
  await act(async () => view.root.findAllByType('button').find(node => text(node).includes('Fast adaptive reasoning')).props.onClick());
  await act(async () => view.root.findAllByType('button').find(node => text(node).includes('Flagship reasoning')).props.onClick());
  const args = await save(view);
  assert.deepEqual(args.models.map(model => model.id), ['MiniMax-M3']);
  assert.deepEqual(args.models[0].cost, { input: 0.3, output: 1.2, cache_read: 0.06, cache_write: null });
});

for (const [api, url] of [
  ['anthropic-messages', 'https://api.minimax.io/anthropic'],
  ['openai-completions', 'https://api.minimax.io/v1'],
  ['anthropic-messages', 'https://api.minimaxi.com/anthropic'],
  ['openai-completions', 'https://api.minimaxi.com/v1'],
]) test(`serializes the selected endpoint ${url}`, async () => {
  const view = await render();
  const endpoint = view.root.findAllByType('select').find(node => node.props.value.includes('|'));
  await act(async () => endpoint.props.onChange({ target: { value: `${api}|${url}` } }));
  const args = await save(view);
  assert.equal(args.baseUrl, url);
  assert.equal(args.apiType, api);
  assert.equal(args.models[0].api, api);
  assert.equal(args.models[0].id, 'MiniMax-M3.1-Flash');
});

test('saved legacy and custom model selections remain explicit', async () => {
  const view = await render({ name: 'minimax', base_url: provider.default_base_url, models: [
    { id: 'MiniMax-M2.7', name: 'Saved legacy', api_type: 'anthropic-messages', context_window: 12345, max_tokens: 4321 },
    { id: 'my-custom-model', name: 'Custom', api_type: 'anthropic-messages', context_window: 54321, max_tokens: 1234 },
  ] });
  const args = await save(view);
  assert.deepEqual(args.models.map(m => m.id), ['MiniMax-M2.7', 'my-custom-model']);
  assert.equal(args.models[0].context_window, 12345);
  assert.equal(args.models[0].max_tokens, 4321);
});

test('custom gateway does not inherit direct MiniMax pricing or capabilities', async () => {
  const view = await render({ name: 'minimax-custom', base_url: 'https://gateway.example/v1', models: [
    { id: 'MiniMax-M3.1-Flash', name: 'Custom route', api_type: 'openai-completions' },
  ] });
  const args = await save(view);
  assert.equal(args.baseUrl, 'https://gateway.example/v1');
  assert.equal(args.models[0].cost, null);
  assert.equal(args.models[0].reasoning, false);
});
