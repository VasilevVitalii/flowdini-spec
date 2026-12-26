import type { TCoreMd, TCoreMdChapter, TCoreMdProperty } from "./coreMd.js";
import { assertPositiveIndex, assertEolCompatible, HEADING_RE, isClosingFence, openFence, renderChapterAsText, trimBody } from "./coreMd.js";
import {
    ECommonPropertyKind,
    parseCommonProperty,
    serializeCommonProperty,
    type TCommonPropertyCreatedAt,
    type TCommonPropertyFrom,
    type TCommonPropertyTo,
} from "./commonMd.js";

/**
 * Доменная семантика `chat.md` — чат задачи (переписка агентов). Поверх `coreMd`
 * (синтаксис) и `commonMd` (общие метаданные `fd-createdAt`/`fd-from`/`fd-to`).
 * Специфичные свойства чата — `fd-reply` / `fd-stage` / `fd-stage-request` /
 * `fd-placeholder` / `fd-draft` — только здесь.
 */

export enum EChatStage {
    draft = 'DRAFT',
    issue = 'ISSUE',
    code = 'CODE',
    audit = 'AUDIT',
    success = 'SUCCESS',
    fail = 'FAIL',
    cancel = 'CANCEL',
    crash = 'CRASH'
}

/** Свойства, специфичные для chat.md (общие метаданные — в ECommonPropertyKind). */
export enum EChatPropertyKind {
    fdReply = 'fd-reply',
    fdStageRequest = 'fd-stage-request',
    fdStage = 'fd-stage',
    fdPlaceholder = 'fd-placeholder',
    fdDraft = 'fd-draft'
}

/**
 * Индекс раздела. Дизъюнктный: `i2` есть только если задан `i1`. Значения
 * проверяются в рантайме на целость и >= 1 (см. `idxNums`). Третий уровень
 * (level-3) в нотации не поддерживается — см. states.md.
 */
export type TFileChatIdx =
    | { i1: number }
    | { i1: number; i2: number };

/** Строгие заголовки нотации: `MESSAGE` (ур.1), `QUESTION`/`REVIEW` (ур.2). */
type TFileChatTitle = 'MESSAGE' | 'QUESTION' | 'REVIEW';

export type TFileChatPropertyReply = { kind: EChatPropertyKind.fdReply, idx: { i1: number; i2: number }, file?: string, title: 'QUESTION' | 'REVIEW' }
export type TFileChatPropertyStageRequest = { kind: EChatPropertyKind.fdStageRequest, stage: Exclude<EChatStage, EChatStage.crash> }
export type TFileChatPropertyStage = { kind: EChatPropertyKind.fdStage, stage: EChatStage }
export type TFileChatPropertyPlaceholder = { kind: EChatPropertyKind.fdPlaceholder, val: 'true' }
export type TFileChatPropertyDraft = { kind: EChatPropertyKind.fdDraft, val: 'true' }

export type TFileChatPropertyMessageText = TCommonPropertyCreatedAt | TCommonPropertyFrom | TCommonPropertyTo | TFileChatPropertyStage
export type TFileChatPropertyMessageCompound = TCommonPropertyCreatedAt | TCommonPropertyFrom | TFileChatPropertyStageRequest | TFileChatPropertyDraft
export type TFileChatPropertyMessageCompoundItem = TCommonPropertyTo

export type TFileChatMessageText = {
    idx: { i1: number },
    title: 'MESSAGE',
    propList: TFileChatPropertyMessageText[],
    text: string
}

export type TFileChatMessageCompoundItem = {
    idx: { i1: number; i2: number },
    title: 'QUESTION' | 'REVIEW',
    propList: TFileChatPropertyMessageCompoundItem[],
    text: string
}

export type TFileChatMessageCompound = {
    idx: { i1: number },
    title: 'MESSAGE',
    propList: TFileChatPropertyMessageCompound[],
    itemList: [TFileChatMessageCompoundItem, ...TFileChatMessageCompoundItem[]],
    text?: never // составное сообщение не имеет text (текст — в itemList)
}

export type TFileChatMessageReply = {
    idx: { i1: number },
    title: 'MESSAGE',
    /** fd-reply обязателен; fd-createdAt и fd-placeholder, если есть, — до и после соответственно. */
    propList:
        | [TFileChatPropertyReply]
        | [TCommonPropertyCreatedAt, TFileChatPropertyReply]
        | [TFileChatPropertyReply, TFileChatPropertyPlaceholder]
        | [TCommonPropertyCreatedAt, TFileChatPropertyReply, TFileChatPropertyPlaceholder],
    text: string
}

export type TFileChat = {
    startText?: string,
    messageList: (TFileChatMessageText | TFileChatMessageCompound | TFileChatMessageReply)[],
    /** EOL исходного текста; ставится только когда он `\r\n` (иначе — `\n`). */
    eol?: "\n" | "\r\n",
}

export const fileChatMd = {
    parse: (source: TCoreMd) => {return fileChatMdParse(source)},
    serialize: (fileChatMd: TFileChat) => {return fileChatMdSerialize(fileChatMd)}
}

type TAnyFileChatProperty =
    | TCommonPropertyCreatedAt
    | TCommonPropertyFrom
    | TCommonPropertyTo
    | TFileChatPropertyReply
    | TFileChatPropertyStageRequest
    | TFileChatPropertyStage
    | TFileChatPropertyPlaceholder
    | TFileChatPropertyDraft;

// Граница этапов (states.md): fd-stage-request — только на составном (вопросы),
// fd-stage — только на простом (коммит); на одном сообщении оба не бывают.
// Типы наборов привязаны к типам свойств: добавление «лишнего» kind в набор
// не скомпилируется — набор и кортежный тип не разъедутся.
const TEXT_KINDS: ReadonlySet<TFileChatPropertyMessageText['kind']> = new Set([
    ECommonPropertyKind.fdCreatedAt,
    ECommonPropertyKind.fdFrom,
    ECommonPropertyKind.fdTo,
    EChatPropertyKind.fdStage,
]);
const COMPOUND_KINDS: ReadonlySet<TFileChatPropertyMessageCompound['kind']> = new Set([
    ECommonPropertyKind.fdCreatedAt,
    ECommonPropertyKind.fdFrom,
    EChatPropertyKind.fdStageRequest,
    EChatPropertyKind.fdDraft,
]);
const ITEM_KINDS: ReadonlySet<TCommonPropertyTo['kind']> = new Set([ECommonPropertyKind.fdTo]);
const REPLY_KINDS: ReadonlySet<TFileChatMessageReply['propList'][number]['kind']> = new Set([
    ECommonPropertyKind.fdCreatedAt,
    EChatPropertyKind.fdReply,
    EChatPropertyKind.fdPlaceholder,
]);

// Канонический порядок свойств (детерминированный round-trip): метаданные →
// роли → адресат → fd-reply → смена этапа → fd-draft → fd-placeholder последним.
const PROPERTY_ORDER: (ECommonPropertyKind | EChatPropertyKind)[] = [
    ECommonPropertyKind.fdCreatedAt,
    ECommonPropertyKind.fdFrom,
    ECommonPropertyKind.fdTo,
    EChatPropertyKind.fdReply,
    EChatPropertyKind.fdStageRequest,
    EChatPropertyKind.fdDraft,
    EChatPropertyKind.fdStage,
    EChatPropertyKind.fdPlaceholder,
];

/** Привести свойства к каноническому порядку (копия; входной массив не мутируется). */
function orderProps(props: TAnyFileChatProperty[]): TAnyFileChatProperty[] {
    return [...props].sort((a, b) => PROPERTY_ORDER.indexOf(a.kind) - PROPERTY_ORDER.indexOf(b.kind));
}

function idxFromParts(parts: number[]): TFileChatIdx {
    if (parts.length === 2) return { i1: parts[0], i2: parts[1] };
    return { i1: parts[0] };
}

/** Номера индекса по порядку; валидирует целость и >= 1 (в т.ч. на сериализации). */
function idxNums(idx: TFileChatIdx): number[] {
    const nums: number[] = [idx.i1];
    if ('i2' in idx) nums.push(idx.i2);
    return assertPositiveIndex(nums, "индекс");
}

/** Строгие заголовки нотации: `MESSAGE X` (ур.1), `QUESTION X.Y`/`REVIEW X.Y` (ур.2). */
const KNOWN_TITLES_RE = /^(MESSAGE|QUESTION|REVIEW)(?:\s|$)/;

/**
 * Распознать строгий заголовок. `null` — не заголовок (текст тела); бросит
 * ошибку, если начало известное, но нумерации нет (ошибка формата).
 */
function recognizeHeading(rawTitle: string): { title: TFileChatTitle; idx: TFileChatIdx } | null {
    // Trailing-пробелы в строке заголовка незначимы (fileChatMd канонизирует).
    const t = rawTitle.trimEnd();
    const m = /^(MESSAGE|QUESTION|REVIEW)\s+(\d+(?:\.\d+)*)\.?$/.exec(t);
    if (m) {
        const parts = m[2].split(".").map(Number);
        if (parts.length > 2) throw new Error(`fileChatMd: заголовок "${t}" — больше 2 уровней номера`);
        if (parts.some((n) => !Number.isSafeInteger(n) || n < 1)) {
            throw new Error(`fileChatMd: заголовок "${t}" — номер должен быть целым и >= 1`);
        }
        return { title: m[1] as TFileChatTitle, idx: idxFromParts(parts) };
    }
    if (KNOWN_TITLES_RE.test(t)) {
        throw new Error(`fileChatMd: заголовок "${t}" — известный тип без нумерации`);
    }
    return null;
}

/** В склеиваемой главе не должно быть строгих заголовков (MESSAGE/QUESTION/REVIEW) на L1/L2; ниже L2 — текст, не проверяется. */
function assertNoStrictHeading(ch: TCoreMdChapter): void {
    if (recognizeHeading(ch.title) !== null) {
        throw new Error(`fileChatMd: заголовок "${ch.title}" недопустим внутри тела`);
    }
    for (const sub of ch.chapterList) assertNoStrictHeading(sub);
}

function heading(title: TFileChatTitle, idx: TFileChatIdx): string {
    if (title !== "MESSAGE" && title !== "QUESTION" && title !== "REVIEW") {
        throw new Error(`fileChatMd: недопустимый заголовок "${title}" (ожидался MESSAGE/QUESTION/REVIEW)`);
    }
    if (title === "MESSAGE") {
        if ("i2" in idx) throw new Error(`fileChatMd: сообщение "MESSAGE" должно иметь номер X (без X.Y)`);
    } else if (!("i2" in idx)) {
        throw new Error(`fileChatMd: реплика "${title}" должна иметь номер X.Y`);
    }
    return `${title} ${idxNums(idx).join(".")}`;
}

// Fence-логика (openFence/isClosingFence) — общая с coreMd; нужна здесь,
// чтобы отсечь тела, которые parse не переживёт.

/** Известный chat-титул (в т.ч. без номера) — при чтении трактуется структурно. */
function isStrictHeading(title: string): boolean {
    try { return recognizeHeading(title) !== null; }
    catch { return true; }
}

/**
 * Тело не должно содержать строки, которые при чтении трактуются структурно:
 * незакрытый fence, строгий chat-заголовок на L1/L2 (`MESSAGE X`/`QUESTION X.Y`/
 * `REVIEW X.Y`) и — когда `allowLevel1` выключен — заголовок уровня 1 (закрывает
 * родителя). Ниже L2 — текст, не проверяется. Иначе serialize выдаёт документ,
 * который собственный parse не прочитает.
 */
function validateText(text: string, eol: string, ctx: string, allowLevel1: boolean): void {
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
            const level = h[1].length;
            const title = h[2] ?? "";
            // Строгие chat-заголовки структурны только на L1/L2; ниже L2 — текст.
            if (level <= 2 && isStrictHeading(title)) {
                throw new Error(`fileChatMd: ${ctx} содержит строгий chat-заголовок — документ не переживёт round-trip`);
            }
            if (level === 1 && !allowLevel1) {
                throw new Error(`fileChatMd: ${ctx} содержит заголовок уровня 1 — документ не переживёт round-trip`);
            }
        }
    }
    if (fence) {
        throw new Error(`fileChatMd: ${ctx} содержит незакрытый fence — документ не переживёт round-trip`);
    }
}

function parseStage(val: string): EChatStage {
    for (const s of Object.values(EChatStage)) {
        if (s === val) return s as EChatStage;
    }
    throw new Error(`fileChatMd: неизвестный этап "${val}"`);
}

/**
 * Разбор ссылки `fd-reply`. Единственная валидная форма — Obsidian-ссылка
 * на заголовок `[[file#TITLE X.Y]]` (file опционален, TITLE — QUESTION/REVIEW).
 * Титул и "#" обязательны; любые иные формы (без "#", без титула,
 * legacy `<TITLE X.Y.>`) — ошибка, без додумываний.
 */
function parseReply(val: string): { idx: { i1: number; i2: number }; file?: string; title: 'QUESTION' | 'REVIEW' } {
    const v = val.trim();
    if (!v.startsWith("[[") || !v.endsWith("]]")) {
        throw new Error(`fileChatMd: некорректная ссылка fd-reply "${val}"`);
    }
    let inner = v.slice(2, -2).trim();
    const hash = inner.indexOf("#");
    if (hash < 0) {
        throw new Error(`fileChatMd: ссылка fd-reply "${val}" — требуется "#" перед титулом ([[#QUESTION X.Y]])`);
    }
    const rawFile = inner.slice(0, hash);
    const file = rawFile.trim();
    if (file !== rawFile) {
        throw new Error(`fileChatMd: ссылка fd-reply "${val}" — недопустимое имя файла "${rawFile}"`);
    }
    inner = inner.slice(hash + 1).trim();
    // Титул обязателен; остаток после него — только номер.
    const tm = /^(QUESTION|REVIEW)\s+(.+)$/.exec(inner);
    if (!tm) {
        throw new Error(`fileChatMd: ссылка fd-reply "${val}" — после "#" ожидается титул QUESTION/REVIEW с номером X.Y`);
    }
    const title = tm[1] as 'QUESTION' | 'REVIEW';
    const num = /^(\d+(?:\.\d+)*)\.?$/.exec(tm[2]);
    if (!num) {
        throw new Error(`fileChatMd: ссылка fd-reply "${val}" — номер должен быть десятичным целым`);
    }
    const parts = num[1].split(".").map(Number);
    // Ответ всегда на вопрос/претензию (ур.2), поэтому ровно два уровня X.Y.
    if (parts.length !== 2) {
        throw new Error(`fileChatMd: ссылка fd-reply "${val}" — номер должен быть двухуровневым X.Y`);
    }
    if (parts.some((n) => !Number.isSafeInteger(n) || n < 1)) {
        throw new Error(`fileChatMd: ссылка fd-reply "${val}" — номер должен быть целым и >= 1`);
    }
    // `|` (алиас) и `^` (блок-ссылка) — разделители Obsidian-ссылки: в имени файла недопустимы.
    if (file !== "" && (file.includes("[") || file.includes("]") || file.includes("|") || file.includes("^") || file.includes("\n") || file.includes("\r") || file.includes("\u2028") || file.includes("\u2029"))) {
        throw new Error(`fileChatMd: ссылка fd-reply "${val}" — недопустимое имя файла "${file}"`);
    }
    const out: { idx: { i1: number; i2: number }; file?: string; title: 'QUESTION' | 'REVIEW' } = { idx: { i1: parts[0], i2: parts[1] }, title };
    if (file !== "") out.file = file;
    return out;
}

function serializeReply(p: TFileChatPropertyReply): string {
    const nums = idxNums(p.idx);
    if (nums.length !== 2) {
        throw new Error(`fileChatMd: fd-reply — номер должен быть двухуровневым X.Y (получено "${nums.join(".")}")`);
    }
    const joined = nums.join(".");
    if (p.title !== "QUESTION" && p.title !== "REVIEW") {
        throw new Error(`fileChatMd: fd-reply — недопустимый титул "${p.title}" (ожидался QUESTION/REVIEW)`);
    }
    const label = `${p.title} ${joined}`;
    const hasFile = p.file !== undefined && p.file !== "";
    return hasFile ? `[[${p.file}#${label}]]` : `[[#${label}]]`;
}

function parseProperty(p: TCoreMdProperty): TAnyFileChatProperty {
    switch (p.kind) {
        case ECommonPropertyKind.fdCreatedAt:
        case ECommonPropertyKind.fdFrom:
        case ECommonPropertyKind.fdTo:
            return parseCommonProperty(p);
        case EChatPropertyKind.fdReply: {
            const { idx, file, title } = parseReply(p.val);
            const r: TFileChatPropertyReply = { kind: EChatPropertyKind.fdReply, idx, title };
            if (file !== undefined) r.file = file;
            return r;
        }
        case EChatPropertyKind.fdStageRequest: {
            const stage = parseStage(p.val);
            if (stage === EChatStage.crash) {
                throw new Error(`fileChatMd: fd-stage-request не может запрашивать CRASH (решение кода, states.md)`);
            }
            return { kind: EChatPropertyKind.fdStageRequest, stage };
        }
        case EChatPropertyKind.fdStage:
            return { kind: EChatPropertyKind.fdStage, stage: parseStage(p.val) };
        case EChatPropertyKind.fdPlaceholder:
            if (p.val !== "true") {
                throw new Error(`fileChatMd: fd-placeholder допускает только значение "true", получено "${p.val}"`);
            }
            return { kind: EChatPropertyKind.fdPlaceholder, val: "true" as const };
        case EChatPropertyKind.fdDraft:
            if (p.val !== "true") {
                throw new Error(`fileChatMd: fd-draft допускает только значение "true", получено "${p.val}"`);
            }
            return { kind: EChatPropertyKind.fdDraft, val: "true" as const };
        default:
            throw new Error(`fileChatMd: неизвестное свойство "[${p.kind}:: ...]"`);
    }
}

function serializeProperty(p: TAnyFileChatProperty): TCoreMdProperty {
    switch (p.kind) {
        case ECommonPropertyKind.fdCreatedAt:
        case ECommonPropertyKind.fdFrom:
        case ECommonPropertyKind.fdTo:
            return serializeCommonProperty(p);
        case EChatPropertyKind.fdReply: {
            if (p.file !== undefined && (p.file === "" || p.file.trim() !== p.file || p.file.includes("#") || p.file.includes("[") || p.file.includes("]") || p.file.includes("|") || p.file.includes("^") || p.file.includes("\n") || p.file.includes("\r") || p.file.includes("\u2028") || p.file.includes("\u2029"))) {
                throw new Error(`fileChatMd: fd-reply — недопустимое имя файла "${p.file}"`);
            }
            return { kind: p.kind, val: serializeReply(p) };
        }
        case EChatPropertyKind.fdStageRequest: {
            const stage = parseStage(p.stage);
            if (stage === EChatStage.crash) {
                throw new Error(`fileChatMd: fd-stage-request не может запрашивать CRASH (решение кода, states.md)`);
            }
            return { kind: p.kind, val: stage };
        }
        case EChatPropertyKind.fdStage:
            return { kind: p.kind, val: parseStage(p.stage) };
        case EChatPropertyKind.fdPlaceholder:
            if (p.val !== "true") {
                throw new Error(`fileChatMd: fd-placeholder допускает только значение "true", получено "${p.val}"`);
            }
            return { kind: p.kind, val: "true" as const };
        case EChatPropertyKind.fdDraft:
            if (p.val !== "true") {
                throw new Error(`fileChatMd: fd-draft допускает только значение "true", получено "${p.val}"`);
            }
            return { kind: p.kind, val: "true" as const };
    }
    // Исчерпывающий switch: ниже TS сузил p до never — строка не скомпилируется,
    // если в TAnyFileChatProperty добавят новый тип свойства.
    const _exhaustive: never = p;
    throw new Error(`fileChatMd: несериализуемое свойство "${(_exhaustive as { kind: string }).kind}"`);
}

function validateKinds(props: TAnyFileChatProperty[], allowed: ReadonlySet<ECommonPropertyKind | EChatPropertyKind>, ctx: string): void {
    const seen = new Set<string>();
    for (const p of props) {
        if (!allowed.has(p.kind)) throw new Error(`fileChatMd: свойство "[${p.kind}:: ...]" недопустимо ${ctx}`);
        if (seen.has(p.kind)) throw new Error(`fileChatMd: свойство "[${p.kind}:: ...]" повторяется ${ctx}`);
        seen.add(p.kind);
    }
}

/** Тело сообщения/реплики: свой текст + склеенные не-заголовочные дочерние главы. */
function bodyText(ch: TCoreMdChapter, eol: string): string {
    let text = ch.text ?? "";
    for (const sub of ch.chapterList) {
        assertNoStrictHeading(sub);
        text += (text !== "" ? eol : "") + renderChapterAsText(sub, eol);
    }
    return text;
}

/** Есть ли среди дочерних глав распознанный заголовок-реплика (составное сообщение). */
function hasReplyHeading(ch: TCoreMdChapter): boolean {
    for (const sub of ch.chapterList) {
        if (recognizeHeading(sub.title) !== null) return true;
    }
    return false;
}

/** Разбор реплик составного сообщения; не-заголовки склеиваются в предыдущую реплику. */
function parseItems(chapters: TCoreMdChapter[], parentI1: number, eol: string): TFileChatMessageCompoundItem[] {
    const items: TFileChatMessageCompoundItem[] = [];
    for (const item of chapters) {
        const rec = recognizeHeading(item.title);
        if (rec === null) {
            if (items.length === 0) {
                throw new Error(`fileChatMd: составное сообщение не должно иметь текст "${item.title}"`);
            }
            assertNoStrictHeading(item);
            const last = items[items.length - 1];
            last.text += (last.text !== "" ? eol : "") + renderChapterAsText(item, eol);
            continue;
        }
        const { title, idx } = rec;
        if (title === "MESSAGE") {
            throw new Error(`fileChatMd: заголовок "${item.title}" — MESSAGE допустим только на уровне 1`);
        }
        if (item.level !== 2) {
            throw new Error(`fileChatMd: реплика "${item.title}" имеет уровень ${item.level}, ожидался 2`);
        }
        if (!('i2' in idx)) {
            throw new Error(`fileChatMd: реплика "${item.title}" должна иметь номер вида X.Y`);
        }
        if (idx.i1 !== parentI1) {
            throw new Error(`fileChatMd: реплика "${item.title}" — номер родителя ${idx.i1}, ожидался ${parentI1}`);
        }
        const props = item.propertyList.map(parseProperty);
        validateKinds(props, ITEM_KINDS, `у реплики "${item.title}"`);
        items.push({
            idx,
            title,
            propList: props as TFileChatPropertyMessageCompoundItem[],
            text: bodyText(item, eol),
        });
    }
    return items;
}

function fileChatMdParse(source: TCoreMd): TFileChat {
    const eol = source.eol ?? "\n";
    const out: TFileChat = { messageList: [] };
    if (source.eol !== undefined) out.eol = source.eol;

    // Сырой текст преамбулы (trimBody — в конце, после склейки не-заголовков).
    let startRaw: string | undefined = source.startText;

    for (const ch of source.chapterList) {
        const rec = recognizeHeading(ch.title);
        if (rec === null) {
            assertNoStrictHeading(ch);
            const rendered = renderChapterAsText(ch, eol);
            if (out.messageList.length === 0) {
                startRaw = (startRaw !== undefined && startRaw !== "" ? startRaw + eol : "") + rendered;
            } else {
                const last = out.messageList[out.messageList.length - 1];
                if ("itemList" in last) {
                    const it = last.itemList[last.itemList.length - 1];
                    it.text += (it.text !== "" ? eol : "") + rendered;
                } else {
                    last.text += (last.text !== "" ? eol : "") + rendered;
                }
            }
            continue;
        }
        const { title, idx } = rec;
        if (title !== "MESSAGE") {
            throw new Error(`fileChatMd: реплика "${ch.title}" без родительского сообщения`);
        }
        if (ch.level !== 1) {
            throw new Error(`fileChatMd: заголовок "${ch.title}" — MESSAGE допустим только на уровне 1`);
        }
        if ('i2' in idx) {
            throw new Error(`fileChatMd: сообщение "${ch.title}" должно иметь номер вида X (без X.Y)`);
        }
        const props = ch.propertyList.map(parseProperty);
        const hasReply = props.some((p) => p.kind === EChatPropertyKind.fdReply);

        if (hasReplyHeading(ch)) {
            if (hasReply) throw new Error(`fileChatMd: составное сообщение "${ch.title}" не может иметь fd-reply`);
            if (trimBody(ch.text ?? "", eol) !== "") throw new Error(`fileChatMd: составное сообщение "${ch.title}" не должно иметь текст`);
            validateKinds(props, COMPOUND_KINDS, `у составного сообщения "${ch.title}"`);
            out.messageList.push({
                idx,
                title,
                propList: orderProps(props) as TFileChatPropertyMessageCompound[],
                itemList: parseItems(ch.chapterList, idx.i1, eol) as [TFileChatMessageCompoundItem, ...TFileChatMessageCompoundItem[]],
            });
        } else if (hasReply) {
            validateKinds(props, REPLY_KINDS, `у ответа "${ch.title}"`);
            out.messageList.push({
                idx,
                title,
                // Порядок кортежа задаёт orderProps (сортировка по PROPERTY_ORDER) — типом не выражается.
                propList: orderProps(props) as unknown as TFileChatMessageReply["propList"],
                text: bodyText(ch, eol),
            });
        } else {
            validateKinds(props, TEXT_KINDS, `у сообщения "${ch.title}"`);
            out.messageList.push({
                idx,
                title,
                propList: orderProps(props) as TFileChatPropertyMessageText[],
                text: bodyText(ch, eol),
            });
        }
    }

    // Финальный trim всех текстов после склейки.
    const startTrimmed = startRaw !== undefined ? trimBody(startRaw, eol) : undefined;
    if (startTrimmed !== undefined && startTrimmed !== "") out.startText = startTrimmed;
    for (const m of out.messageList) {
        if ("itemList" in m) {
            for (const it of m.itemList) it.text = trimBody(it.text, eol);
        } else {
            m.text = trimBody(m.text, eol);
        }
    }
    return out;
}

function serializeItem(item: TFileChatMessageCompoundItem, allowLevel1: boolean, closeEol: boolean, eol: string): TCoreMdChapter {
    if ((item.title as string) === "MESSAGE") {
        throw new Error(`fileChatMd: реплика "${item.title}" — MESSAGE допустим только на уровне 1`);
    }
    const chapter: TCoreMdChapter = {
        level: 2,
        title: heading(item.title, item.idx),
        propertyList: item.propList.map(serializeProperty),
        chapterList: [],
    };
    // Единый формат: пустая строка после свойств, trim-нутое тело, пустая строка после.
    // L1 допустим в последней реплике своего сообщения (не обязательно последней в файле):
    // parse склеивает его обратно в эту реплику. Замыкающий EOL — только у последней
    // реплики последнего сообщения документа.
    validateKinds(item.propList as TAnyFileChatProperty[], ITEM_KINDS, `у реплики "${item.title}"`);
    assertEolCompatible(item.text, eol, "тело реплики");
    const body = trimBody(item.text, eol);
    if (body !== "") validateText(body, eol, "тело реплики", allowLevel1);
    chapter.text = eol + body + eol + (closeEol ? eol : "");
    return chapter;
}

function serializeMessage(
    msg: TFileChatMessageText | TFileChatMessageCompound | TFileChatMessageReply,
    isLast: boolean,
    eol: string,
): TCoreMdChapter {
    if ("itemList" in msg && msg.itemList.length === 0) {
        throw new Error(`fileChatMd: составное сообщение "${msg.title}" без реплик`);
    }
    // Симметрия с чтением: составное сообщение с текстом чтение отвергает, запись — тоже.
    const wide = msg as { itemList?: unknown; text?: string };
    if (wide.itemList !== undefined && wide.text !== undefined && trimBody(wide.text, eol) !== "") {
        throw new Error(`fileChatMd: составное сообщение "${msg.title}" не должно иметь текст`);
    }
    if (msg.title !== "MESSAGE") {
        throw new Error(`fileChatMd: сообщение верхнего уровня должно иметь title "MESSAGE", получено "${msg.title}"`);
    }
    const kindSet = "itemList" in msg
        ? COMPOUND_KINDS
        : msg.propList.some((p) => p.kind === EChatPropertyKind.fdReply) ? REPLY_KINDS : TEXT_KINDS;
    validateKinds(msg.propList as TAnyFileChatProperty[], kindSet, `у сообщения "${msg.title}"`);
    const chapter: TCoreMdChapter = {
        level: 1,
        title: heading(msg.title, msg.idx),
        propertyList: orderProps(msg.propList as TAnyFileChatProperty[]).map(serializeProperty),
        chapterList: [],
    };
    if ("itemList" in msg) {
        // Структурная пустая строка между свойствами и первой репликой.
        chapter.text = "";
        const last = msg.itemList.length - 1;
        for (const item of msg.itemList) {
            if (item.idx.i1 !== msg.idx.i1) {
                throw new Error(`fileChatMd: реплика "${item.title}" — номер родителя ${item.idx.i1}, ожидался ${msg.idx.i1}`);
            }
        }
        chapter.chapterList = msg.itemList.map((item, j) => serializeItem(item, j === last, isLast && j === last, eol));
    } else {
        // Единый формат сообщения: пустая строка после свойств, trim-нутое тело, пустая строка после.
        // Для пустой заглушки (text === "") это даёт ровно 3 пустые строки — место для ответа человека.
        assertEolCompatible(msg.text, eol, "тело сообщения");
        const body = trimBody(msg.text, eol);
        if (body !== "") validateText(body, eol, "тело сообщения", true);
        chapter.text = eol + body + eol + (isLast ? eol : "");
    }
    return chapter;
}

function fileChatMdSerialize(fileChatMd: TFileChat): TCoreMd {
    const eol = fileChatMd.eol ?? "\n";
    const out: TCoreMd = { chapterList: [] };
    if (fileChatMd.eol !== undefined) out.eol = fileChatMd.eol;
    const msgs = fileChatMd.messageList;
    if (fileChatMd.startText !== undefined) {
        assertEolCompatible(fileChatMd.startText, eol, "преамбула");
        const start = trimBody(fileChatMd.startText, eol);
        if (start !== "") {
            validateText(start, eol, "преамбула", true);
            out.startText = start + eol;
        }
    }
    const lastMsg = msgs.length - 1;
    msgs.forEach((msg, i) => out.chapterList.push(serializeMessage(msg, i === lastMsg, eol)));
    return out;
}
