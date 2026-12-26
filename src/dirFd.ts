import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import * as path from 'node:path';

/**
 * Сырой доступ к `.md`-файлам каталога задачи: список / чтение / запись.
 *
 * Угрозы и допущения: проверки `realpath`/`lstat` защищают от НЕ конкурентного
 * выхода за границы каталога через `..`, абсолютные пути и симлинки (адрес
 * `[[file#X.Y]]` из fd-документа — недоверенный ввод). Гонка TOCTOU (проверка
 * и чтение/запись — разные вызовы, между ними путь можно подменить) намеренно
 * НЕ закрыта: это однопользовательский локальный CLI без конкурентного
 * злоумышленника, пишущий только в свой каталог задачи. Жёсткая ссылка
 * (hardlink из файла каталога на файл вне каталога) тоже не отслеживается:
 * `realpath` не различает её, а `lstat` видит обычный файл — тот же класс
 * угрозы, что и TOCTOU, и по той же причине не закрывается. Симлинк с
 * не-скрытым именем, указывающий на скрытый каталог ВНУТРИ задачи, обходит
 * лексическую проверку скрытых компонентов (`resolve`): чтение/запись достают
 * скрытые каталоги, хотя файл остаётся внутри задачи. Тот же класс угрозы
 * (симлинк создаёт только доверенный владелец каталога, `write` симлинки не
 * создаёт) — не закрывается, принятое допущение.
 */
export class DirFd {
  private readonly dir: string;

  constructor(taskDir: string) {
    this.dir = path.resolve(taskDir);
  }

  /** Рекурсивный обход `.md`-файлов (скрытые папки/файлы пропускаются), пути относительно `dir`. */
  async list(): Promise<string[]> {
    const abs = await this.walk(this.dir);
    return abs
      .map((f) => path.relative(this.dir, f).split(path.sep).join('/'))
      .sort();
  }

  async read(relativeFileName: string): Promise<string> {
    const fullPath = this.resolve(relativeFileName);
    await this.assertWithinRealDir(fullPath, relativeFileName);
    const st = await fs.lstat(fullPath);
    if (!st.isFile()) {
      throw new Error(`Не обычный файл (симлинк/каталог/спецфайл): ${relativeFileName}`);
    }
    const buf = await fs.readFile(fullPath);
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
    } catch {
      throw new Error(`Файл не в кодировке UTF-8: ${relativeFileName}`);
    }
  }

  /** Создаёт родительские каталоги при необходимости. */
  async write(relativeFileName: string, text: string): Promise<void> {
    const fullPath = this.resolve(relativeFileName);
    // Каталог задачи создаётся при необходимости: иначе `realpath(this.dir)`
    // в проверке ниже упадёт с сырым ENOENT при несуществующем каталоге.
    await fs.mkdir(this.dir, { recursive: true });
    // Проверка ДО mkdir: ближайший существующий предок обязан лежать внутри
    // задачи, иначе mkdir пройдёт через симлинк наружу и создаст каталоги
    // за пределами задачи раньше, чем сработает проверка ниже.
    await this.assertExistingAncestorWithinRealDir(fullPath, relativeFileName);
    await fs.mkdir(path.dirname(fullPath), { recursive: true });
    await this.assertParentWithinRealDir(fullPath, relativeFileName);
    // Отказ, если конечный компонент — симлинк: запись через ссылку наружу
    // обходит containment (lstat не раскрывает ссылку).
    try {
      const st = await fs.lstat(fullPath);
      if (st.isSymbolicLink()) {
        throw new Error(`Симлинк в пути записи: ${relativeFileName}`);
      }
      if (!st.isFile()) {
        throw new Error(`Не обычный файл (каталог/спецфайл) в пути записи: ${relativeFileName}`);
      }
    } catch (e) {
      if ((e as { code?: string }).code !== 'ENOENT') throw e;
    }
    const dir = path.dirname(fullPath);
    // Уникальное короткое имя вместо basename+pid+timestamp: параллельные записи одного
    // файла не должны делить temp, а длинное имя цели — ронять запись по ENAMETOOLONG.
    const tmp = path.join(dir, `.${randomUUID()}.tmp`);
    try {
      await fs.writeFile(tmp, text, 'utf8');
      // rename подставляет режим temp-файла (0666 & ~umask), расширяя, например,
      // 0600 до 0644 — переносим права существующего файла.
      try {
        const orig = await fs.stat(fullPath);
        await fs.chmod(tmp, orig.mode & 0o777);
      } catch (e) {
        if ((e as { code?: string }).code !== 'ENOENT') throw e;
      }
      await fs.rename(tmp, fullPath);
    } catch (e) {
      await fs.rm(tmp, { force: true }).catch(() => undefined);
      throw e;
    }
  }

  /**
   * Лексический `resolve` не ловит симлинки: realpath целевого файла обязан
   * лежать внутри realpath каталога — иначе `../`-через-ссылку выводит наружу.
   */
  private async assertWithinRealDir(fullPath: string, relativeFileName: string): Promise<void> {
    const dirReal = await fs.realpath(this.dir);
    const fileReal = await fs.realpath(fullPath);
    if (!this.isInside(fileReal, dirReal)) {
      throw new Error(`Файл вне каталога задачи (симлинк): ${relativeFileName}`);
    }
  }

  private async assertParentWithinRealDir(
    fullPath: string,
    relativeFileName: string,
  ): Promise<void> {
    const dirReal = await fs.realpath(this.dir);
    const parentReal = await fs.realpath(path.dirname(fullPath));
    if (parentReal !== dirReal && !this.isInside(parentReal, dirReal)) {
      throw new Error(`Каталог вне задачи (симлинк): ${relativeFileName}`);
    }
  }

  /**
   * Ближайший существующий предок целевого файла обязан лежать внутри задачи.
   * Нужен до `mkdir`, чтобы `recursive` не создавал каталоги за пределами
   * задачи через симлинк в ещё не существующем пути.
   */
  private async assertExistingAncestorWithinRealDir(
    fullPath: string,
    relativeFileName: string,
  ): Promise<void> {
    const dirReal = await fs.realpath(this.dir);
    let p = path.dirname(fullPath);
    for (;;) {
      try {
        const ancestorReal = await fs.realpath(p);
        if (ancestorReal !== dirReal && !this.isInside(ancestorReal, dirReal)) {
          throw new Error(`Каталог вне задачи (симлинк): ${relativeFileName}`);
        }
        return;
      } catch (e) {
        if ((e as { code?: string }).code !== 'ENOENT') throw e;
        const parent = path.dirname(p);
        if (parent === p) return; // дошли до корня — не должно случаться, т.к. dir существует
        p = parent;
      }
    }
  }

  private isInside(p: string, dir: string): boolean {
    const prefix = dir.endsWith(path.sep) ? dir : dir + path.sep;
    return p.startsWith(prefix);
  }

  /**
   * Абсолютный путь строго внутри каталога задачи. Путь с `..` или абсолютный,
   * выходящий за `dir`, отклоняется — защита от выхода за границы каталога.
   */
  private resolve(relativeFileName: string): string {
    const full = path.resolve(this.dir, relativeFileName);
    const rel = path.relative(this.dir, full);
    if (rel === '' || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) {
      throw new Error(`Путь вне каталога задачи: ${relativeFileName}`);
    }
    // Доступ только к `.md` без скрытых компонентов (лексически) — симметрия
    // с list(); симлинк на скрытый каталог обходит эту проверку (см. класс-док).
    for (const comp of rel.split(path.sep)) {
      if (comp.startsWith('.')) throw new Error(`Скрытый путь недопустим: ${relativeFileName}`);
    }
    if (!rel.endsWith('.md')) throw new Error(`Доступ только к .md-файлам: ${relativeFileName}`);
    return full;
  }

  private async walk(dir: string): Promise<string[]> {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    const out: string[] = [];
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        for (const f of await this.walk(full)) out.push(f);
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        out.push(full);
      }
    }
    return out;
  }
}
