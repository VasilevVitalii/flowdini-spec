import { describe, expect, it } from 'vitest';
import { coreMd } from '../src/coreMd.js';
import { fileIssueDomMd } from '../src/fileIssueDomMd.js';
import { ECommonPropertyKind } from '../src/commonMd.js';
import type { TIssueProps } from '../src/commonMd.js';

const DOM_MD = [
    '# ISSUE 1',
    '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
    '',
    'Остатки по складам',
    '',
    '## Суть задачи',
    'Сформировать отчет по остаткам.',
    '',
    '## Критерий приёмки (DONE):',
    '- Одна строка на склад.',
].join('\n');

const props = (ts: string): TIssueProps => [
    { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date(ts) },
    { kind: ECommonPropertyKind.fdFrom, role: 'AI.ANALYST' },
    { kind: ECommonPropertyKind.fdTo, role: 'AI.CODER' },
];

describe('fileIssueDomMd.parse', () => {
    it('разбирает ISSUE со свободным телом (текст + ## секции склеены)', () => {
        const parsed = fileIssueDomMd.parse(coreMd.parse(DOM_MD));
        expect(parsed.issueList).toHaveLength(1);
        const issue = parsed.issueList[0];
        expect(issue.idx).toEqual({ i1: 1 });
        expect(issue.propList).toEqual(props('2026-12-20T18:23:13Z'));
        expect(issue.text).toContain('Остатки по складам');
        expect(issue.text).toContain('## Суть задачи');
        expect(issue.text).toContain('## Критерий приёмки (DONE):');
    });

    it('не требует фиксированных L2 — любые секции допустимы', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## Как угодно',
            'произвольная секция',
        ].join('\n');
        const parsed = fileIssueDomMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].text).toContain('## Как угодно');
    });

    it('round-trip идемпотентен', () => {
        const once = coreMd.serialize(fileIssueDomMd.serialize(fileIssueDomMd.parse(coreMd.parse(DOM_MD))));
        const twice = coreMd.serialize(fileIssueDomMd.serialize(fileIssueDomMd.parse(coreMd.parse(once))));
        expect(twice).toBe(once);
    });

    it('### ISSUE в преамбуле — текст (L1/L2-only), round-trip идемпотентен', () => {
        const md = [
            '### ISSUE 7',
            'текст преамбулы',
            '',
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            'Остатки по складам',
        ].join('\n');
        const parsed = fileIssueDomMd.parse(coreMd.parse(md));
        expect(parsed.startText).toContain('### ISSUE 7');
        const once = coreMd.serialize(fileIssueDomMd.serialize(parsed));
        expect(once).toContain('### ISSUE 7\nтекст преамбулы');
        const twice = coreMd.serialize(fileIssueDomMd.serialize(fileIssueDomMd.parse(coreMd.parse(once))));
        expect(twice).toBe(once);
    });

    it('две версии ISSUE — граница по L1, актуальная последняя', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            'первая версия',
            '',
            '# ISSUE 2',
            '[fd-createdAt:: 2026-12-21T09:00:00Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            'вторая версия',
        ].join('\n');
        const parsed = fileIssueDomMd.parse(coreMd.parse(md));
        expect(parsed.issueList.map((b) => b.idx.i1)).toEqual([1, 2]);
        expect(parsed.issueList[0].text).toContain('первая версия');
        expect(parsed.issueList[1].text).toContain('вторая версия');
    });

    it('отклоняет лишнее fd-свойство (fd-obj-action — только app)', () => {
        const md = '# ISSUE 1\n[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER][fd-obj-action:: create]';
        expect(() => fileIssueDomMd.parse(coreMd.parse(md))).toThrow(/неизвестное/);
    });

    it('отклоняет известный L2 ISSUE без нумерации в теле', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            'первая версия',
            '',
            '## ISSUE',
            'Текст.',
        ].join('\n');
        expect(() => fileIssueDomMd.parse(coreMd.parse(md))).toThrow(/известный тип без нумерации/);
    });

    it('отклоняет вложенный ## ISSUE без нумерации под неизвестной L1 после ISSUE', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            'первая версия',
            '',
            '# Примечание',
            'заметка',
            '',
            '## ISSUE',
            'Текст.',
        ].join('\n');
        expect(() => fileIssueDomMd.parse(coreMd.parse(md))).toThrow(/известный тип без нумерации/);
    });
});

describe('serialize-валидация (dom)', () => {
    it('dom: отклоняет L1-заголовок внутри тела', () => {
        const dom = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    text: 'текст\n# ISSUE 2\nвнезапный заголовок',
                },
            ],
        };
        expect(() => fileIssueDomMd.serialize(dom)).toThrow(/round-trip/);
    });

    it('dom: отклоняет известный L2 ISSUE без нумерации в теле', () => {
        const dom = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    text: 'первая версия\n## ISSUE\nТекст.',
                },
            ],
        };
        expect(() => fileIssueDomMd.serialize(dom)).toThrow(/известный тип без нумерации/);
    });
});

describe('регрессии ревью (dom, P1)', () => {
    it('сохраняет отступ первой строки тела ISSUE (не trim-ит содержимое)', () => {
        const dom = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    text: '    отступ\n    строка2',
                },
            ],
        };
        const out = coreMd.serialize(fileIssueDomMd.serialize(dom));
        expect(fileIssueDomMd.parse(coreMd.parse(out)).issueList[0].text).toBe('    отступ\n    строка2');
    });

    it('parse отклоняет пустой fd-from (симметрия с serialize)', () => {
        const md = '# ISSUE 1\n[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: ][fd-to:: AI.CODER]';
        expect(() => fileIssueDomMd.parse(coreMd.parse(md))).toThrow(/недопустимая роль/);
    });

    it('L1-заголовок (не ISSUE) в теле ISSUE переживает round-trip', () => {
        const dom = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    text: 'текст\n# Примечание\nхвост',
                },
            ],
        };
        const out = coreMd.serialize(fileIssueDomMd.serialize(dom));
        expect(fileIssueDomMd.parse(coreMd.parse(out)).issueList[0].text).toBe('текст\n# Примечание\nхвост');
    });

    it('известный L2 ISSUE с номером склеивается в тело — round-trip', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            'первая версия',
            '',
            '## ISSUE 7',
            'вложенная ссылка',
        ].join('\n');
        const parsed = fileIssueDomMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].text).toContain('## ISSUE 7');
        const out = coreMd.serialize(fileIssueDomMd.serialize(parsed));
        expect(fileIssueDomMd.parse(coreMd.parse(out)).issueList[0].text).toContain('## ISSUE 7');
    });

    it('serialize отклоняет ISSUE-заголовок в преамбуле', () => {
        const dom = {
            startText: '# ISSUE 7',
            issueList: [{ idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'), text: 'x' }],
        };
        expect(() => fileIssueDomMd.serialize(dom)).toThrow(/ISSUE-заголовок/);
    });

    it('serialize отклоняет ISSUE-заголовок в теле версии', () => {
        const dom = {
            issueList: [
                { idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'), text: 'текст\n# ISSUE 2\nхвост' },
            ],
        };
        expect(() => fileIssueDomMd.serialize(dom)).toThrow(/ISSUE-заголовок/);
    });

    it('serialize отклоняет ISSUE-заголовок уровня 2 в преамбуле', () => {
        const dom = {
            startText: '## ISSUE 7',
            issueList: [{ idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'), text: 'x' }],
        };
        expect(() => fileIssueDomMd.serialize(dom)).toThrow(/ISSUE-заголовок/);
    });

    it('ISSUE-заголовок внутри fence в теле переживает round-trip', () => {
        const dom = {
            issueList: [
                { idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'), text: 'Суть:\n\n~~~\n# ISSUE 2\n~~~' },
            ],
        };
        const out = coreMd.serialize(fileIssueDomMd.serialize(dom));
        expect(fileIssueDomMd.parse(coreMd.parse(out)).issueList[0].text).toContain('# ISSUE 2');
    });

    it('serialize отклоняет чужой EOL в теле (\\n при \\r\\n)', () => {
        const dom = {
            eol: '\r\n' as const,
            issueList: [
                { idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'), text: 'строка1\nстрока2' },
            ],
        };
        expect(() => fileIssueDomMd.serialize(dom)).toThrow(/EOL/);
    });

    it('parse отклоняет ISSUE-заголовок, вложенный в L1 в преамбуле', () => {
        const md = [
            '# Введение',
            '## ISSUE 7',
            'текст',
            '',
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            'тело',
        ].join('\n');
        expect(() => fileIssueDomMd.parse(coreMd.parse(md))).toThrow(/ISSUE-заголовок/);
    });

    it('serialize отклоняет ISSUE без fd-to (комплект на записи)', () => {
        const dom = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z').slice(0, 2) as never,
                    text: 'x',
                },
            ],
        };
        expect(() => fileIssueDomMd.serialize(dom)).toThrow(/ровно один fd-to/);
    });
});
