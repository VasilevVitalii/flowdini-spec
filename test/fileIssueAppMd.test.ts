import { describe, expect, it } from 'vitest';
import { coreMd } from '../src/coreMd.js';
import { fileIssueAppMd, EIssueObjAction, EIssueAppPropertyKind } from '../src/fileIssueAppMd.js';
import { ECommonPropertyKind } from '../src/commonMd.js';
import type {
    TCommonPropertyCreatedAt,
    TCommonPropertyFrom,
    TCommonPropertyTo,
    TIssueProps,
} from '../src/commonMd.js';
import type {
    TFileIssueApp,
    TFileIssueAppPropertyObjAction,
    TFileIssueAppPropertyObjKind,
    TFileIssueAppPropertyObj,
} from '../src/fileIssueAppMd.js';

const APP_MD = [
    '# ISSUE 1',
    '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
    '',
    '## OBJECT 1',
    '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: Production.vStockByWarehouse]',
    '',
    '### Назначение',
    'Представление-отчет «Остатки по складам».',
    '',
    '### Проверка',
    '- SELECT * FROM Production.vStockByWarehouse;',
].join('\n');

const props = (ts: string): TIssueProps => [
    { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date(ts) },
    { kind: ECommonPropertyKind.fdFrom, role: 'AI.ANALYST' },
    { kind: ECommonPropertyKind.fdTo, role: 'AI.CODER' },
];

const objProps = (action: EIssueObjAction): [TFileIssueAppPropertyObjAction, TFileIssueAppPropertyObjKind, TFileIssueAppPropertyObj] => [
    { kind: EIssueAppPropertyKind.fdObjAction, action },
    { kind: EIssueAppPropertyKind.fdObjKind, objKind: 'view' },
    { kind: EIssueAppPropertyKind.fdObj, obj: 'Production.vStockByWarehouse' },
];

describe('fileIssueAppMd.parse', () => {
    it('разбирает ISSUE + OBJECT с полями и непрозрачным телом', () => {
        const parsed = fileIssueAppMd.parse(coreMd.parse(APP_MD));
        expect(parsed.issueList).toHaveLength(1);
        const issue = parsed.issueList[0];
        expect(issue.idx).toEqual({ i1: 1 });
        expect(issue.title).toBe('ISSUE');
        expect(issue.propList).toEqual(props('2026-12-20T18:23:13Z'));
        expect(issue.objectList).toHaveLength(1);
        const obj = issue.objectList[0];
        expect(obj.idx).toEqual({ i1: 1 });
        expect(obj.propList).toEqual(objProps(EIssueObjAction.create));
        expect(obj.text).toContain('### Назначение');
        expect(obj.text).toContain('Представление-отчет «Остатки по складам».');
        expect(obj.text).toContain('### Проверка');
    });

    it('ISSUE без OBJECT отклоняется', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/хотя бы один OBJECT/);
    });

    it('не путает ### внутри OBJECT с границей версии ISSUE', () => {
        const parsed = fileIssueAppMd.parse(coreMd.parse(APP_MD));
        const issue = parsed.issueList[0];
        expect(issue.objectList).toHaveLength(1); // ### не стали OBJECT
        expect(issue.objectList[0].text).toContain('### Проверка');
    });

    it('round-trip идемпотентен', () => {
        const once = coreMd.serialize(fileIssueAppMd.serialize(fileIssueAppMd.parse(coreMd.parse(APP_MD))));
        const twice = coreMd.serialize(fileIssueAppMd.serialize(fileIssueAppMd.parse(coreMd.parse(once))));
        expect(twice).toBe(once);
        // структура после round-trip та же
        expect(fileIssueAppMd.parse(coreMd.parse(once)).issueList).toHaveLength(1);
    });

    it('### ISSUE в преамбуле — текст (L1/L2-only), round-trip идемпотентен', () => {
        const md = [
            '### ISSUE 7',
            'текст преамбулы',
            '',
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '### Назначение',
            'текст объекта',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.startText).toContain('### ISSUE 7');
        const once = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(once).toContain('### ISSUE 7\nтекст преамбулы');
        const twice = coreMd.serialize(fileIssueAppMd.serialize(fileIssueAppMd.parse(coreMd.parse(once))));
        expect(twice).toBe(once);
    });

    it('две версии ISSUE — обе читаются, актуальная последняя', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '### Назначение',
            'версия 1',
            '',
            '# ISSUE 2',
            '[fd-createdAt:: 2026-12-21T09:00:00Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: edit][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '### Назначение',
            'версия 2',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList.map((b) => b.idx.i1)).toEqual([1, 2]);
        expect(parsed.issueList[1].objectList[0].propList[0].action).toBe(EIssueObjAction.edit);
        expect(parsed.issueList[parsed.issueList.length - 1].idx.i1).toBe(2);
    });

    it('сохраняет порядок свойств в каноническом виде (свойства в произвольном порядке на входе)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-to:: AI.CODER][fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST]',
            '',
            '## OBJECT 1',
            '[fd-obj:: dbo.v1][fd-obj-action:: create][fd-obj-kind:: view]',
            '',
            '### Назначение',
            'текст',
        ].join('\n');
        const out = coreMd.serialize(fileIssueAppMd.serialize(fileIssueAppMd.parse(coreMd.parse(md))));
        expect(out).toContain('[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]');
        expect(out).toContain('[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]');
    });

    it('отклоняет лишнее свойство на ISSUE (fd-stage — только для chat.md)', () => {
        const md = '# ISSUE 1\n[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER][fd-stage:: x]';
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/неизвестное/);
    });

    it('отклоняет ISSUE без fd-from', () => {
        const md = '# ISSUE 1\n[fd-createdAt:: 2026-12-20T18:23:13Z][fd-to:: AI.CODER]';
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/fd-from/);
    });

    it('отклоняет OBJECT без fd-obj', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view]',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/fd-obj/);
    });

    it('отклоняет неизвестный fd-obj-action', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: drop][fd-obj-kind:: view][fd-obj:: dbo.v1]',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/fd-obj-action/);
    });

    it('отклоняет ISSUE с текстом (app = только список OBJECT)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            'проза на уровне ISSUE',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/не должен иметь текст/);
    });

    it('отклоняет неизвестный L2 до первого OBJECT (некуда склеить)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## Прочее',
            'текст',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/должен начинаться с OBJECT/);
    });

    it('OBJECT на уровне 3 — текст (ISSUE без L2 OBJECT отклоняется)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '### OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/не должен иметь текст/);
    });

    it('отклоняет заголовок ISSUE без номера', () => {
        expect(() => fileIssueAppMd.parse(coreMd.parse('# ISSUE'))).toThrow(/без нумерации/);
    });

    it('отклоняет известный L2 ISSUE без нумерации внутри OBJECT', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '## ISSUE',
            'Текст.',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/известный тип без нумерации/);
    });

    it('отклоняет вложенный ## ISSUE без нумерации под неизвестной L1 после ISSUE', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '# Примечание',
            'заметка',
            '',
            '## ISSUE',
            'Текст.',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/известный тип без нумерации/);
    });
});

describe('serialize-валидация (app)', () => {
    it('app: отклоняет OBJECT-заголовок (L2) внутри тела OBJECT', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    objectList: [
                        {
                            idx: { i1: 1 },
                            title: 'OBJECT' as const,
                            propList: objProps(EIssueObjAction.create),
                            text: '### Назначение\nтекст\n## OBJECT 2\nвнезапный заголовок',
                        },
                    ],
                },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/OBJECT-заголовок/);
    });

    it('app: отклоняет известный L2 ISSUE без нумерации в теле OBJECT', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    objectList: [
                        {
                            idx: { i1: 1 },
                            title: 'OBJECT' as const,
                            propList: objProps(EIssueObjAction.create),
                            text: '### Назначение\nтекст\n## ISSUE\nТекст.',
                        },
                    ],
                },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/известный тип без нумерации/);
    });

    it('app: не-OBJECT L2 внутри тела OBJECT переживает round-trip', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    objectList: [
                        {
                            idx: { i1: 1 },
                            title: 'OBJECT' as const,
                            propList: objProps(EIssueObjAction.create),
                            text: '### Назначение\nтекст\n## Примечание\nзаметка',
                        },
                    ],
                },
            ],
        };
        const md = coreMd.serialize(fileIssueAppMd.serialize(app));
        const re = fileIssueAppMd.parse(coreMd.parse(md));
        expect(re.issueList[0].objectList[0].text).toContain('## Примечание');
    });
});

describe('регрессии ревью (app, P1)', () => {
    it('допускает сбалансированные скобки в fd-obj ([dbo].[v1]) — round-trip', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: [dbo].[v1]]',
            '',
            '### Назначение',
            'текст',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].objectList[0].propList[2]).toEqual({ kind: EIssueAppPropertyKind.fdObj, obj: '[dbo].[v1]' });
        const out = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList[0].objectList[0].propList[2].obj).toBe('[dbo].[v1]');
    });

    it('parse отклоняет пустой fd-obj (симметрия с serialize)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: ]',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/недопустимое значение/);
    });

    it('сохраняет отступ первой строки тела OBJECT', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    objectList: [
                        {
                            idx: { i1: 1 },
                            title: 'OBJECT' as const,
                            propList: objProps(EIssueObjAction.create),
                            text: '    indented code\n    line2',
                        },
                    ],
                },
            ],
        };
        const out = coreMd.serialize(fileIssueAppMd.serialize(app));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList[0].objectList[0].text).toBe('    indented code\n    line2');
    });

    it('тело OBJECT ниже L2 хранится как есть ([k:: v] под ### не разбирается)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '### Назначение',
            '[a::x] [b::y]',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].objectList[0].text).toBe('### Назначение\n[a::x] [b::y]');
        const out = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList[0].objectList[0].text).toBe('### Назначение\n[a::x] [b::y]');
    });

    it('serialize отклоняет ISSUE-заголовок в преамбуле', () => {
        const app: TFileIssueApp = {
            startText: '# ISSUE 7',
            issueList: [{ idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'), objectList: [] as never }],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/ISSUE-заголовок/);
    });

    it('serialize отклоняет ISSUE-заголовок уровня 2 в преамбуле', () => {
        const app: TFileIssueApp = {
            startText: '## ISSUE 7',
            issueList: [{ idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'), objectList: [] as never }],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/ISSUE-заголовок/);
    });

    it('ISSUE-заголовок внутри fence в преамбуле переживает round-trip', () => {
        const app: TFileIssueApp = {
            startText: '~~~\n# ISSUE 2\n~~~',
            issueList: [{
                idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'),
                objectList: [{ idx: { i1: 1 }, title: 'OBJECT' as const, propList: objProps(EIssueObjAction.create), text: '' }],
            }],
        };
        const out = coreMd.serialize(fileIssueAppMd.serialize(app));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).startText).toContain('# ISSUE 2');
    });

    it('неизвестный L2 после OBJECT склеивается в текст OBJECT — round-trip', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '### Назначение',
            'текст',
            '',
            '## Примечание',
            'заметка',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].objectList[0].text).toContain('## Примечание');
        const out = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList[0].objectList[0].text).toContain('## Примечание');
    });

    it('известный L2 ISSUE с номером склеивается в текст OBJECT — round-trip', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '### Назначение',
            'текст',
            '',
            '## ISSUE 3',
            'вложенная ссылка',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].objectList[0].text).toContain('## ISSUE 3');
        const out = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList[0].objectList[0].text).toContain('## ISSUE 3');
    });

    it('неизвестный L1 после ISSUE склеивается в текст последнего OBJECT — round-trip', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            '### Назначение',
            'текст',
            '',
            '# Примечание',
            'заметка',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].objectList[0].text).toContain('# Примечание');
        const out = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList[0].objectList[0].text).toContain('# Примечание');
    });

    it('serialize отклоняет невалидный fd-obj-action', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    objectList: [
                        {
                            idx: { i1: 1 },
                            title: 'OBJECT' as const,
                            propList: [
                                { kind: EIssueAppPropertyKind.fdObjAction, action: 'bogus' as EIssueObjAction },
                                { kind: EIssueAppPropertyKind.fdObjKind, objKind: 'view' },
                                { kind: EIssueAppPropertyKind.fdObj, obj: 'dbo.v1' },
                            ] as never,
                            text: '',
                        },
                    ],
                },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/неизвестный fd-obj-action/);
    });

    it('serialize отклоняет ISSUE-заголовок (L1) в теле последнего OBJECT', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    objectList: [
                        {
                            idx: { i1: 1 },
                            title: 'OBJECT' as const,
                            propList: objProps(EIssueObjAction.create),
                            text: 'текст\n\n# ISSUE 2\nновая версия?',
                        },
                    ],
                },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/ISSUE-заголовок/);
    });

    it('parse отклоняет OBJECT, вложенный в неизвестный L1 после ISSUE (иначе объект потеряется)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            'текст',
            '',
            '# Примечание',
            'заметка',
            '## OBJECT 2',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v2]',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/объект потеряется/);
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
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/ISSUE-заголовок/);
    });

    it('parse отклоняет OBJECT-заголовок без ISSUE (пустое ТЗ)', () => {
        const md = [
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
        ].join('\n');
        expect(() => fileIssueAppMd.parse(coreMd.parse(md))).toThrow(/OBJECT-заголовок/);
    });

    it('round-trip: L1 после первого ISSUE (не последнего) сохраняется', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            'текст',
            '',
            '# Примечание',
            'заметка',
            '',
            '# ISSUE 2',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v2]',
            '',
            'текст2',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList).toHaveLength(2);
        expect(parsed.issueList[0].objectList[0].text).toContain('# Примечание');
        const out = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList).toHaveLength(2);
    });

    it('L3 OBJECT в склеиваемой главе — текст (round-trip)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            'текст',
            '',
            '# Примечание',
            '### OBJECT 2',
            'вложенный текст',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].objectList[0].text).toContain('### OBJECT 2');
        const out = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList[0].objectList[0].text).toContain('### OBJECT 2');
    });

    it('L1 OBJECT после ISSUE — текст (round-trip)', () => {
        const md = [
            '# ISSUE 1',
            '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
            '',
            '## OBJECT 1',
            '[fd-obj-action:: create][fd-obj-kind:: view][fd-obj:: dbo.v1]',
            '',
            'текст',
            '',
            '# OBJECT 2',
            'это текст-заголовок',
        ].join('\n');
        const parsed = fileIssueAppMd.parse(coreMd.parse(md));
        expect(parsed.issueList[0].objectList[0].text).toContain('# OBJECT 2');
        const out = coreMd.serialize(fileIssueAppMd.serialize(parsed));
        expect(fileIssueAppMd.parse(coreMd.parse(out)).issueList[0].objectList[0].text).toContain('# OBJECT 2');
    });

    it('serialize отклоняет ISSUE без fd-to (комплект на записи)', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z').slice(0, 2) as never,
                    objectList: [
                        { idx: { i1: 1 }, title: 'OBJECT' as const, propList: objProps(EIssueObjAction.create), text: 'x' },
                    ],
                },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/ровно один fd-to/);
    });

    it('serialize отклоняет OBJECT без fd-obj (комплект на записи)', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    objectList: [
                        { idx: { i1: 1 }, title: 'OBJECT' as const, propList: objProps(EIssueObjAction.create).slice(0, 2) as never, text: 'x' },
                    ],
                },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/ровно один fd-obj/);
    });

    it('serialize отклоняет ISSUE с неизвестным общим свойством (не undefined)', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: [...props('2026-12-20T18:23:13Z'), { kind: 'fd-bogus' }] as never,
                    objectList: [
                        { idx: { i1: 1 }, title: 'OBJECT' as const, propList: objProps(EIssueObjAction.create), text: '' },
                    ],
                },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/неизвестное общее свойство/);
    });

    it('serialize отклоняет ISSUE без OBJECT', () => {
        const app: TFileIssueApp = {
            issueList: [
                { idx: { i1: 1 }, title: 'ISSUE' as const, propList: props('2026-12-20T18:23:13Z'), objectList: [] as never },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/без OBJECT/);
    });

    it('serialize отклоняет OBJECT с неизвестным свойством (не undefined)', () => {
        const app: TFileIssueApp = {
            issueList: [
                {
                    idx: { i1: 1 },
                    title: 'ISSUE' as const,
                    propList: props('2026-12-20T18:23:13Z'),
                    objectList: [
                        { idx: { i1: 1 }, title: 'OBJECT' as const, propList: [...objProps(EIssueObjAction.create), { kind: 'fd-bogus' }] as never, text: 'x' },
                    ],
                },
            ],
        };
        expect(() => fileIssueAppMd.serialize(app)).toThrow(/неизвестное свойство OBJECT/);
    });
});
