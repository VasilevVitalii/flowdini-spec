import { describe, expect, it } from 'vitest';
import { coreMd } from '../src/coreMd.js';

describe('coreMdParse', () => {
  it('пустой текст', () => {
    expect(coreMd.parse('')).toEqual({ chapterList: [] });
  });

  it('только преамбула', () => {
    expect(coreMd.parse('вводный текст\nещё строка')).toEqual({
      startText: 'вводный текст\nещё строка',
      chapterList: [],
    });
  });

  it('глава + свойства + текст', () => {
    const md = '# ISSUE 1\n[fd-from:: AI.WRITER]\n[fd-to:: AI.ANALYST]\n\nтело раздела';
    expect(coreMd.parse(md)).toEqual({
      chapterList: [
        {
          level: 1,
          title: 'ISSUE 1',
          propertyList: [
            { kind: 'fd-from', val: 'AI.WRITER' },
            { kind: 'fd-to', val: 'AI.ANALYST' },
          ],
          chapterList: [],
          text: '\nтело раздела',
        },
      ],
    });
  });

  it('вложенность: ниже L2 — текст', () => {
    const md = '# A 1\n\n## B 1\n\n### C 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList).toHaveLength(1);
    expect(parsed.chapterList[0].title).toBe('A 1');
    expect(parsed.chapterList[0].chapterList).toHaveLength(1);
    expect(parsed.chapterList[0].chapterList[0].title).toBe('B 1');
    expect(parsed.chapterList[0].chapterList[0].chapterList).toHaveLength(0);
    expect(parsed.chapterList[0].chapterList[0].text).toBe('\n### C 1');
  });

  it('уровень 3 ниже L2 — текст, не глава', () => {
    const md = '# A 1\n\n### C 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].chapterList).toHaveLength(0);
    expect(parsed.chapterList[0].text).toBe('\n### C 1');
  });

  it('заголовок и свойство внутри fence не разбираются', () => {
    const md = '# A 1\n\n~~~\n# не глава\n[fd:: не свойство]\n~~~';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList).toHaveLength(1);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(parsed.chapterList[0].text).toBe('\n~~~\n# не глава\n[fd:: не свойство]\n~~~');
  });

  it('поле в теле остаётся сырым в text, не в propertyList', () => {
    const md = '# A 1\n\nпроза [fd-reply:: [[b#D 1]]] дальше';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(parsed.chapterList[0].text).toBe('\nпроза [fd-reply:: [[b#D 1]]] дальше');
  });

  it('несколько полей в одной строке свойств', () => {
    const md = '# A 1\n[fd-from:: AI.CODER] [fd-to:: AI.ANALYST]';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([
      { kind: 'fd-from', val: 'AI.CODER' },
      { kind: 'fd-to', val: 'AI.ANALYST' },
    ]);
  });

  it('[[link]] без :: — не свойство, а текст', () => {
    const md = '# A 1\n\n[[b#D 1]]';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(parsed.chapterList[0].text).toBe('\n[[b#D 1]]');
  });

  it('незакрытая скобка в свойстве (:: внутри) — ошибка, не молчаливый текст', () => {
    expect(() => coreMd.parse('# A 1\n[fd-reply:: [[b#D 1]')).toThrow(/незакрытая скобка в свойстве/);
  });

  it('незакрытая скобка без :: — обычный текст, не ошибка', () => {
    const parsed = coreMd.parse('# A 1\n\n[foo bar');
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(parsed.chapterList[0].text).toBe('\n[foo bar');
  });

  it('лишний символ после валидного свойства — ошибка, не молчаливый текст', () => {
    expect(() => coreMd.parse('# A 1\n[fd-reply:: [[#QUESTION 2.1]]]]')).toThrow(/лишний символ после свойства/);
  });

  it('хвост-текст после валидного свойства — ошибка, не молчаливый текст', () => {
    expect(() => coreMd.parse('# A 1\n[fd-to:: AI.CODER] текст')).toThrow(/лишний символ после свойства/);
  });

  it('[[link]] без :: после валидного свойства — ошибка', () => {
    expect(() => coreMd.parse('# A 1\n[fd-to:: AI.CODER] [[b#D 1]]')).toThrow(/не-свойство после свойства/);
  });

  it('валидное свойство со вложенным [[link]] в значении — ок (контроль)', () => {
    const parsed = coreMd.parse('# A 1\n[fd-reply:: [[#QUESTION 2.1]]]');
    expect(parsed.chapterList[0].propertyList).toEqual([{ kind: 'fd-reply', val: '[[#QUESTION 2.1]]' }]);
  });

  it('уровень 3+ без L1/L2 — преамбула (текст)', () => {
    const parsed = coreMd.parse('#### A 1');
    expect(parsed.chapterList).toHaveLength(0);
    expect(parsed.startText).toBe('#### A 1');
  });
});

describe('coreMdSerialize', () => {
  it('round-trip канонического документа', () => {
    const md = [
      '# ISSUE 1',
      '[fd-from:: AI.WRITER][fd-to:: AI.ANALYST]',
      '',
      'тело раздела',
      '',
      '## Подраздел',
      '',
      'под-тело',
    ].join('\n');
    expect(coreMd.serialize(coreMd.parse(md))).toBe(md);
  });

  it('преамбула + глава', () => {
    const md = 'вступление\n\n# A 1\n\nтело';
    expect(coreMd.serialize(coreMd.parse(md))).toBe(md);
  });

  it('глава без тела и без свойств', () => {
    expect(coreMd.serialize(coreMd.parse('# A 1'))).toBe('# A 1');
  });

  it('serialize идемпотентен', () => {
    const md = 'вступление\n\n# A 1\n\nтело';
    const once = coreMd.serialize(coreMd.parse(md));
    expect(coreMd.serialize(coreMd.parse(once))).toBe(once);
  });
});

describe('coreMd round-trip: канонический ввод сохраняется дословно', () => {
  it('сохраняет финальный перевод строки', () => {
    const md = '# A 1\nтело\n';
    expect(coreMd.serialize(coreMd.parse(md))).toBe(md);
  });

  it('сохраняет отсутствие финального перевода строки', () => {
    const md = '# A 1\nтело';
    expect(coreMd.serialize(coreMd.parse(md))).toBe(md);
  });

  it('сохраняет CRLF', () => {
    const md = '# A 1\r\n\r\nтело\r\n';
    expect(coreMd.serialize(coreMd.parse(md))).toBe(md);
  });

  it('не съедает закрывающие решётки заголовка', () => {
    const md = '# A # #\n\nтело';
    expect(coreMd.serialize(coreMd.parse(md))).toBe(md);
  });

  it('сохраняет двойные пустые строки между главами', () => {
    const md = '# A 1\n\n\n# B 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].text).toBe('\n');
    expect(coreMd.serialize(parsed)).toBe(md);
  });

  it('одна пустая строка между главами — text = "" (не undefined)', () => {
    const md = '# A 1\n\n# B 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].text).toBe('');
    expect(coreMd.serialize(parsed)).toBe(md);
  });

  it('заголовок без текста (одна решётка)', () => {
    const md = '#\n';
    expect(coreMd.serialize(coreMd.parse(md))).toBe(md);
  });
});

describe('coreMd round-trip: нормализация оформления (намеренная)', () => {
  it('убирает ведущие пробелы и таб заголовка', () => {
    expect(coreMd.serialize(coreMd.parse('  #\tA 1'))).toBe('# A 1');
  });

  it('убирает пробелы по краям значения свойства', () => {
    expect(coreMd.serialize(coreMd.parse('# H\n[a::  x  ]'))).toBe('# H\n[a:: x]');
  });

  it('сводит несколько свойств в одну строку (слитно)', () => {
    expect(coreMd.serialize(coreMd.parse('# H\n[a:: x] [b:: y]'))).toBe('# H\n[a:: x][b:: y]');
  });

  it('отбрасывает одну ведущую пустую строку преамбулы', () => {
    expect(coreMd.serialize(coreMd.parse('\n# A'))).toBe('# A');
  });

  it('нормализованный вывод — неподвижная точка', () => {
    const dirty = '  #\tA\n[a::  x  ] [b:: y]';
    const once = coreMd.serialize(coreMd.parse(dirty));
    expect(coreMd.serialize(coreMd.parse(once))).toBe(once);
  });
});

describe('coreMd регрессии ревью (P1/P2)', () => {
  it('снимает UTF-8 BOM перед первым заголовком', () => {
    expect(coreMd.parse('\uFEFF# A 1\nтело').chapterList[0].title).toBe('A 1');
  });

  it('отклоняет смешанный EOL (CRLF + голый LF)', () => {
    expect(() => coreMd.parse('# A 1\r\n\r\nтело\nещё')).toThrow(/смешанный EOL/);
  });

  it('отклоняет одиночный CR (Mac Classic) как EOL', () => {
    expect(() => coreMd.parse('# A 1\rтело')).toThrow(/Mac Classic/);
  });

  it('однострочный ```SELECT 1``` не открывает fence — следующий заголовок распознаётся', () => {
    const parsed = coreMd.parse('# A 1\n\n```SELECT 1```\n\n# B 1');
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1', 'B 1']);
  });

  it('однострочный ~~~x~~~ открывает tilde-fence (тильда в info string допустима)', () => {
    const parsed = coreMd.parse('# A 1\n\n~~~x~~~\nкод\n~~~\n\n# B 1');
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1', 'B 1']);
  });

  it('незакрытый fence отклоняется', () => {
    expect(() => coreMd.parse('# A 1\n\n~~~код')).toThrow(/незакрытый fence/);
  });

  it('свойство под L3 (###) не разбирается — остаётся текстом', () => {
    const parsed = coreMd.parse('# A 1\n\n### B\n[a::x] [b::y]');
    const a = parsed.chapterList[0];
    expect(a.chapterList).toHaveLength(0);
    expect(a.propertyList).toEqual([]);
    expect(a.text).toBe('\n### B\n[a::x] [b::y]');
  });

  it('свойства разбираются только на L1/L2 (L2 — да, L3 — текст)', () => {
    const parsed = coreMd.parse('# A 1\n\n## B\n[fd:: v]\n\n### C\n[fd2:: w]');
    const b = parsed.chapterList[0].chapterList[0];
    expect(b.propertyList).toEqual([{ kind: 'fd', val: 'v' }]);
    expect(b.chapterList).toHaveLength(0);
    expect(b.text).toBe('\n### C\n[fd2:: w]');
  });
});

describe('coreMdSerialize: валидация входа (не выдаёт документ, который parse прочитает иначе)', () => {
  const ch = (level: number, title: string, extra: Record<string, unknown> = {}) =>
    ({ level, title, propertyList: [], chapterList: [], text: undefined, ...extra }) as never;

  it('kind с двоеточием отклоняется (сдвигает разделитель :: при повторном чтении)', () => {
    expect(() => coreMd.serialize({ chapterList: [ch(1, 'A', { propertyList: [{ kind: 'a:', val: 'x' }] })] }))
      .toThrow(/kind/);
  });

  it('растущий уровень соседней главы отклоняется (иначе станет вложенной)', () => {
    const t = { chapterList: [ch(1, 'A', { chapterList: [ch(2, 'B'), ch(3, 'C')] })] };
    expect(() => coreMd.serialize(t)).toThrow(/вложенной/);
  });

  it('текст главы уровня <= 2, начинающийся со строки свойств, отклоняется', () => {
    const t = { chapterList: [ch(1, 'A', { text: '[k:: v]\nfoo' })] };
    expect(() => coreMd.serialize(t)).toThrow(/строки свойств/);
  });

  it('битое свойство после заголовка L2 в тексте отклоняется (round-trip)', () => {
    const t = { chapterList: [ch(1, 'A', { text: 'Итог\n## Заметка\n[см. std::vector' })] };
    expect(() => coreMd.serialize(t)).toThrow(/незакрытая скобка в свойстве/);
  });

  it('битое свойство после заголовка в преамбуле отклоняется (round-trip)', () => {
    const t = { startText: '## Заметка\n[см. std::vector', chapterList: [ch(1, 'A')] };
    expect(() => coreMd.serialize(t)).toThrow(/незакрытая скобка в свойстве/);
  });

  it('битое свойство внутри fence — текст, не отклоняется (round-trip)', () => {
    const text = '```\n[см. std::vector\n```';
    const t = { chapterList: [ch(1, 'A', { text })] };
    expect(coreMd.parse(coreMd.serialize(t)).chapterList[0].text).toBe(text);
  });

  it('битое свойство под заголовком L3 (ниже L2) — текст, не отклоняется (round-trip)', () => {
    const text = '### Назначение\n[см. std::vector';
    const t = { chapterList: [ch(1, 'A', { text })] };
    expect(coreMd.parse(coreMd.serialize(t)).chapterList[0].text).toBe(text);
  });

  it('лишний символ после свойства в тексте отклоняется на записи (round-trip)', () => {
    const t = { chapterList: [ch(1, 'A', { text: 'Итог\n## Заметка\n[fd-reply:: [[#QUESTION 2.1]]]]' })] };
    expect(() => coreMd.serialize(t)).toThrow(/лишний символ после свойства/);
  });

  it('уровень 3 (ниже L2) отклоняется на записи', () => {
    const t = { chapterList: [ch(1, 'A', { chapterList: [ch(2, 'B', { chapterList: [ch(3, 'C')] })] })] };
    expect(() => coreMd.serialize(t)).toThrow(/недопустимый уровень/);
  });

  it('уровень вне 1..2 отклоняется', () => {
    expect(() => coreMd.serialize({ chapterList: [ch(10, 'A')] })).toThrow(/1\.\.2/);
  });

  it('пустой/пробельный kind отклоняется', () => {
    expect(() => coreMd.serialize({ chapterList: [ch(1, 'A', { propertyList: [{ kind: '   ', val: 'v' }] })] }))
      .toThrow(/kind/);
  });

  it('fence в строке списка (- ```) распознаётся, главы не глотаются', () => {
    const md = '# A 1\n\n- ```\n  SELECT 1\n  ```\n\n# B 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1', 'B 1']);
    expect(coreMd.serialize(parsed)).toBe(md);
  });
});


describe('coreMd регрессии ревью №7 (fence в списке / EOL в serialize)', () => {
  const ch = (level: number, title: string, extra: Record<string, unknown> = {}) =>
    ({ level, title, propertyList: [], chapterList: [], text: undefined, ...extra }) as never;

  it('fence с двузначным маркером 10. закрывается на отступе содержимого', () => {
    const md = '# A 1\n\n10. ```sql\n    SELECT 1\n    ```\n\n# B 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1', 'B 1']);
    expect(coreMd.serialize(parsed)).toBe(md);
  });

  it('fence во вложенном списке закрывается на отступе 4', () => {
    const md = '# A 1\n\n  - ```\n    SELECT 1\n    ```\n\n# B 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1', 'B 1']);
    expect(coreMd.serialize(parsed)).toBe(md);
  });

  it('список с 5+ пробелами перед ``` — indented code, не fence (ревью №11)', () => {
    const md = '# A 1\n\n-     ```sql\n  SELECT 1\n\n# B 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1', 'B 1']);
    expect(coreMd.serialize(parsed)).toBe(md);
  });

  it('таб после маркера списка перед ``` — indented code, не fence (ревью №12)', () => {
    const md = '# A 1\n\n-\t\t```sql\n  SELECT 1\n\n# B 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1', 'B 1']);
    expect(coreMd.serialize(parsed)).toBe(md);
  });

  it('serialize отклоняет текст главы с чужим EOL', () => {
    const t = { chapterList: [ch(1, 'A', { text: 'a\nb' })], eol: '\r\n' as const };
    expect(() => coreMd.serialize(t)).toThrow(/EOL/);
  });

  it('serialize отклоняет преамбулу с чужим EOL', () => {
    expect(() => coreMd.serialize({ chapterList: [], startText: 'ввод\r', eol: '\n' as const })).toThrow(/EOL/);
  });
});


describe('coreMd регрессии ревью №8 (fence-таб / U+2028 / kind с разделителем)', () => {
  const ch = (level: number, title: string, extra: Record<string, unknown> = {}) =>
    ({ level, title, propertyList: [], chapterList: [], text: undefined, ...extra }) as never;

  it('fence в списке закрывается отступом табом', () => {
    const md = '# A 1\n\n- ```\n\tSELECT 1\n\t```\n\n# B 1';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1', 'B 1']);
    expect(coreMd.serialize(parsed)).toBe(md);
  });

  it('serialize отклоняет заголовок с U+2028/U+2029', () => {
    expect(() => coreMd.serialize({ chapterList: [ch(1, 'A\u2028B')], eol: '\n' as const })).toThrow(/перевод строки/);
    expect(() => coreMd.serialize({ chapterList: [ch(1, 'A\u2029B')], eol: '\n' as const })).toThrow(/перевод строки/);
  });

  it('[[std::vector]] (wiki-ссылка с ::) — не свойство, а текст', () => {
    const md = '# A 1\n[[std::vector]]\n';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(coreMd.serialize(parsed)).toContain('[[std::vector]]');
  });

  it('[ns:key:: v] (kind с двоеточием) — не свойство, а текст', () => {
    const md = '# A 1\n[ns:key:: v]\n';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(coreMd.serialize(parsed)).toContain('[ns:key:: v]');
  });
});


describe('coreMd регрессии ревью №9 (U+2028 в val / BOM-преамбула)', () => {
  const ch = (level: number, title: string, extra: Record<string, unknown> = {}) =>
    ({ level, title, propertyList: [], chapterList: [], text: undefined, ...extra }) as never;

  it('val с U+2028/U+2029 — не свойство, а текст (симметрия serialize)', () => {
    for (const sep of ['\u2028', '\u2029']) {
      const md = `# A 1\n[k:: a${sep}b]\n`;
      const parsed = coreMd.parse(md);
      expect(parsed.chapterList[0].propertyList).toEqual([]);
      expect(coreMd.serialize(parsed)).toContain(`[k:: a${sep}b]`);
    }
  });

  it('U+2028 на краю kind — не свойство, а текст (не теряется через trim)', () => {
    const md = '# A 1\n[k\u2028:: v]\n';
    const parsed = coreMd.parse(md);
    expect(parsed.chapterList[0].propertyList).toEqual([]);
    expect(coreMd.serialize(parsed)).toContain('[k\u2028:: v]');
  });

  it('serialize отклоняет преамбулу, начинающуюся с BOM', () => {
    expect(() => coreMd.serialize({ chapterList: [ch(1, 'A 1')], startText: '\uFEFFx', eol: '\n' as const }))
      .toThrow(/BOM/);
  });

  it('BOM в начале файла — подпись, отбрасывается; serialize BOM не возвращает', () => {
    const parsed = coreMd.parse('\uFEFF# A 1\nbody\n');
    expect(parsed.chapterList.map((c) => c.title)).toEqual(['A 1']);
    expect(coreMd.serialize(parsed).startsWith('\uFEFF')).toBe(false);
  });
});
