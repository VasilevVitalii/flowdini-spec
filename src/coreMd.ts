/**
 * Низкоуровневый разбор/сериализация нашего md-диалекта: только СТРУКТУРА
 * (главы, уровни заголовков, строка свойств, сырой текст). Семантика fd
 * (номера разделов, адреса, роли, этапы, дуги) сюда не входит — её строит
 * слой `fdMd` поверх. Содержимое (`text`/`startText`/`val`) не разбирается и
 * печатается как есть — поэтому round-trip не теряет информацию.
 */

/** Уровень заголовка (`#`…`#########`) — синтаксис, НЕ номер раздела. */
export type TCoreMdLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

/** Свойство `[kind:: val]`. Только синтаксис; имена и значения не трактуются. */
export interface TCoreMdProperty {
    kind: string;
    val: string;
}

/** Глава: заголовок + строка свойств + вложенные главы + сырое тело. */
export interface TCoreMdChapter {
    /** Уровень заголовка. */
    level: TCoreMdLevel;
    /** Текст заголовка без решёток, сырой строкой (напр. `"ISSUE 1"`). */
    title: string;
    /** Строка свойств сразу после заголовка (`[kind:: val]` подряд, без пустых строк). */
    propertyList: TCoreMdProperty[];
    /** Вложенные главы в порядке появления. */
    chapterList: TCoreMdChapter[];
    /** Сырое тело раздела; `undefined` — тела нет. */
    text?: string;
}

/** Распарсенный md-документ: преамбула + главы. */
export interface TCoreMd {
    /** Сырой текст до первого заголовка; `undefined` — преамбулы нет. */
    startText?: string;
    chapterList: TCoreMdChapter[];
}

export const coreMd = {
    parse: (text: string) => {return coreMdParse(text)},
    serialize: (coreMd: TCoreMd) => {return coreMdSerialize(coreMd)}
}

const HEADING_RE = /^ {0,3}(#{1,9})(?:[ \t]+(.*))?$/;
const OPEN_FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

/** Закрывающая последовательность `#` (после пробела) — синтаксис ATX, не текст. */
function stripClosingHashes(text: string): string {
    const m = /^(.*?)[ \t]+#+[ \t]*$/.exec(text);
    return m ? m[1] : text;
}

function openFence(line: string): { char: string; len: number } | null {
    const m = OPEN_FENCE_RE.exec(line);
    if (!m) return null;
    return { char: m[1][0], len: m[1].length };
}

function isClosingFence(line: string, char: string, len: number): boolean {
    const re = new RegExp(`^ {0,3}${char}{${len},}\\s*$`);
    return re.test(line);
}

/**
 * Разобрать строку в свойства `[kind:: val]`. Возвращает `null`, если строка
 * не состоит целиком из полей (пустая, обычный текст или `[[...]]` без `::`).
 * Несколько полей в одной строке допустимы.
 */
function parsePropertyLine(line: string): TCoreMdProperty[] | null {
    const props: TCoreMdProperty[] = [];
    let i = 0;
    const n = line.length;
    let sawField = false;
    while (i < n) {
        while (i < n && (line[i] === " " || line[i] === "\t")) i++;
        if (i >= n) break;
        if (line[i] !== "[") return null;
        // Поле `[kind:: val]` с балансом скобок: `[[...]]` в значении не обрывают поле.
        let depth = 0;
        let j = i;
        for (; j < n; j++) {
            const c = line[j];
            if (c === "[") depth++;
            else if (c === "]") {
                depth--;
                if (depth === 0) {
                    j++;
                    break;
                }
            }
        }
        if (depth !== 0) return null;
        const inner = line.slice(i + 1, j - 1);
        const sep = inner.indexOf("::");
        if (sep < 0) return null; // `[[link]]` без `::` — не свойство
        const kind = inner.slice(0, sep).trim();
        if (kind === "") return null;
        props.push({ kind, val: inner.slice(sep + 2).trim() });
        sawField = true;
        i = j;
    }
    return sawField ? props : null;
}

/** Убрать пустые строки по краям. */
function trimBlank(lines: string[]): string[] {
    let s = 0;
    let e = lines.length;
    while (s < e && lines[s].trim() === "") s++;
    while (e > s && lines[e - 1].trim() === "") e--;
    return lines.slice(s, e);
}

interface RawChapter {
    level: TCoreMdLevel;
    title: string;
    propertyList: TCoreMdProperty[];
    chapterList: RawChapter[];
    textLines: string[];
}

function appendText(stack: RawChapter[], line: string): void {
    const top = stack[stack.length - 1];
    if (top) top.textLines.push(line);
}

function finalize(ch: RawChapter): TCoreMdChapter {
    const text = trimBlank(ch.textLines).join("\n");
    const out: TCoreMdChapter = {
        level: ch.level,
        title: ch.title,
        propertyList: ch.propertyList,
        chapterList: ch.chapterList.map(finalize),
    };
    if (text !== "") out.text = text;
    return out;
}

function coreMdParse(text: string): TCoreMd {
    const lines = text.split(/\r?\n/);
    const root: RawChapter[] = [];
    const stack: RawChapter[] = [];
    let inFence: { char: string; len: number } | null = null;

    // Преамбула: всё до первого заголовка (вне fence).
    const preambleLines: string[] = [];
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (inFence) {
            preambleLines.push(line);
            if (isClosingFence(line, inFence.char, inFence.len)) inFence = null;
            i++;
            continue;
        }
        const opened = openFence(line);
        if (opened) {
            inFence = opened;
            preambleLines.push(line);
            i++;
            continue;
        }
        if (HEADING_RE.test(line)) break;
        preambleLines.push(line);
        i++;
    }

    const startText = trimBlank(preambleLines).join("\n");
    const out: TCoreMd = { chapterList: [] };
    if (startText !== "") out.startText = startText;

    // Главы.
    while (i < lines.length) {
        const line = lines[i];
        if (inFence) {
            appendText(stack, line);
            if (isClosingFence(line, inFence.char, inFence.len)) inFence = null;
            i++;
            continue;
        }
        const opened = openFence(line);
        if (opened) {
            inFence = opened;
            appendText(stack, line);
            i++;
            continue;
        }
        const m = HEADING_RE.exec(line);
        if (m) {
            const level = m[1].length as TCoreMdLevel;
            const title = stripClosingHashes(m[2] ?? "");
            const chapter: RawChapter = {
                level,
                title,
                propertyList: [],
                chapterList: [],
                textLines: [],
            };
            // Вложенность: закрыть главы с уровнем >= текущего; родитель — ближайшая с меньшим.
            while (stack.length > 0 && stack[stack.length - 1].level >= level)
                stack.pop();
            if (stack.length === 0) root.push(chapter);
            else stack[stack.length - 1].chapterList.push(chapter);
            stack.push(chapter);
            // Строка свойств: подряд идущие строки, целиком состоящие из полей.
            i++;
            while (i < lines.length) {
                const props = parsePropertyLine(lines[i]);
                if (props === null) break;
                chapter.propertyList.push(...props);
                i++;
            }
            continue; // i стоит на первой не-свойственной строке (или за концом)
        }
        appendText(stack, line);
        i++;
    }

    out.chapterList = root.map(finalize);
    return out;
}

function serializeChapter(ch: TCoreMdChapter, parts: string[]): void {
    if (parts.length > 0) parts.push("");
    parts.push("#".repeat(ch.level) + " " + ch.title);
    for (const p of ch.propertyList) parts.push(`[${p.kind}:: ${p.val}]`);
    if (ch.text !== undefined) parts.push("", ch.text);
    for (const sub of ch.chapterList) serializeChapter(sub, parts);
}

function coreMdSerialize(coreMd: TCoreMd): string {
    const parts: string[] = [];
    if (coreMd.startText !== undefined) parts.push(coreMd.startText);
    for (const ch of coreMd.chapterList) serializeChapter(ch, parts);
    return parts.join("\n");
}
