import { describe, expect, it } from 'vitest';
import { coreMdParse, coreMdSerialize } from '../src/coreMd.js';

describe('coreMdParse', () => {
  it('пустой текст', () => {
    expect(coreMdParse('')).toEqual({ chapterList: [] });
  });

  it('только преамбула', () => {
    expect(coreMdParse('вводный текст\nещё строка')).toEqual({
      startText: 'вводный текст\nещё строка',
      chapterList: [],
    });
  });

  it('глава + свойства + текст', () => {
    const md = '# ISSUE 1\n[fd-from:: AI.WRITER]\n[fd-to:: AI.ANALYST]\n\nтело раздела';
    expect(coreMdParse(md)).toEqual({
      chapterList: [
        {
          level: 1,
          title: 'ISSUE 1',
          propertyList: [
            { kind: 'fd-from', val: 'AI.WRITER' },
            { kind: 'fd-to', val: 'AI.ANALYST' },
          ],
          chapterList: [],
          text: 'тело раздела',
        },
      ],
    });
  });

  it('вложенность', () => {
    const md = '# A 1\n\n## B 1\n\n### C 1';
    const parsed = coreMdParse(md);
    expect(parsed.chapterList).toHaveLength(1);
    expect(parsed.chapterList[0].title).toBe('A 1');
    expect(parsed.chapterList[0].chapterList).toHaveLength(1);
    expect(parsed.chapterList[0].chapterList[0].title).toBe('B 1');
    expect(parsed.chapterList[0].chapterList[0].chapterList[0].title).toBe('C 1');
  });

  it('сиротский уровень 3 сохраняет свой level', () => {
    const md = '# A 1\n\n### C 1';
    const parsed = coreMdParse(md);
    expect(parsed.chapterList[0].chapterList[0]).toMatchObject({ level: 3, title: 'C 1' });
  });

  it('заголовок и свойство внутри fence не разбираются', () => {
    const md = '# A 1\n\n~~~\n# не глава\n[fd:: не свойство]\n~~~';
    const parsed = coreMdParse(md);
    expect(parsed.chapterList).toHaveLength(1);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(parsed.chapterList[0].text).toBe('~~~\n# не глава\n[fd:: не свойство]\n~~~');
  });

  it('поле в теле остаётся сырым в text, не в propertyList', () => {
    const md = '# A 1\n\nпроза [fd-reply:: [[b#D 1]]] дальше';
    const parsed = coreMdParse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(parsed.chapterList[0].text).toBe('проза [fd-reply:: [[b#D 1]]] дальше');
  });

  it('несколько полей в одной строке свойств', () => {
    const md = '# A 1\n[fd-from:: AI.CODER] [fd-to:: AI.ANALYST]';
    const parsed = coreMdParse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([
      { kind: 'fd-from', val: 'AI.CODER' },
      { kind: 'fd-to', val: 'AI.ANALYST' },
    ]);
  });

  it('[[link]] без :: — не свойство, а текст', () => {
    const md = '# A 1\n\n[[b#D 1]]';
    const parsed = coreMdParse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(parsed.chapterList[0].text).toBe('[[b#D 1]]');
  });

  it('уровень заголовка больше 3', () => {
    const parsed = coreMdParse('#### A 1');
    expect(parsed.chapterList[0]).toMatchObject({ level: 4, title: 'A 1' });
  });
});

describe('coreMdSerialize', () => {
  it('round-trip канонического документа', () => {
    const md = [
      '# ISSUE 1',
      '[fd-from:: AI.WRITER]',
      '[fd-to:: AI.ANALYST]',
      '',
      'тело раздела',
      '',
      '## Подраздел',
      '',
      'под-тело',
    ].join('\n');
    expect(coreMdSerialize(coreMdParse(md))).toBe(md);
  });

  it('преамбула + глава', () => {
    const md = 'вступление\n\n# A 1\n\nтело';
    expect(coreMdSerialize(coreMdParse(md))).toBe(md);
  });

  it('глава без тела и без свойств', () => {
    expect(coreMdSerialize(coreMdParse('# A 1'))).toBe('# A 1');
  });

  it('serialize идемпотентен', () => {
    const md = 'вступление\n\n# A 1\n\nтело';
    const once = coreMdSerialize(coreMdParse(md));
    expect(coreMdSerialize(coreMdParse(once))).toBe(once);
  });
});
