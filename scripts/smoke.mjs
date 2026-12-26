// Смоук-тест собранного пакета: проверяет, что dist импортируется и работает
// как у потребителя (ESM-импорт из dist/index.js).
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { coreMd, fileChatMd, fileIssueAppMd, fileIssueDomMd, DirFd, ECommonPropertyKind } from '../dist/index.js';

// coreMd: разбор заголовка + byte-exact round-trip
const md = '# ISSUE 1\n[fd-from:: AI.WRITER]\n\nтело\n';
const core = coreMd.parse(md);
assert.strictEqual(core.chapterList[0].title, 'ISSUE 1');
assert.strictEqual(coreMd.serialize(core), md);

// fileChatMd: семантика поверх coreMd
const chat = fileChatMd.parse(
  coreMd.parse(
    '# MESSAGE 1\n[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: AI.HOST]\n\nТут ТЗ',
  ),
);
assert.strictEqual(chat.messageList[0].title, 'MESSAGE');
assert.strictEqual(chat.messageList[0].text, 'Тут ТЗ');
assert.strictEqual(chat.messageList[0].propList[1].kind, ECommonPropertyKind.fdFrom);

// issue-app / issue-dom: нотация ТЗ
const app = fileIssueAppMd.parse(
  coreMd.parse(
    '# ISSUE 1\n[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]\n\n## OBJECT 1\n[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]\n\n### Назначение\nотчет\n',
  ),
);
assert.strictEqual(app.issueList[0].objectList[0].propList[1].objKind, 'view');
const dom = fileIssueDomMd.parse(
  coreMd.parse(
    '# ISSUE 1\n[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]\n\nОстатки по складам\n',
  ),
);
assert.strictEqual(dom.issueList[0].text, 'Остатки по складам');

// DirFd: list / read / write
const root = await mkdtemp(path.join(tmpdir(), 'flowdini-smoke-'));
try {
  await writeFile(path.join(root, 'a.md'), '# chapter 1');
  await mkdir(path.join(root, 'sub'));
  await writeFile(path.join(root, 'sub', 'b.md'), '# chapter 2');

  const tf = new DirFd(root);
  assert.deepStrictEqual(await tf.list(), ['a.md', 'sub/b.md']);
  assert.strictEqual(await tf.read('sub/b.md'), '# chapter 2');

  await tf.write('sub/c.md', '# chapter 3');
  assert.strictEqual(await tf.read('sub/c.md'), '# chapter 3');
} finally {
  await rm(root, { recursive: true, force: true });
}

console.log('smoke OK');
