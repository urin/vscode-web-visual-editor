import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { mock, textDocument } from './mocks/vscode.mjs';

// Bundle visualEditor.ts with the mock of `vscode`, leaving the packages external
const outfile = fileURLToPath(new URL('../out/test/visualEditor.mjs', import.meta.url));
await build({
  entryPoints: [fileURLToPath(new URL('../src/visualEditor.ts', import.meta.url))],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  packages: 'external',
  // NOTE Keep the mock external so that the tests share its instance with the bundle
  plugins: [{
    name: 'mock-vscode',
    setup: build => build.onResolve({ filter: /^vscode$/ }, () => ({
      path: '../../test/mocks/vscode.mjs', external: true
    }))
  }],
  logLevel: 'error'
});
const { VisualEditorProvider } = await import(pathToFileURL(outfile).href);

// Open `html` in a preview and return a function to send messages from its WebView
async function open(html) {
  const provider = new VisualEditorProvider({ extensionUri: { path: '/extension' } });
  const updated = [];
  provider.updateWebview = webview => updated.push(webview);
  const code = textDocument(html);
  let receive, dispose;
  const panel = {
    onDidChangeViewState: () => { },
    onDidDispose: callback => { dispose = callback; },
    webview: { onDidReceiveMessage: callback => { receive = callback; }, postMessage: () => { } }
  };
  await provider.resolveCustomTextEditor(code, panel, undefined);
  updated.length = 0;
  // Let asynchronous handling of the message finish
  const send = async (message, { closing = false } = {}) => {
    receive(message);
    if (closing) { dispose(); }
    await new Promise(resolve => setTimeout(resolve));
  };
  return { send, updated, panel };
}

const html = '<!DOCTYPE html><html><body><div style="color: #dfd; left: 1px">x</div></body></html>';
const div = { start: html.indexOf('<div'), end: html.indexOf('</body>') };
const move = codeRange => ({
  type: 'edit', data: [{ codeRange, operations: [{ type: 'move', properties: { left: '2px' } }] }]
});

describe('edits in the WebView', () => {
  beforeEach(() => mock.reset());
  it('rewrite the style attribute in the source', async () => {
    const { send, updated } = await open(html);
    await send(move(div));
    assert.deepEqual(
      mock.appliedEdits.flatMap(edit => edit.operations.map(operation => operation.text)),
      ['style="color: #dfd; left: 2px"']
    );
    assert.equal(updated.length, 0);
  });
  it('refresh the WebView when the element is not found in the source', async () => {
    const { send, updated, panel } = await open(html);
    await send(move({ start: div.start, end: div.end + 1 }));
    assert.deepEqual(updated, [panel.webview]);
    assert.equal(mock.warnings.length, 1);
  });
  it('refresh the WebView when the source cannot be edited', async () => {
    const { send, updated, panel } = await open(html);
    mock.applyEditResult = false;
    await send(move(div));
    assert.deepEqual(updated, [panel.webview]);
    assert.equal(mock.warnings.length, 1);
  });
  it('do not refresh the WebView closed while editing the source', async () => {
    const { send, updated } = await open(html);
    mock.applyEditResult = false;
    await send(move(div), { closing: true });
    assert.deepEqual(updated, []);
  });
});
