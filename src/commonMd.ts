import type { TCoreMdChapter, TCoreMdProperty } from "./coreMd.js";
import { assertPositiveIndex, HEADING_RE, isClosingFence, openFence } from "./coreMd.js";

/**
 * Общая доменная нотация для всех ТЗ-файлов flowdini: метаданные
 * `fd-createdAt` / `fd-from` / `fd-to` и блок версии `# ISSUE N` (общий для
 * `fileIssueAppMd` и `fileIssueDomMd`). Специфику каждого файла строят `fileChatMd` /
 * `fileIssueAppMd` / `fileIssueDomMd` поверх. `coreMd` остаётся синтаксисом без домена.
 */

/** Общие свойства (метаданные): `fd-createdAt`, `fd-from`, `fd-to`. */
export enum ECommonPropertyKind {
    fdCreatedAt = 'fd-createdAt',
    fdFrom = 'fd-from',
    fdTo = 'fd-to',
}

export type TCommonPropertyCreatedAt = { kind: ECommonPropertyKind.fdCreatedAt; ts: Date };
export type TCommonPropertyFrom = { kind: ECommonPropertyKind.fdFrom; role: string };
export type TCommonPropertyTo = { kind: ECommonPropertyKind.fdTo; role: string };

export type TCommonProperty = TCommonPropertyCreatedAt | TCommonPropertyFrom | TCommonPropertyTo;

/** Канонический формат даты: секунды UTC + `Z`; `.000` — наследие старого сериализатора. */
const CREATED_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.000)?Z$/;

export function parseCreatedAt(val: string): Date {
    if (!CREATED_AT_RE.test(val)) {
        throw new Error(`commonMd: дата "${val}" не в каноническом формате YYYY-MM-DDTHH:MM:SSZ`);
    }
    const ts = new Date(val);
    if (Number.isNaN(ts.getTime())) {
        throw new Error(`commonMd: некорректная дата "${val}"`);
    }
    // Round-trip: JS молча нормализует несуществующие даты (2026-02-30 → 2026-03-02),
    // поэтому сравниваем канонический вид с вводом.
    if (ts.toISOString() !== val.slice(0, 19) + ".000Z") {
        throw new Error(`commonMd: несуществующая календарная дата "${val}"`);
    }
    return ts;
}

/** Канонический вид даты: секунды UTC, без миллисекунд. */
export function formatCreatedAt(ts: Date): string {
    return ts.toISOString().slice(0, 19) + "Z";
}

export function validateRole(role: string): void {
    if (role.trim() === "" || role.includes("\n") || role.includes("\r") || role.includes("\u2028") || role.includes("\u2029")) {
        throw new Error(`commonMd: недопустимая роль "${role}" (пустая или с переводом строки)`);
    }
    assertBalancedBrackets(role, `роль "${role}"`);
}

export function validateScalar(val: string, kind: string): void {
    if (val.trim() === "" || val.includes("\n") || val.includes("\r") || val.includes("\u2028") || val.includes("\u2029")) {
        throw new Error(`commonMd: недопустимое значение "${kind}" ("${val}")`);
    }
    assertBalancedBrackets(val, `значение "${kind}" ("${val}")`);
}

/** Скобки `[`/`]` в скаляре должны быть сбалансированы, иначе `[kind:: val]` не прочитается. */
function assertBalancedBrackets(s: string, what: string): void {
    let depth = 0;
    for (const c of s) {
        if (c === "[") depth++;
        else if (c === "]") {
            depth--;
            if (depth < 0) {
                throw new Error(`commonMd: ${what} — несбалансированные скобки`);
            }
        }
    }
    if (depth !== 0) {
        throw new Error(`commonMd: ${what} — несбалансированные скобки`);
    }
}

export function parseCommonProperty(p: TCoreMdProperty): TCommonProperty {
    switch (p.kind) {
        case ECommonPropertyKind.fdCreatedAt:
            return { kind: ECommonPropertyKind.fdCreatedAt, ts: parseCreatedAt(p.val) };
        case ECommonPropertyKind.fdFrom:
            validateRole(p.val);
            return { kind: ECommonPropertyKind.fdFrom, role: p.val };
        case ECommonPropertyKind.fdTo:
            validateRole(p.val);
            return { kind: ECommonPropertyKind.fdTo, role: p.val };
        default:
            throw new Error(`commonMd: неизвестное общее свойство "[${p.kind}:: ...]"`);
    }
}

export function serializeCommonProperty(p: TCommonProperty): TCoreMdProperty {
    switch (p.kind) {
        case ECommonPropertyKind.fdCreatedAt: {
            if (Number.isNaN(p.ts.getTime())) {
                throw new Error(`commonMd: fd-createdAt — некорректная дата`);
            }
            const val = formatCreatedAt(p.ts);
            if (!CREATED_AT_RE.test(val)) {
                throw new Error(`commonMd: fd-createdAt — дата "${val}" вне канонического диапазона (год 0000–9999)`);
            }
            return { kind: p.kind, val };
        }
        case ECommonPropertyKind.fdFrom:
            validateRole(p.role);
            return { kind: p.kind, val: p.role };
        case ECommonPropertyKind.fdTo:
            validateRole(p.role);
            return { kind: p.kind, val: p.role };
        default:
            // Симметрия с parseCommonProperty: неизвестный kind на записи — предметная ошибка, а не undefined.
            throw new Error(`commonMd: неизвестное общее свойство "[${(p as { kind?: string }).kind}:: ...]"`);
    }
}

// --- ISSUE-блок (общий для issue-app.md и issue-dom.md) ---

/** Метаданные блока `# ISSUE N`: ровно по одному createdAt/from/to, канонический порядок. */
export type TIssueProps = [TCommonPropertyCreatedAt, TCommonPropertyFrom, TCommonPropertyTo];

/** Распознать `# ISSUE N`; `null` — не заголовок ISSUE. Бросит при известном типе без нумерации. */
export function recognizeIssueHeading(rawTitle: string): { idx: { i1: number } } | null {
    const t = rawTitle.trimEnd();
    const m = /^ISSUE\s+(\d+)\.?$/.exec(t);
    if (m) {
        const n = Number(m[1]);
        assertPositiveIndex([n], "номер ISSUE");
        return { idx: { i1: n } };
    }
    if (/^ISSUE(?:\s|$)/.test(t)) {
        throw new Error(`commonMd: заголовок "${t}" — известный тип без нумерации`);
    }
    return null;
}

export function issueHeading(idx: { i1: number }): string {
    return `ISSUE ${assertPositiveIndex([idx.i1], "индекс ISSUE")[0]}`;
}

/** Обход строк-заголовков текста вне fenced-блоков; колбэк получает (level, title). */
export function forEachHeadingLine(text: string, eol: string, cb: (level: number, title: string) => void): void {
    let fence: { char: string; len: number } | null = null;
    for (const line of text.split(eol)) {
        if (fence) {
            if (isClosingFence(line, fence.char, fence.len)) fence = null;
            continue;
        }
        const opened = openFence(line);
        if (opened) { fence = opened; continue; }
        const m = HEADING_RE.exec(line);
        if (!m) continue;
        cb(m[1].length, (m[2] ?? "").trimEnd());
    }
}

/**
 * В тексте не должно быть ISSUE-заголовка, который при чтении стал бы главой
 * (level < minLevel) и сломал round-trip. Строки внутри fenced-блока пропускаются.
 * Для преамбулы `minLevel` = 3 (главой становится заголовок L1/L2; ниже L2 — текст),
 * для тела ISSUE — 2 (`## ISSUE N` вложен в L1 и возвращается в текст).
 */
export function assertNoIssueHeading(text: string, eol: string, ctx: string, minLevel: number): void {
    forEachHeadingLine(text, eol, (level, title) => {
        if (level >= minLevel) return;
        if (/^ISSUE(?:\s|$)/.test(title)) {
            throw new Error(`commonMd: ${ctx} содержит ISSUE-заголовок "${title}" — документ не переживёт round-trip`);
        }
    });
}

/**
 * Известный ISSUE-титул без корректной нумерации на L1/L2 — ошибка формата
 * (канон: «известное начало без нумерации»), даже если заголовок станет
 * вложенным текстом, а не структурной границей. Корректно пронумерованный
 * `## ISSUE N` — валидный вложенный текст, не бросает. Ниже L2 — инертный
 * текст, не проверяется. В отличие от `assertNoIssueHeading` (round-trip),
 * это каноническая проверка, независимая от структурной границы.
 */
export function assertNoMalformedIssueHeading(text: string, eol: string, ctx: string): void {
    forEachHeadingLine(text, eol, (level, title) => {
        if (level > 2) return;
        try {
            recognizeIssueHeading(title);
        } catch (err) {
            throw new Error(`commonMd: ${ctx}: ${(err as Error).message.replace(/^commonMd: /, "")}`);
        }
    });
}

/**
 * Рекурсивно отклоняет известный ISSUE-титул без нумерации в главе и её
 * вложенных главах. Нужен на пути склейки неизвестной L1-главы в текст: там
 * вложенный `## ISSUE` без номера не должен молча уходить в текст (канон).
 */
export function assertNoMalformedIssueHeadingInChapter(ch: TCoreMdChapter): void {
    recognizeIssueHeading(ch.title);
    for (const sub of ch.chapterList) assertNoMalformedIssueHeadingInChapter(sub);
}

export function parseIssueProps(propertyList: TCoreMdProperty[]): TIssueProps {
    const props = propertyList.map(parseCommonProperty);
    const createdAt = props.filter((p) => p.kind === ECommonPropertyKind.fdCreatedAt) as TCommonPropertyCreatedAt[];
    const from = props.filter((p) => p.kind === ECommonPropertyKind.fdFrom) as TCommonPropertyFrom[];
    const to = props.filter((p) => p.kind === ECommonPropertyKind.fdTo) as TCommonPropertyTo[];
    if (createdAt.length !== 1) throw new Error(`commonMd: ISSUE должен иметь ровно один fd-createdAt (получено ${createdAt.length})`);
    if (from.length !== 1) throw new Error(`commonMd: ISSUE должен иметь ровно один fd-from (получено ${from.length})`);
    if (to.length !== 1) throw new Error(`commonMd: ISSUE должен иметь ровно один fd-to (получено ${to.length})`);
    return [createdAt[0], from[0], to[0]];
}

/** Комплект ISSUE на записи: ровно по одному createdAt/from/to (симметрия с parseIssueProps). */
export function assertIssueProps(props: readonly TCommonProperty[], ctx: string): void {
    const createdAt = props.filter((p) => p.kind === ECommonPropertyKind.fdCreatedAt).length;
    const from = props.filter((p) => p.kind === ECommonPropertyKind.fdFrom).length;
    const to = props.filter((p) => p.kind === ECommonPropertyKind.fdTo).length;
    if (createdAt !== 1) throw new Error(`commonMd: ${ctx} должен иметь ровно один fd-createdAt (получено ${createdAt})`);
    if (from !== 1) throw new Error(`commonMd: ${ctx} должен иметь ровно один fd-from (получено ${from})`);
    if (to !== 1) throw new Error(`commonMd: ${ctx} должен иметь ровно один fd-to (получено ${to})`);
}
