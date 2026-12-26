import { chmod, mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DirFd } from '../src/dirFd.js';

let root: string;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'fdmd-'));
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('DirFd', () => {
  it('list собирает .md рекурсивно, отдаёт отсортированные относительные пути', async () => {
    await writeFile(path.join(root, 'a.md'), '# a');
    await mkdir(path.join(root, 'sub'));
    await writeFile(path.join(root, 'sub', 'b.md'), '# b');
    await writeFile(path.join(root, 'sub', 'not.txt'), 'x');
    await writeFile(path.join(root, '.hidden.md'), '# h');

    const tf = new DirFd(root);
    expect(await tf.list()).toEqual(['a.md', 'sub/b.md']);
  });

  it('read возвращает содержимое файла', async () => {
    await writeFile(path.join(root, 'a.md'), '# chapter 1');
    const tf = new DirFd(root);
    expect(await tf.read('a.md')).toBe('# chapter 1');
  });

  it('write создаёт файл и родительские каталоги', async () => {
    const tf = new DirFd(root);
    await tf.write('sub/deep/b.md', '# b');
    expect(await readFile(path.join(root, 'sub', 'deep', 'b.md'), 'utf8')).toBe('# b');
  });

  it('read вне каталога → ошибка', async () => {
    const tf = new DirFd(root);
    await expect(tf.read('../outside.md')).rejects.toThrow('вне каталога');
  });

  it('write вне каталога → ошибка', async () => {
    const tf = new DirFd(root);
    await expect(tf.write('../outside.md', 'x')).rejects.toThrow('вне каталога');
  });

  it('list несуществующего каталога — отклоняется', async () => {
    const tf = new DirFd(path.join(root, 'nope'));
    await expect(tf.list()).rejects.toThrow();
  });

  it('абсолютный путь вне каталога → ошибка', async () => {
    const tf = new DirFd(root);
    await expect(tf.read('/etc/passwd')).rejects.toThrow('вне каталога');
  });

  it('read через симлинк наружу → ошибка (realpath containment)', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'fdmd-out-'));
    try {
      await writeFile(path.join(outside, 'secret.md'), '# secret');
      await symlink(path.join(outside, 'secret.md'), path.join(root, 'link.md'));
      const tf = new DirFd(root);
      await expect(tf.read('link.md')).rejects.toThrow('симлинк');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('write через симлинк (конечный компонент) → ошибка', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'fdmd-out-'));
    try {
      await writeFile(path.join(outside, 'target.md'), 'x');
      await symlink(path.join(outside, 'target.md'), path.join(root, 'link.md'));
      const tf = new DirFd(root);
      await expect(tf.write('link.md', '# pwned')).rejects.toThrow('Симлинк');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('write в подкаталог-симлинк наружу → ошибка (realpath родителя)', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'fdmd-out-'));
    try {
      await symlink(outside, path.join(root, 'sub'));
      const tf = new DirFd(root);
      await expect(tf.write('sub/deep.md', '# x')).rejects.toThrow('симлинк');
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('write через симлинк-предок не создаёт каталоги наружу (проверка до mkdir)', async () => {
    const outside = await mkdtemp(path.join(tmpdir(), 'fdmd-out-'));
    try {
      await symlink(outside, path.join(root, 'link'));
      const tf = new DirFd(root);
      await expect(tf.write('link/new/deep.md', '# x')).rejects.toThrow('симлинк');
      // Ключевое: mkdir не должен был создать `new` за пределами задачи.
      expect(await readdir(outside)).toEqual([]);
    } finally {
      await rm(outside, { recursive: true, force: true });
    }
  });

  it('read/write отклоняют не-.md', async () => {
    const tf = new DirFd(root);
    await expect(tf.read('a.txt')).rejects.toThrow('.md');
    await expect(tf.write('a.txt', 'x')).rejects.toThrow('.md');
  });

  it('read/write отклоняют скрытые компоненты пути', async () => {
    const tf = new DirFd(root);
    await expect(tf.read('.git/config.md')).rejects.toThrow('Скрытый');
    await expect(tf.write('sub/.hidden.md', 'x')).rejects.toThrow('Скрытый');
  });

  it('read не-UTF-8 → ошибка с контекстом', async () => {
    await writeFile(path.join(root, 'bin.md'), Buffer.from([0x23, 0x20, 0xff, 0xfe, 0xfd]));
    const tf = new DirFd(root);
    await expect(tf.read('bin.md')).rejects.toThrow('UTF-8');
  });

  it('write в несуществующий каталог задачи создаёт его', async () => {
    const fresh = path.join(root, 'fresh');
    const tf = new DirFd(fresh);
    await tf.write('a.md', '# a');
    expect(await readFile(path.join(fresh, 'a.md'), 'utf8')).toBe('# a');
  });

  it('taskDir с хвостовым сепаратором работает', async () => {
    const tf = new DirFd(root + path.sep);
    await tf.write('a.md', '# a');
    expect(await tf.read('a.md')).toBe('# a');
    expect(await tf.list()).toEqual(['a.md']);
  });

  it('write не оставляет временных файлов', async () => {
    const tf = new DirFd(root);
    await tf.write('a.md', '# a');
    await tf.write('sub/b.md', '# b');
    expect(await tf.list()).toEqual(['a.md', 'sub/b.md']);
  });

  it('read через внутренний симлинк (не обычный файл) → ошибка', async () => {
    await writeFile(path.join(root, 'real.md'), '# real');
    await symlink(path.join(root, 'real.md'), path.join(root, 'link.md'));
    const tf = new DirFd(root);
    await expect(tf.read('link.md')).rejects.toThrow('обычный файл');
  });
});


describe('DirFd.write: сохранение прав', () => {
  it('перезапись не расширяет права (0600 остаётся 0600)', async () => {
    const tf = new DirFd(root);
    await tf.write('a.md', '# a');
    await chmod(path.join(root, 'a.md'), 0o600);
    await tf.write('a.md', '# a2');
    const st = await stat(path.join(root, 'a.md'));
    expect(st.mode & 0o777).toBe(0o600);
  });
});


describe('DirFd.write: спецфайл/каталог', () => {
  it('запись в существующий каталог (не обычный файл) отклоняется', async () => {
    const tf = new DirFd(root);
    await mkdir(path.join(root, 'a.md'));
    await expect(tf.write('a.md', '# x')).rejects.toThrow('Не обычный файл');
  });
});


describe('DirFd.write: параллельная запись', () => {
  it('две параллельные записи в один файл не смешивают содержимое', async () => {
    const tf = new DirFd(root);
    const a = 'A'.repeat(1000);
    const b = 'B'.repeat(3);
    await Promise.all([tf.write('a.md', a), tf.write('a.md', b)]);
    const result = await readFile(path.join(root, 'a.md'), 'utf8');
    expect(result === a || result === b).toBe(true);
  });
});
