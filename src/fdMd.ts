import type { TCoreMd, TCoreMdChapter, TCoreMdProperty } from "./coreMd.js";

export enum EFdMdStage {
    draft = 'DRAFT',
    issue = 'ISSUE',
    code = 'CODE',
    audit = 'AUDIT',
    success = 'SUCCESS',
    fail = 'FAIL',
    cancel = 'CANCEL',
    crash = 'CRASH'
}

export enum EFdMdPropertyKind {
    fdCreatedAt = 'fd-createdAt',
    fdFrom = 'fd-from',
    fdTo = 'fd-to',
    fdReply = 'fd-reply',
    fdStageRequest = 'fd-stage-request',
    fdStage = 'fd-stage'
}

export type TFdMdIdx = {
    i1: number,
    i2?: number,
    i3?: number
}

export type TFdMdPropertyCreatedAt = { kind: EFdMdPropertyKind.fdCreatedAt, ts: Date}
export type TFdMdPropertyFrom = { kind: EFdMdPropertyKind.fdFrom, role: string}
export type TFdMdPropertyTo = { kind: EFdMdPropertyKind.fdTo, role: string }
export type TFdMdPropertyReply = { kind: EFdMdPropertyKind.fdReply, idx: TFdMdIdx, file?: string }
export type TFdMdPropertyStageRequest = { kind: EFdMdPropertyKind.fdStageRequest, stage: EFdMdStage }
export type TFdMdPropertyStage = { kind: EFdMdPropertyKind.fdStage, stage: EFdMdStage }

export type TFdMdPropertyMessageText = TFdMdPropertyCreatedAt | TFdMdPropertyFrom | TFdMdPropertyTo | TFdMdPropertyStageRequest | TFdMdPropertyStage
export type TFdMdPropertyMessageCompound = TFdMdPropertyCreatedAt | TFdMdPropertyFrom | TFdMdPropertyStageRequest
export type TFdMdPropertyMessageCompoundItem = TFdMdPropertyTo
export type TFdMdPropertyMessageReply = TFdMdPropertyCreatedAt | TFdMdPropertyReply

export type TFdMessageText = {
    idx: TFdMdIdx,
    title: string,
    propList: TFdMdPropertyMessageText[],
    text: string
}

export type TFdMessageCompoundItem = {
    idx: TFdMdIdx,
    title: string,
    propList: TFdMdPropertyMessageCompoundItem[],
    text: string
}

export type TFdMessageCompound = {
    idx: TFdMdIdx,
    title: string,
    propList: TFdMdPropertyMessageCompound[],
    itemList: TFdMessageCompoundItem[]
}

export type TFdMessageReply = {
    idx: TFdMdIdx,
    title: string,
    propList: TFdMdPropertyMessageReply[],
    text: string
}

export type TFdMd = {
    startText?: string,
    messageList: (TFdMessageText | TFdMessageCompound | TFdMessageReply)[]
}

export const fdMd = {
    parse: (source: TCoreMd) => {return fdMdParse(source)},
    serialize: (fdMd: TFdMd) => {return fdMdSerialize(fdMd)}
}

type TAnyFdMdProperty =
    | TFdMdPropertyCreatedAt
    | TFdMdPropertyFrom
    | TFdMdPropertyTo
    | TFdMdPropertyReply
    | TFdMdPropertyStageRequest
    | TFdMdPropertyStage;

const TEXT_KINDS = new Set<EFdMdPropertyKind>([
    EFdMdPropertyKind.fdCreatedAt,
    EFdMdPropertyKind.fdFrom,
    EFdMdPropertyKind.fdTo,
    EFdMdPropertyKind.fdStageRequest,
    EFdMdPropertyKind.fdStage,
]);
const COMPOUND_KINDS = new Set<EFdMdPropertyKind>([
    EFdMdPropertyKind.fdCreatedAt,
    EFdMdPropertyKind.fdFrom,
    EFdMdPropertyKind.fdStageRequest,
]);
const ITEM_KINDS = new Set<EFdMdPropertyKind>([EFdMdPropertyKind.fdTo]);
const REPLY_KINDS = new Set<EFdMdPropertyKind>([
    EFdMdPropertyKind.fdCreatedAt,
    EFdMdPropertyKind.fdReply,
]);

/** Заголовок вида `"MESSAGE 42"` / `"QUESTION 42.1"` → title + номера. */
function headingToIdxTitle(rawTitle: string): { title: string; idx: TFdMdIdx } {
    const m = /^(.+?)\s+(\d+(?:\.\d+)*)\.?$/.exec(rawTitle);
    if (!m) throw new Error(`fdMd: заголовок "${rawTitle}" без номера`);
    const title = m[1].trim();
    const parts = m[2].split(".").map(Number);
    if (parts.length > 3) throw new Error(`fdMd: заголовок "${rawTitle}" — больше 3 уровней номера`);
    if (parts.some((n) => !Number.isInteger(n) || n < 1)) {
        throw new Error(`fdMd: заголовок "${rawTitle}" — номер должен быть целым и >= 1`);
    }
    const idx: TFdMdIdx = { i1: parts[0] };
    if (parts[1] !== undefined) idx.i2 = parts[1];
    if (parts[2] !== undefined) idx.i3 = parts[2];
    return { title, idx };
}

function idxNums(idx: TFdMdIdx): number[] {
    const nums = [idx.i1];
    if (idx.i2 !== undefined) nums.push(idx.i2);
    if (idx.i3 !== undefined) nums.push(idx.i3);
    return nums;
}

function heading(title: string, idx: TFdMdIdx): string {
    return `${title} ${idxNums(idx).join(".")}`;
}

function parseStage(val: string): EFdMdStage {
    for (const s of Object.values(EFdMdStage)) {
        if (s === val) return s as EFdMdStage;
    }
    throw new Error(`fdMd: неизвестный этап "${val}"`);
}

/**
 * Разбор ссылки `fd-reply`. Канон — `[[file#X.Y]]` (file опционален), для
 * совместимости с черновиками допускается и `<TITLE X.Y.>` (title отбрасывается).
 */
function parseReply(val: string): { idx: TFdMdIdx; file?: string } {
    const v = val.trim();
    let inner: string;
    let file: string | undefined;
    if (v.startsWith("[[") && v.endsWith("]]")) {
        inner = v.slice(2, -2).trim();
        const hash = inner.indexOf("#");
        if (hash >= 0) {
            file = inner.slice(0, hash).trim();
            inner = inner.slice(hash + 1).trim();
        }
    } else if (v.startsWith("<") && v.endsWith(">")) {
        inner = v.slice(1, -1).trim();
        const m = /(\d+(?:\.\d+)*)\.?$/.exec(inner);
        if (!m) throw new Error(`fdMd: ссылка fd-reply "${val}" без номера`);
        inner = m[1];
    } else {
        throw new Error(`fdMd: некорректная ссылка fd-reply "${val}"`);
    }
    const parts = inner.split(".").map(Number);
    if (parts.length < 1 || parts.length > 3) {
        throw new Error(`fdMd: ссылка fd-reply "${val}" — некорректный номер`);
    }
    if (parts.some((n) => !Number.isInteger(n) || n < 1)) {
        throw new Error(`fdMd: ссылка fd-reply "${val}" — номер должен быть целым и >= 1`);
    }
    const idx: TFdMdIdx = { i1: parts[0] };
    if (parts[1] !== undefined) idx.i2 = parts[1];
    if (parts[2] !== undefined) idx.i3 = parts[2];
    const out: { idx: TFdMdIdx; file?: string } = { idx };
    if (file !== undefined && file !== "") out.file = file;
    return out;
}

function serializeReply(p: TFdMdPropertyReply): string {
    const nums = idxNums(p.idx).join(".");
    return p.file !== undefined ? `[[${p.file}#${nums}]]` : `[[${nums}]]`;
}

function parseProperty(p: TCoreMdProperty): TAnyFdMdProperty {
    switch (p.kind) {
        case EFdMdPropertyKind.fdCreatedAt: {
            const ts = new Date(p.val);
            if (Number.isNaN(ts.getTime())) throw new Error(`fdMd: некорректная дата "${p.val}"`);
            return { kind: EFdMdPropertyKind.fdCreatedAt, ts };
        }
        case EFdMdPropertyKind.fdFrom:
            return { kind: EFdMdPropertyKind.fdFrom, role: p.val };
        case EFdMdPropertyKind.fdTo:
            return { kind: EFdMdPropertyKind.fdTo, role: p.val };
        case EFdMdPropertyKind.fdReply: {
            const { idx, file } = parseReply(p.val);
            const r: TFdMdPropertyReply = { kind: EFdMdPropertyKind.fdReply, idx };
            if (file !== undefined) r.file = file;
            return r;
        }
        case EFdMdPropertyKind.fdStageRequest:
            return { kind: EFdMdPropertyKind.fdStageRequest, stage: parseStage(p.val) };
        case EFdMdPropertyKind.fdStage:
            return { kind: EFdMdPropertyKind.fdStage, stage: parseStage(p.val) };
        default:
            throw new Error(`fdMd: неизвестное свойство "[${p.kind}:: ...]"`);
    }
}

function serializeProperty(p: TAnyFdMdProperty): TCoreMdProperty {
    switch (p.kind) {
        case EFdMdPropertyKind.fdCreatedAt:
            return { kind: p.kind, val: p.ts.toISOString() };
        case EFdMdPropertyKind.fdFrom:
            return { kind: p.kind, val: p.role };
        case EFdMdPropertyKind.fdTo:
            return { kind: p.kind, val: p.role };
        case EFdMdPropertyKind.fdReply:
            return { kind: p.kind, val: serializeReply(p) };
        case EFdMdPropertyKind.fdStageRequest:
        case EFdMdPropertyKind.fdStage:
            return { kind: p.kind, val: p.stage };
    }
}

function validateKinds(props: TAnyFdMdProperty[], allowed: Set<EFdMdPropertyKind>, ctx: string): void {
    for (const p of props) {
        if (!allowed.has(p.kind)) throw new Error(`fdMd: свойство "[${p.kind}:: ...]" недопустимо ${ctx}`);
    }
}

function parseItem(item: TCoreMdChapter, parentI1: number): TFdMessageCompoundItem {
    if (item.level !== 2) {
        throw new Error(`fdMd: реплика "${item.title}" имеет уровень ${item.level}, ожидался 2`);
    }
    if (item.chapterList.length > 0) {
        throw new Error(`fdMd: реплика "${item.title}" содержит вложенный уровень 3+`);
    }
    const { title, idx } = headingToIdxTitle(item.title);
    if (idx.i2 === undefined || idx.i3 !== undefined) {
        throw new Error(`fdMd: реплика "${item.title}" должна иметь номер вида X.Y`);
    }
    if (idx.i1 !== parentI1) {
        throw new Error(`fdMd: реплика "${item.title}" — номер родителя ${idx.i1}, ожидался ${parentI1}`);
    }
    const props = item.propertyList.map(parseProperty);
    validateKinds(props, ITEM_KINDS, `у реплики "${item.title}"`);
    return {
        idx,
        title,
        propList: props as TFdMdPropertyMessageCompoundItem[],
        text: item.text ?? "",
    };
}

function fdMdParse(source: TCoreMd): TFdMd {
    const out: TFdMd = { messageList: [] };
    if (source.startText !== undefined) out.startText = source.startText;

    for (const ch of source.chapterList) {
        if (ch.level !== 1) {
            throw new Error(
                ch.level === 2
                    ? `fdMd: реплика "${ch.title}" без родительского сообщения`
                    : `fdMd: заголовок "${ch.title}" уровня ${ch.level} — уровень 3+ не поддерживается`
            );
        }
        const { title, idx } = headingToIdxTitle(ch.title);
        if (idx.i2 !== undefined) {
            throw new Error(`fdMd: сообщение "${ch.title}" должно иметь номер вида X (без X.Y)`);
        }
        const props = ch.propertyList.map(parseProperty);
        const hasReply = props.some((p) => p.kind === EFdMdPropertyKind.fdReply);
        const hasItems = ch.chapterList.length > 0;

        if (hasItems) {
            if (hasReply) throw new Error(`fdMd: составное сообщение "${ch.title}" не может иметь fd-reply`);
            if (ch.text !== undefined) throw new Error(`fdMd: составное сообщение "${ch.title}" не должно иметь текст`);
            validateKinds(props, COMPOUND_KINDS, `у составного сообщения "${ch.title}"`);
            const itemList = ch.chapterList.map((it) => parseItem(it, idx.i1));
            out.messageList.push({
                idx,
                title,
                propList: props as TFdMdPropertyMessageCompound[],
                itemList,
            });
        } else if (hasReply) {
            validateKinds(props, REPLY_KINDS, `у ответа "${ch.title}"`);
            out.messageList.push({
                idx,
                title,
                propList: props as TFdMdPropertyMessageReply[],
                text: ch.text ?? "",
            });
        } else {
            validateKinds(props, TEXT_KINDS, `у сообщения "${ch.title}"`);
            out.messageList.push({
                idx,
                title,
                propList: props as TFdMdPropertyMessageText[],
                text: ch.text ?? "",
            });
        }
    }
    return out;
}

function serializeItem(item: TFdMessageCompoundItem): TCoreMdChapter {
    const chapter: TCoreMdChapter = {
        level: 2,
        title: heading(item.title, item.idx),
        propertyList: item.propList.map(serializeProperty),
        chapterList: [],
    };
    if (item.text !== "") chapter.text = item.text;
    return chapter;
}

function serializeMessage(msg: TFdMessageText | TFdMessageCompound | TFdMessageReply): TCoreMdChapter {
    const chapter: TCoreMdChapter = {
        level: 1,
        title: heading(msg.title, msg.idx),
        propertyList: msg.propList.map(serializeProperty),
        chapterList: [],
    };
    if ("itemList" in msg) {
        chapter.chapterList = msg.itemList.map(serializeItem);
    } else if (msg.text !== "") {
        chapter.text = msg.text;
    }
    return chapter;
}

function fdMdSerialize(fdMd: TFdMd): TCoreMd {
    const out: TCoreMd = { chapterList: [] };
    if (fdMd.startText !== undefined) out.startText = fdMd.startText;
    for (const msg of fdMd.messageList) out.chapterList.push(serializeMessage(msg));
    return out;
}
