import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isLocalResource, resolveResourcePath, resolveRootPath } from '../src/resourcePath.ts';

describe('resolveRootPath', () => {
  it('resolves a path relative to the workspace', () => {
    assert.equal(resolveRootPath('/f:/work', 'site/public'), '/f:/work/site/public');
  });
  it('accepts an absolute Windows path inside the workspace', () => {
    assert.equal(resolveRootPath('/f:/work', 'F:\\work\\site'), '/f:/work/site');
  });
  it('rejects a path outside the workspace', () => {
    assert.equal(resolveRootPath('/f:/work', '../other'), undefined);
  });
});

describe('isLocalResource', () => {
  it('treats relative and root-relative paths as local', () => {
    assert.equal(isLocalResource('img/a.png'), true);
    assert.equal(isLocalResource('/css/main.css'), true);
  });
  it('treats URLs of other origins and special schemes as remote', () => {
    assert.equal(isLocalResource('https://example.com/a.css'), false);
    assert.equal(isLocalResource('//cdn.example.com/a.js'), false);
    assert.equal(isLocalResource('data:image/png;base64,AAAA'), false);
  });
  it('does not treat a reference to the same document as a resource', () => {
    assert.equal(isLocalResource('#icon'), false);
    assert.equal(isLocalResource(' #icon'), false);
  });
});

describe('resolveResourcePath', () => {
  const curdir = '/f:/work/pages';
  const root = '/f:/work';
  it('resolves a relative path against the directory of the document', () => {
    assert.equal(resolveResourcePath('../img/a%20b.png?v=1', curdir, root), '/f:/work/img/a b.png');
  });
  it('resolves a root-relative path against the root', () => {
    assert.equal(resolveResourcePath('/css/main.css', curdir, root), '/f:/work/css/main.css');
  });
  it('treats backslashes as separators as browsers do', () => {
    assert.equal(resolveResourcePath('img\\sub\\a.png', curdir, root), '/f:/work/pages/img/sub/a.png');
  });
});
