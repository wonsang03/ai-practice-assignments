// HTML 파일 안의 <script id="..."> 블록을 꺼내 node에서 실행하고 내보낸 값을 돌려준다.
// index.html을 단일 파일로 유지하면서도 화면과 무관한 로직을 node --test로 검사하기 위한 도우미.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadInlineScript(htmlFile, scriptId) {
  const html = fs.readFileSync(path.join(__dirname, '..', htmlFile), 'utf8');
  const re = new RegExp('<script id="' + scriptId + '">([\\s\\S]*?)</script>');
  const m = html.match(re);
  if (!m) throw new Error(htmlFile + '에서 <script id="' + scriptId + '">를 찾지 못했습니다.');
  const sandbox = { module: { exports: {} }, console, Intl, URL, TextEncoder };
  vm.runInNewContext(m[1], sandbox, { filename: htmlFile + '#' + scriptId });
  return sandbox.module.exports;
}

module.exports = { loadInlineScript };
