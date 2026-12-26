/**
 * Низкоуровневый разбор/сериализация нашего md-диалекта: только СТРУКТУРА
 * (главы уровней 1–2, строка свойств, сырой текст). Доменная семантика
 * (номера разделов, адреса, роли, этапы, дуги, блоки версии) сюда не входит —
 * её строят слои `commonMd` / `fileChatMd` / `fileIssueAppMd` / `fileIssueDomMd` поверх.
 * Заголовки ниже L2 (`###` и глубже) — не главы: непрозрачный текст, хранится
 * verbatim в `text` родителя; не разбирается, не валидируется, не меняется.
 *
 * Round-trip НОРМАЛИЗОВАННЫЙ и ИДЕМПОТЕНТНЫЙ, но НЕ байт-в-байт: «грязный»
 * ввод пересохраняется в каноническом виде, а канонический вывод — неподвижная
 * точка (`serialize(parse(serialize(parse(t)))) === serialize(parse(t))`).
 * Нормализуется оформление: ведущие пробелы/таб перед текстом заголовка L1/L2,
 * пробелы по краям `val`, склейка нескольких свойств в одну строку, удаление
 * BOM, одна ведущая пустая строка перед первым заголовком. Содержимое тела
 * (`text`, включая краевые пустые строки и финальный перевод строки) и EOL
 * сохраняются (`\n` или `\r\n`; поле `eol` ставится только для `\r\n`);
 * смешанный EOL не поддерживается.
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
    /** Уровень заголовка: 1 или 2 (ниже L2 — текст, не глава). */
    level: 1 | 2;
    /** Текст заголовка без решёток, сырой строкой (напр. `"ISSUE 1"`). */
    title: string;
    /** Строка свойств сразу после заголовка (`[kind:: val]` подряд, без пустых строк). */
    propertyList: TCoreMdProperty[];
    /** Вложенные главы в порядке появления. */
    chapterList: TCoreMdChapter[];
    /**
     * Сырое тело раздела, байт-в-байт: включает краевые пустые строки и всё
     * содержимое ниже L2 (`###` и глубже) verbatim — оно не разбирается как главы.
     * `undefined` — строк тела нет вовсе; `""` — ровно одна пустая строка.
     */
    text?: string;
}

/** Распарсенный md-документ: преамбула + главы. */
export interface TCoreMd {
    /** Сырой текст до первого заголовка (байт-в-байт); `undefined` — преамбулы нет. */
    startText?: string;
    chapterList: TCoreMdChapter[];
    /** EOL исходного текста; ставится только когда он `\r\n` (иначе — `\n`). */
    eol?: "\n" | "\r\n";
}

export const coreMd = {
    parse: (text: string) => {return coreMdParse(text)},
    serialize: (coreMd: TCoreMd) => {return coreMdSerialize(coreMd)}
}

/** Строка-заголовок уровня 1..9 — общая для coreMd и доменных слоёв. */
export const HEADING_RE = /^[ \t]*(#{1,9})(?:[ \t]+(.*))?$/;
const OPEN_FENCE_RE = /^[ \t]*(?:[-*+] {1,4}|\d{1,9}[.)] {1,4})?(`{3,}|~{3,})/;

/**
 * Открывающий fence по CommonMark: info string backtick-fence не может
 * содержать обратных кавычек, иначе строка вида ` ```SELECT 1``` ` —
 * инлайн-код, а не открытие блока. У tilde-fence ограничения на info string нет.
 */
export function openFence(line: string): { char: string; len: number } | null {
    const m = OPEN_FENCE_RE.exec(line);
    if (!m) return null;
    const char = m[1][0];
    const rest = line.slice(m[0].length);
    if (char === "`" && rest.includes("`")) return null;
    return { char, len: m[1].length };
}

export function isClosingFence(line: string, char: string, len: number): boolean {
    const re = new RegExp(`^[ \t]*${char}{${len},}[ \t]*$`);
    return re.test(line);
}

/** Символы, недопустимые в `kind` свойства: разделитель `::`, скобки и переводы строк. */
const INVALID_KIND_CHARS = /[:\[\]\r\n\u2028\u2029]/;

/**
 * Разобрать строку в свойства `[kind:: val]`. Возвращает `null`, если строка
 * не состоит целиком из полей: пустая, обычный текст, `[[...]]`, либо `kind`
 * с `:`/скобками/переводом строки (такое поле — не свойство, а текст).
 * Несколько полей в одной строке допустимы.
 * Бросает в двух случаях — молча терять уже разобранные метаданные нельзя:
 *  1) строка начинается с `[`, внутри есть `::`, но скобка не закрыта —
 *     «незакрытая скобка в свойстве»;
 *  2) после валидного поля идёт не-свойство (лишний символ, `[[...]]` без
 *     `::`, битое поле) — «…после свойства», иначе вся строка молча ушла бы
 *     в текст.
 */
function parsePropertyLine(line: string): TCoreMdProperty[] | null {
    const props: TCoreMdProperty[] = [];
    let i = 0;
    const n = line.length;
    let sawField = false;
    // После первого валидного поля остальная строка обязана быть полями.
    const bail = (why: string): null => {
        if (sawField) throw new Error(`coreMd: ${why}: ${JSON.stringify(line)}`);
        return null;
    };
    while (i < n) {
        while (i < n && (line[i] === " " || line[i] === "\t")) i++;
        if (i >= n) break;
        if (line[i] !== "[") return bail("лишний символ после свойства");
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
        if (depth !== 0) {
            // `[` без закрывающей скобки. Если внутри есть `::` — это битая запись
            // свойства (напр. `[fd-reply:: [[#QUESTION 2.1]`): бросаем, а не молча
            // превращаем в текст. Без `::` — обычный текст, остаётся текстом.
            if (line.slice(i + 1, j).includes("::")) {
                throw new Error(`coreMd: незакрытая скобка в свойстве: ${JSON.stringify(line)}`);
            }
            return bail("не-свойство после свойства");
        }
        const inner = line.slice(i + 1, j - 1);
        const sep = inner.indexOf("::");
        if (sep < 0) return bail("не-свойство после свойства"); // `[[link]]` без `::` — не свойство
        const kindRaw = inner.slice(0, sep);
        const valRaw = inner.slice(sep + 2);
        // Симметрия с serialize: разделители строк/`:`/скобки в kind, разделители строк в val — не свойство, а текст.
        if (kindRaw.trim() === "" || INVALID_KIND_CHARS.test(kindRaw)) return bail("битое поле после свойства");
        if (/[\r\n\u2028\u2029]/.test(valRaw)) return bail("перевод строки в свойстве после свойства");
        props.push({ kind: kindRaw.trim(), val: valRaw.trim() });
        sawField = true;
        i = j;
    }
    return sawField ? props : null;
}

interface RawChapter {
    level: 1 | 2;
    title: string;
    propertyList: TCoreMdProperty[];
    chapterList: RawChapter[];
    textLines: string[];
}

function appendText(stack: RawChapter[], line: string): void {
    const top = stack[stack.length - 1];
    if (top) top.textLines.push(line);
}

function finalize(ch: RawChapter, eol: string): TCoreMdChapter {
    const out: TCoreMdChapter = {
        level: ch.level,
        title: ch.title,
        propertyList: ch.propertyList,
        chapterList: ch.chapterList.map((c) => finalize(c, eol)),
    };
    if (ch.textLines.length > 0) out.text = ch.textLines.join(eol);
    return out;
}

/** Определить EOL; смешанный (`\r\n` вместе с голым `\n`/`\r`) не поддерживается. */
function detectEol(text: string): "\n" | "\r\n" {
    const hasCRLF = text.includes("\r\n");
    const bareLF = text.replace(/\r\n/g, "").includes("\n");
    const bareCR = text.replace(/\r\n/g, "").includes("\r");
    if (hasCRLF && (bareLF || bareCR)) {
        throw new Error(`coreMd: смешанный EOL (\\r\\n и \\n/\\r) не поддерживается`);
    }
    if (!hasCRLF && bareCR) {
        throw new Error(`coreMd: EOL "\\r" (Mac Classic) не поддерживается`);
    }
    return hasCRLF ? "\r\n" : "\n";
}

function coreMdParse(text: string): TCoreMd {
    if (text.startsWith("\uFEFF")) text = text.slice(1); // UTF-8 BOM — не часть документа
    const eol = detectEol(text);
    const lines = text.split(eol);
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
        const pm = HEADING_RE.exec(line);
        if (pm && pm[1].length <= 2) break;
        preambleLines.push(line);
        i++;
    }

    const out: TCoreMd = { chapterList: [] };
    const startText = preambleLines.join(eol);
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
        if (m && m[1].length <= 2) {
            const level = m[1].length as 1 | 2;
            const title = m[2] ?? "";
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
            // Главы бывают только L1/L2 (ниже L2 — непрозрачный текст), поэтому
            // свойства разбираются всегда.
            i++;
            while (i < lines.length) {
                const props = parsePropertyLine(lines[i]);
                if (props === null) break;
                for (const p of props) chapter.propertyList.push(p);
                i++;
            }
            continue; // i стоит на первой не-свойственной строке (или за концом)
        }
        appendText(stack, line);
        i++;
    }

    if (inFence) throw new Error(`coreMd: незакрытый fence — документ не корректен`);

    out.chapterList = root.map((c) => finalize(c, eol));
    if (eol === "\r\n") out.eol = "\r\n";
    return out;
}

function hasBalancedBrackets(s: string): boolean {
    let depth = 0;
    for (const c of s) {
        if (c === "[") depth++;
        else if (c === "]") {
            depth--;
            if (depth < 0) return false;
        }
    }
    return depth === 0;
}

/**
 * Тело/преамбула не должны содержать битое свойство — строку, которую
 * parsePropertyLine отклонит броском (незакрытая скобка с `::` либо не-свойство
 * после валидного поля) в позиции свойств (сразу после заголовка L1/L2 вне
 * fence), иначе serialize выдаёт документ, который собственный parse не прочитает.
 * Проверяет ровно те строки, которые parse прочитает как свойства: подряд
 * идущие после заголовка L1/L2 вне fence, пока идут поля. `firstLineInProps`
 * задаёт, стоит ли первая строка текста в позиции свойств (для тела главы —
 * да, она сразу после заголовка главы; для преамбулы — нет, документ начинается).
 */
function assertNoBrokenProperty(text: string, eol: string, ctx: string, firstLineInProps: boolean): void {
    let fence: { char: string; len: number } | null = null;
    let inProps = firstLineInProps;
    for (const line of text.split(eol)) {
        if (fence) {
            if (isClosingFence(line, fence.char, fence.len)) fence = null;
            continue;
        }
        const opened = openFence(line);
        if (opened) { fence = opened; inProps = false; continue; }
        const m = HEADING_RE.exec(line);
        if (m && m[1].length <= 2) { inProps = true; continue; }
        if (inProps) {
            try {
                if (parsePropertyLine(line) === null) inProps = false;
            } catch (err) {
                const reason = err instanceof Error ? err.message.replace(/^coreMd: /, "") : "битое свойство";
                throw new Error(`coreMd: ${ctx} содержит битое свойство (${reason}) — документ не переживёт round-trip`);
            }
        }
    }
}

/** `serialize` валидирует структуру (уровни/свойства/заголовки) и EOL-совместимость
 * `text`/`startText`, чтобы не выдать документ, который `parse` прочитает иначе.
 * Содержимое тел (заголовки/fence внутри `text`) — зона доменных `validateText`:
 * «заголовок в теле» — доменное решение (напр. issue-dom держит `# RESULT` в тексте).
 * Проверки: заголовок без перевода строки, валидные kind/val, строгое нарастание
 * уровня (главы только L1/L2), непустой kind без `:`, первая строка текста
 * не должна быть строкой свойств, текст не должен содержать битое свойство. */
function validateSerializableChapter(ch: TCoreMdChapter, parentLevel: number, eol: string): void {
    if (!Number.isInteger(ch.level) || ch.level < 1 || ch.level > 2) {
        throw new Error(`coreMd: недопустимый уровень ${ch.level} (ожидался 1..2; ниже L2 — текст)`);
    }
    if (ch.level <= parentLevel) {
        throw new Error(`coreMd: глава уровня ${ch.level} не может быть вложена в главу уровня ${parentLevel}`);
    }
    if (ch.title.includes("\n") || ch.title.includes("\r") || ch.title.includes("\u2028") || ch.title.includes("\u2029")) {
        throw new Error(`coreMd: заголовок "${ch.title}" содержит перевод строки`);
    }
    for (const p of ch.propertyList) {
        if (p.kind.trim() === "" || INVALID_KIND_CHARS.test(p.kind)) {
            throw new Error(`coreMd: kind "${p.kind}" недопустим (содержит : / скобки / перевод строки / пуст)`);
        }
        if (p.val.includes("\n") || p.val.includes("\r") || p.val.includes("\u2028") || p.val.includes("\u2029")) {
            throw new Error(`coreMd: значение свойства "${p.kind}" содержит перевод строки`);
        }
        if (!hasBalancedBrackets(p.val)) {
            throw new Error(`coreMd: значение свойства "${p.kind}" — несбалансированные скобки`);
        }
    }
    if (ch.text !== undefined) assertEolCompatible(ch.text, eol, `текст главы "${ch.title}"`);
    if (ch.level <= 2 && ch.text !== undefined) {
        assertNoBrokenProperty(ch.text, eol, `текст главы "${ch.title}"`, true);
        const firstLine = ch.text.split(/\r\n|\n|\r/)[0];
        if (parsePropertyLine(firstLine) !== null) {
            throw new Error(`coreMd: текст главы "${ch.title}" начинается со строки свойств — документ не переживёт round-trip`);
        }
    }
    validateChapterList(ch.chapterList, ch.level, eol);
}

/** Соседние главы: уровень не должен расти, иначе при чтении одна станет вложенной в другую. */
function validateChapterList(chapters: TCoreMdChapter[], parentLevel: number, eol: string): void {
    let prevLevel = 0;
    for (const ch of chapters) {
        if (prevLevel !== 0 && ch.level > prevLevel) {
            throw new Error(`coreMd: глава уровня ${ch.level} следует за главой уровня ${prevLevel} — при чтении станет вложенной`);
        }
        validateSerializableChapter(ch, parentLevel, eol);
        prevLevel = ch.level;
    }
}

function serializeChapter(ch: TCoreMdChapter, parts: string[]): void {
    parts.push("#".repeat(ch.level) + (ch.title !== "" ? " " + ch.title : ""));
    if (ch.propertyList.length > 0)
        parts.push(ch.propertyList.map((p) => `[${p.kind}:: ${p.val}]`).join(""));
    if (ch.text !== undefined) parts.push(ch.text);
    for (const sub of ch.chapterList) serializeChapter(sub, parts);
}

function coreMdSerialize(coreMd: TCoreMd): string {
    const eol = coreMd.eol ?? "\n";
    validateChapterList(coreMd.chapterList, 0, eol);
    if (coreMd.startText !== undefined) {
        assertEolCompatible(coreMd.startText, eol, "преамбула");
        // BOM в начале преамбулы при чтении отбрасывается как подпись — документ не переживёт round-trip.
        if (coreMd.startText.startsWith("\uFEFF")) {
            throw new Error(`coreMd: преамбула начинается с BOM (U+FEFF) — документ не переживёт round-trip`);
        }
        // Битое свойство после заголовка L1/L2 в преамбуле станет главой и уронит чтение.
        assertNoBrokenProperty(coreMd.startText, eol, "преамбула", false);
    }
    const parts: string[] = [];
    if (coreMd.startText !== undefined) parts.push(coreMd.startText);
    for (const ch of coreMd.chapterList) serializeChapter(ch, parts);
    return parts.join(eol);
}

/**
 * Ниже — общие текстовые примитивы (синтаксис, без доменной семантики), которые
 * переиспользуют доменные слои (`fileChatMd`, `fileIssueAppMd`, `fileIssueDomMd`).
 */

/** Убрать краевые пустые строки тела (структурные разделители — не содержимое). */
export function trimBody(text: string, eol: string): string {
    const lines = text.split(eol);
    let s = 0;
    let e = lines.length;
    while (s < e && lines[s].trim() === "") s++;
    while (e > s && lines[e - 1].trim() === "") e--;
    return lines.slice(s, e).join(eol);
}

/** Каноничный текст главы (с поддеревом): заголовок + свойства одной строкой + тело + вложенные главы. Доменные слои используют её для склейки подглавы в текст; оформление нормализуется, тело сохраняется как есть. */
export function renderChapterAsText(ch: TCoreMdChapter, eol: string): string {
    const parts: string[] = [];
    serializeChapter(ch, parts);
    return parts.join(eol);
}

/** Текст не должен содержать чужой EOL (иначе round-trip сменит EOL документа). */
export function assertEolCompatible(text: string, eol: string, ctx: string): void {
    if (text === "") return;
    if (eol === "\n") {
        if (text.includes("\r")) throw new Error(`coreMd: ${ctx} содержит \\r — EOL документа \\n`);
    } else if (eol === "\r\n") {
        const rest = text.replace(/\r\n/g, "");
        if (rest.includes("\n") || rest.includes("\r")) {
            throw new Error(`coreMd: ${ctx} содержит смешанный EOL (\\r\\n и \\n/\\r) не поддерживается`);
        }
    }
}

/**
 * Тело не должно содержать строки, которые при чтении трактуются структурно:
 * незакрытый fence или заголовок уровнем меньше `minLevel` (закрыл бы родителя).
 * Иначе `serialize` выдаёт документ, который собственный `parse` не прочитает.
 * (Незакрытое свойство под L1/L2 — третий такой hazard — ловит отдельно
 * `assertNoBrokenProperty` на записи, в `validateSerializableChapter`/`coreMdSerialize`.)
 */
export function validateText(text: string, eol: string, minLevel: TCoreMdLevel, ctx: string): void {
    assertEolCompatible(text, eol, ctx);
    let fence: { char: string; len: number } | null = null;
    for (const line of text.split(eol)) {
        if (fence) {
            if (isClosingFence(line, fence.char, fence.len)) fence = null;
            continue;
        }
        const opened = openFence(line);
        if (opened) { fence = opened; continue; }
        const h = HEADING_RE.exec(line);
        if (h) {
            const level = h[1].length as TCoreMdLevel;
            if (level < minLevel) {
                throw new Error(`coreMd: ${ctx} содержит заголовок уровня ${level} — документ не переживёт round-trip`);
            }
        }
    }
    if (fence) {
        throw new Error(`coreMd: ${ctx} содержит незакрытый fence — документ не переживёт round-trip`);
    }
}

/** Номера разделов должны быть целыми и >= 1; возвращает тот же массив. */
export function assertPositiveIndex(nums: number[], what: string): number[] {
    for (const n of nums) {
        if (!Number.isSafeInteger(n) || n < 1) {
            throw new Error(`coreMd: ${what} должен быть целым (в безопасном диапазоне) и >= 1, получено ${n}`);
        }
    }
    return nums;
}
