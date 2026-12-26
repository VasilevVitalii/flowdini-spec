import type { TCoreMd, TCoreMdChapter } from "./coreMd.js";
import { assertEolCompatible, renderChapterAsText, trimBody, validateText } from "./coreMd.js";
import {
    assertIssueProps,
    assertNoIssueHeading,
    assertNoMalformedIssueHeading,
    assertNoMalformedIssueHeadingInChapter,
    issueHeading,
    parseIssueProps,
    recognizeIssueHeading,
    serializeCommonProperty,
    type TIssueProps,
} from "./commonMd.js";

/**
 * Нотация `issue-dom.md` (бизТЗ): последовательность версий `# ISSUE N` со
 * свободным телом (текст + любые `## Секции`). Актуальная версия — ПОСЛЕДНИЙ
 * блок `# ISSUE N` (консистентность нумерации обеспечивает `flowdini-engine`).
 * Round-trip нормализованный и идемпотентный (как `coreMd`).
 */

export type TFileIssueDomIssue = {
    idx: { i1: number };
    title: 'ISSUE';
    propList: TIssueProps;
    /** Свободное тело (текст + `## Суть задачи` и т.п.), склеенное в текст. */
    text: string;
};

export type TFileIssueDom = {
    startText?: string;
    issueList: TFileIssueDomIssue[];
    eol?: "\n" | "\r\n";
};

export const fileIssueDomMd = {
    parse: (source: TCoreMd) => issueDomParse(source),
    serialize: (dom: TFileIssueDom) => issueDomSerialize(dom),
};

function bodyText(ch: TCoreMdChapter, eol: string): string {
    let text = ch.text ?? "";
    for (const sub of ch.chapterList) {
        // Известный титул без нумерации (`## ISSUE`) — ошибка формата, не текст.
        recognizeIssueHeading(sub.title);
        text += (text !== "" ? eol : "") + renderChapterAsText(sub, eol);
    }
    return text;
}

function issueDomParse(source: TCoreMd): TFileIssueDom {
    const eol = source.eol ?? "\n";
    const out: TFileIssueDom = { issueList: [] };
    if (source.eol !== undefined) out.eol = source.eol;
    let startRaw: string | undefined = source.startText;
    for (const ch of source.chapterList) {
        const rec = recognizeIssueHeading(ch.title);
        if (rec === null) {
            const rendered = renderChapterAsText(ch, eol);
            if (out.issueList.length === 0) {
                startRaw = (startRaw !== undefined && startRaw !== "" ? startRaw + eol : "") + rendered;
            } else {
                assertNoMalformedIssueHeadingInChapter(ch);
                const last = out.issueList[out.issueList.length - 1];
                last.text += (last.text !== "" ? eol : "") + rendered;
            }
            continue;
        }
        if (ch.level !== 1) {
            throw new Error(`fileIssueDomMd: заголовок "${ch.title}" — ISSUE допустим только на уровне 1`);
        }
        out.issueList.push({
            idx: rec.idx,
            title: 'ISSUE',
            propList: parseIssueProps(ch.propertyList),
            text: bodyText(ch, eol),
        });
    }
    const startTrimmed = startRaw !== undefined ? trimBody(startRaw, eol) : undefined;
    if (startTrimmed !== undefined && startTrimmed !== "") out.startText = startTrimmed;
    if (out.startText !== undefined) assertNoIssueHeading(out.startText, eol, "преамбула", 3);
    for (const b of out.issueList) b.text = trimBody(b.text, eol);
    return out;
}

function serializeIssue(issue: TFileIssueDomIssue, isLast: boolean, eol: string): TCoreMdChapter {
    const chapter: TCoreMdChapter = {
        level: 1,
        title: issueHeading(issue.idx),
        propertyList: issue.propList.map(serializeCommonProperty),
        chapterList: [],
    };
    assertIssueProps(issue.propList, "ISSUE");
    assertEolCompatible(issue.text, eol, "тело ISSUE");
    const body = trimBody(issue.text, eol);
    if (body !== "") {
        validateText(body, eol, 1, "тело ISSUE");
        assertNoIssueHeading(body, eol, "тело ISSUE", 2);
        assertNoMalformedIssueHeading(body, eol, "тело ISSUE");
    }
    chapter.text = eol + body + eol + (isLast ? eol : "");
    return chapter;
}

function issueDomSerialize(dom: TFileIssueDom): TCoreMd {
    const eol = dom.eol ?? "\n";
    const out: TCoreMd = { chapterList: [] };
    if (dom.eol !== undefined) out.eol = dom.eol;
    if (dom.startText !== undefined) {
        assertEolCompatible(dom.startText, eol, "преамбула");
        const start = trimBody(dom.startText, eol);
        if (start !== "") {
            validateText(start, eol, 1, "преамбула");
            assertNoIssueHeading(start, eol, "преамбула", 3);
            out.startText = start + eol;
        }
    }
    const last = dom.issueList.length - 1;
    dom.issueList.forEach((iss, i) => out.chapterList.push(serializeIssue(iss, i === last, eol)));
    return out;
}
