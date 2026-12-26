import type { TCoreMd, TCoreMdChapter, TCoreMdProperty } from "./coreMd.js";
import { assertEolCompatible, assertPositiveIndex, renderChapterAsText, trimBody, validateText } from "./coreMd.js";
import {
    assertIssueProps,
    assertNoIssueHeading,
    assertNoMalformedIssueHeading,
    assertNoMalformedIssueHeadingInChapter,
    forEachHeadingLine,
    issueHeading,
    parseIssueProps,
    recognizeIssueHeading,
    serializeCommonProperty,
    validateScalar,
    type TIssueProps,
} from "./commonMd.js";

/**
 * Нотация `issue-app.md` (техТЗ): последовательность версий `# ISSUE N`, внутри
 * каждой — список `## OBJECT N` (действие / вид / путь объекта). Актуальная
 * версия — ПОСЛЕДНИЙ блок `# ISSUE N` (сквозная нумерация; переделка дописывает
 * `# ISSUE N+1` ниже, старый не трогается). Глубина разбора — 2: всё, что глубже
 * `## OBJECT` (`### Назначение` и т.п.), — непрозрачное тело, хранится как текст.
 * Неизвестный L2 (не `## OBJECT N`) внутри ISSUE и неизвестный L1 (не `# ISSUE N`)
 * после ISSUE склеиваются в текст последнего OBJECT (симметрия с `issue-dom`).
 * Round-trip нормализованный и идемпотентный (как `coreMd`).
 */

export enum EIssueObjAction {
    create = 'create',
    edit = 'edit',
    delete = 'delete',
}

export enum EIssueAppPropertyKind {
    fdObjAction = 'fd-obj-action',
    fdObjKind = 'fd-obj-kind',
    fdObj = 'fd-obj',
}

/** Свойства `## OBJECT`: действие / вид объекта / путь `schema.name`. */
export type TFileIssueAppPropertyObjAction = { kind: EIssueAppPropertyKind.fdObjAction; action: EIssueObjAction };
export type TFileIssueAppPropertyObjKind = { kind: EIssueAppPropertyKind.fdObjKind; objKind: string };
export type TFileIssueAppPropertyObj = { kind: EIssueAppPropertyKind.fdObj; obj: string };

type TObjectProperty = TFileIssueAppPropertyObjAction | TFileIssueAppPropertyObjKind | TFileIssueAppPropertyObj;

export type TFileIssueAppObject = {
    idx: { i1: number };
    title: 'OBJECT';
    propList: [TFileIssueAppPropertyObjAction, TFileIssueAppPropertyObjKind, TFileIssueAppPropertyObj];
    /** Непрозрачное тело (`### Назначение` и т.п.), склеенное в текст. */
    text: string;
};

export type TFileIssueAppIssue = {
    idx: { i1: number };
    title: 'ISSUE';
    propList: TIssueProps;
    objectList: [TFileIssueAppObject, ...TFileIssueAppObject[]];
};

export type TFileIssueApp = {
    startText?: string;
    issueList: TFileIssueAppIssue[];
    eol?: "\n" | "\r\n";
};

export const fileIssueAppMd = {
    parse: (source: TCoreMd) => issueAppParse(source),
    serialize: (app: TFileIssueApp) => issueAppSerialize(app),
};

function recognizeObjectHeading(rawTitle: string): { idx: { i1: number } } | null {
    const t = rawTitle.trimEnd();
    const m = /^OBJECT\s+(\d+)\.?$/.exec(t);
    if (m) {
        const n = Number(m[1]);
        assertPositiveIndex([n], "номер OBJECT");
        return { idx: { i1: n } };
    }
    if (/^OBJECT(?:\s|$)/.test(t)) {
        throw new Error(`fileIssueAppMd: заголовок "${t}" — известный тип без нумерации`);
    }
    return null;
}

function assertNoObjectHeading(text: string, eol: string, ctx: string): void {
    forEachHeadingLine(text, eol, (level, title) => {
        if (level !== 2) return;
        if (/^OBJECT(?:\s|$)/.test(title)) {
            throw new Error(`fileIssueAppMd: ${ctx} содержит OBJECT-заголовок "${title}" — документ не переживёт round-trip`);
        }
    });
}

/** OBJECT на L2 (структурный) внутри склеиваемой главы потеряется при round-trip; OBJECT на L3+ — текст (ниже L2 не разбирается). */
function assertNoObjectChapter(ch: TCoreMdChapter, ctx: string): void {
    for (const sub of ch.chapterList) {
        if (sub.level === 2 && /^OBJECT(?:\s|$)/.test(sub.title)) {
            throw new Error(`fileIssueAppMd: ${ctx} содержит OBJECT "${sub.title}" — объект потеряется при round-trip`);
        }
    }
}

/** Комплект OBJECT на записи: ровно по одному fd-obj-action/kind/obj (симметрия с parseObjects). */
function assertObjectProps(props: readonly TObjectProperty[], ctx: string): void {
    const action = props.filter((p) => p.kind === EIssueAppPropertyKind.fdObjAction).length;
    const kind = props.filter((p) => p.kind === EIssueAppPropertyKind.fdObjKind).length;
    const obj = props.filter((p) => p.kind === EIssueAppPropertyKind.fdObj).length;
    if (action !== 1) throw new Error(`fileIssueAppMd: ${ctx} должен иметь ровно один fd-obj-action (получено ${action})`);
    if (kind !== 1) throw new Error(`fileIssueAppMd: ${ctx} должен иметь ровно один fd-obj-kind (получено ${kind})`);
    if (obj !== 1) throw new Error(`fileIssueAppMd: ${ctx} должен иметь ровно один fd-obj (получено ${obj})`);
}

function parseObjectProperty(p: TCoreMdProperty): TObjectProperty {
    switch (p.kind) {
        case EIssueAppPropertyKind.fdObjAction: {
            for (const a of Object.values(EIssueObjAction)) {
                if (a === p.val) return { kind: EIssueAppPropertyKind.fdObjAction, action: a as EIssueObjAction };
            }
            throw new Error(`fileIssueAppMd: неизвестный fd-obj-action "${p.val}"`);
        }
        case EIssueAppPropertyKind.fdObjKind:
            validateScalar(p.val, "fd-obj-kind");
            return { kind: EIssueAppPropertyKind.fdObjKind, objKind: p.val };
        case EIssueAppPropertyKind.fdObj:
            validateScalar(p.val, "fd-obj");
            return { kind: EIssueAppPropertyKind.fdObj, obj: p.val };
        default:
            throw new Error(`fileIssueAppMd: неизвестное свойство OBJECT "[${p.kind}:: ...]"`);
    }
}

function serializeObjectProperty(p: TObjectProperty): TCoreMdProperty {
    switch (p.kind) {
        case EIssueAppPropertyKind.fdObjAction: {
            if (!Object.values(EIssueObjAction).includes(p.action as EIssueObjAction)) {
                throw new Error(`fileIssueAppMd: неизвестный fd-obj-action "${p.action}"`);
            }
            return { kind: p.kind, val: p.action };
        }
        case EIssueAppPropertyKind.fdObjKind:
            validateScalar(p.objKind, "fd-obj-kind");
            return { kind: p.kind, val: p.objKind };
        case EIssueAppPropertyKind.fdObj:
            validateScalar(p.obj, "fd-obj");
            return { kind: p.kind, val: p.obj };
        default:
            // Симметрия с parseObjectProperty: неизвестный kind на записи — предметная ошибка, а не undefined.
            throw new Error(`fileIssueAppMd: неизвестное свойство OBJECT "[${(p as { kind?: string }).kind}:: ...]"`);
    }
}

function parseObjectProps(propertyList: TCoreMdProperty[]): [TFileIssueAppPropertyObjAction, TFileIssueAppPropertyObjKind, TFileIssueAppPropertyObj] {
    const props = propertyList.map(parseObjectProperty);
    const action = props.filter((p) => p.kind === EIssueAppPropertyKind.fdObjAction) as TFileIssueAppPropertyObjAction[];
    const kind = props.filter((p) => p.kind === EIssueAppPropertyKind.fdObjKind) as TFileIssueAppPropertyObjKind[];
    const obj = props.filter((p) => p.kind === EIssueAppPropertyKind.fdObj) as TFileIssueAppPropertyObj[];
    if (action.length !== 1) throw new Error(`fileIssueAppMd: OBJECT должен иметь ровно один fd-obj-action (получено ${action.length})`);
    if (kind.length !== 1) throw new Error(`fileIssueAppMd: OBJECT должен иметь ровно один fd-obj-kind (получено ${kind.length})`);
    if (obj.length !== 1) throw new Error(`fileIssueAppMd: OBJECT должен иметь ровно один fd-obj (получено ${obj.length})`);
    return [action[0], kind[0], obj[0]];
}

function bodyText(ch: TCoreMdChapter, eol: string): string {
    let text = ch.text ?? "";
    for (const sub of ch.chapterList) {
        text += (text !== "" ? eol : "") + renderChapterAsText(sub, eol);
    }
    return text;
}

function parseObjects(chapters: TCoreMdChapter[], eol: string): [TFileIssueAppObject, ...TFileIssueAppObject[]] {
    if (chapters.length === 0) {
        throw new Error("fileIssueAppMd: ISSUE должен иметь хотя бы один OBJECT");
    }
    const objects: TFileIssueAppObject[] = [];
    for (const item of chapters) {
        const rec = recognizeObjectHeading(item.title);
        if (rec === null) {
            // Известный титул без нумерации (`## ISSUE`) — ошибка формата, не текст.
            recognizeIssueHeading(item.title);
            // Неизвестный L2 внутри ISSUE — часть текста последнего OBJECT (решение №2).
            if (objects.length === 0) {
                throw new Error(`fileIssueAppMd: ISSUE-блок должен начинаться с OBJECT (глава "${item.title}" недопустима до первого OBJECT)`);
            }
            const last = objects[objects.length - 1];
            last.text += (last.text !== "" ? eol : "") + renderChapterAsText(item, eol);
            continue;
        }
        if (item.level !== 2) {
            throw new Error(`fileIssueAppMd: заголовок "${item.title}" — OBJECT допустим только на уровне 2`);
        }
        objects.push({
            idx: rec.idx,
            title: 'OBJECT',
            propList: parseObjectProps(item.propertyList),
            text: bodyText(item, eol),
        });
    }
    return objects as [TFileIssueAppObject, ...TFileIssueAppObject[]];
}

function issueAppParse(source: TCoreMd): TFileIssueApp {
    const eol = source.eol ?? "\n";
    const out: TFileIssueApp = { issueList: [] };
    if (source.eol !== undefined) out.eol = source.eol;
    let startRaw: string | undefined = source.startText;
    for (const ch of source.chapterList) {
        const rec = recognizeIssueHeading(ch.title);
        if (rec === null) {
            const rendered = renderChapterAsText(ch, eol);
            if (out.issueList.length === 0) {
                startRaw = (startRaw !== undefined && startRaw !== "" ? startRaw + eol : "") + rendered;
            } else {
                // Неизвестный L1 после ISSUE — часть текста последнего OBJECT (решение №2).
                const lastIssue = out.issueList[out.issueList.length - 1];
                const lastObj = lastIssue.objectList[lastIssue.objectList.length - 1];
                if (!lastObj) {
                    throw new Error(`fileIssueAppMd: ISSUE-блок не должен иметь текста/главы "${ch.title}" (нет OBJECT для склейки)`);
                }
                assertNoObjectChapter(ch, "глава после ISSUE");
                assertNoMalformedIssueHeadingInChapter(ch);
                lastObj.text += (lastObj.text !== "" ? eol : "") + rendered;
            }
            continue;
        }
        if (ch.level !== 1) {
            throw new Error(`fileIssueAppMd: заголовок "${ch.title}" — ISSUE допустим только на уровне 1`);
        }
        if (trimBody(ch.text ?? "", eol) !== "") {
            throw new Error(`fileIssueAppMd: ISSUE "${ch.title}" не должен иметь текст (только список OBJECT)`);
        }
        out.issueList.push({
            idx: rec.idx,
            title: 'ISSUE',
            propList: parseIssueProps(ch.propertyList),
            objectList: parseObjects(ch.chapterList, eol),
        });
    }
    const startTrimmed = startRaw !== undefined ? trimBody(startRaw, eol) : undefined;
    if (startTrimmed !== undefined && startTrimmed !== "") out.startText = startTrimmed;
    if (out.startText !== undefined) {
        assertNoIssueHeading(out.startText, eol, "преамбула", 3);
        assertNoObjectHeading(out.startText, eol, "преамбула");
    }
    for (const b of out.issueList) {
        for (const o of b.objectList) o.text = trimBody(o.text, eol);
    }
    return out;
}

function objectHeading(idx: { i1: number }): string {
    return `OBJECT ${assertPositiveIndex([idx.i1], "индекс OBJECT")[0]}`;
}

function serializeObject(obj: TFileIssueAppObject, allowLevel1: boolean, closeEol: boolean, eol: string): TCoreMdChapter {
    const chapter: TCoreMdChapter = {
        level: 2,
        title: objectHeading(obj.idx),
        propertyList: obj.propList.map(serializeObjectProperty),
        chapterList: [],
    };
    assertObjectProps(obj.propList, "OBJECT");
    assertEolCompatible(obj.text, eol, "тело OBJECT");
    const body = trimBody(obj.text, eol);
    if (body !== "") {
        // L2 в теле допустим (вернётся через склейку в текст OBJECT); L1 — только в
        // последнем OBJECT своего ISSUE (иначе заголовок уровня 1 увёл бы следующие OBJECT).
        validateText(body, eol, allowLevel1 ? 1 : 2, "тело OBJECT");
        assertNoIssueHeading(body, eol, "тело OBJECT", 2);
        assertNoMalformedIssueHeading(body, eol, "тело OBJECT");
        assertNoObjectHeading(body, eol, "тело OBJECT");
    }
    chapter.text = eol + body + eol + (closeEol ? eol : "");
    return chapter;
}

function serializeIssue(issue: TFileIssueAppIssue, isLastIssue: boolean, eol: string): TCoreMdChapter {
    if (issue.objectList.length === 0) {
        throw new Error(`fileIssueAppMd: ISSUE "${issueHeading(issue.idx)}" без OBJECT`);
    }
    const chapter: TCoreMdChapter = {
        level: 1,
        title: issueHeading(issue.idx),
        propertyList: issue.propList.map(serializeCommonProperty),
        chapterList: [],
    };
    assertIssueProps(issue.propList, "ISSUE");
    chapter.text = "";
    const last = issue.objectList.length - 1;
    chapter.chapterList = issue.objectList.map((o, j) => serializeObject(o, j === last, isLastIssue && j === last, eol));
    return chapter;
}

function issueAppSerialize(app: TFileIssueApp): TCoreMd {
    const eol = app.eol ?? "\n";
    const out: TCoreMd = { chapterList: [] };
    if (app.eol !== undefined) out.eol = app.eol;
    if (app.startText !== undefined) {
        assertEolCompatible(app.startText, eol, "преамбула");
        const start = trimBody(app.startText, eol);
        if (start !== "") {
            validateText(start, eol, 1, "преамбула");
            assertNoIssueHeading(start, eol, "преамбула", 3);
            assertNoObjectHeading(start, eol, "преамбула");
            out.startText = start + eol;
        }
    }
    const last = app.issueList.length - 1;
    app.issueList.forEach((iss, i) => out.chapterList.push(serializeIssue(iss, i === last, eol)));
    return out;
}
