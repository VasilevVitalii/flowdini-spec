import { describe, expect, it } from 'vitest';
import { coreMd } from '../src/coreMd.js';
import { fileChatMd, EChatPropertyKind } from '../src/fileChatMd.js';
import type { TFileChatMessageCompound } from '../src/fileChatMd.js';
import { ECommonPropertyKind } from '../src/commonMd.js';

// Round-trip через ТЕКСТ (coreMd.serialize → coreMd.parse), а не напрямую
// через TCoreMd: проверяет, что сериализованный текст переживает повторный разбор.
const viaText = (core: ReturnType<typeof fileChatMd.serialize>): ReturnType<typeof fileChatMd.serialize> =>
  fileChatMd.serialize(fileChatMd.parse(coreMd.parse(coreMd.serialize(core))));

describe('fileChatMdParse: простое сообщение', () => {
  it('text-сообщение с from/to/stage', () => {
    const md = [
      '# MESSAGE 1',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: AI.WRITER][fd-to:: AI.HOST][fd-stage:: DRAFT]',
      '',
      'Тут ТЗ',
    ].join('\n');
    expect(fileChatMd.parse(coreMd.parse(md))).toEqual({
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE',
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:01:03Z') },
            { kind: ECommonPropertyKind.fdFrom, role: 'AI.WRITER' },
            { kind: ECommonPropertyKind.fdTo, role: 'AI.HOST' },
            { kind: EChatPropertyKind.fdStage, stage: 'DRAFT' },
          ],
          text: 'Тут ТЗ',
        },
      ],
    });
  });

  it('startText (преамбула) сохраняется', () => {
    const md = 'вступление\n\n# MESSAGE 1\n[fd-from:: AI.HOST]\n\nтело';
    expect(fileChatMd.parse(coreMd.parse(md)).startText).toBe('вступление');
  });
});

describe('fileChatMdParse: составное сообщение', () => {
  it('compound с репликами', () => {
    const md = [
      '# MESSAGE 2',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: AI.HOST][fd-stage-request:: ISSUE]',
      '',
      '## QUESTION 2.1',
      '[fd-to:: HUMAN.ANALYST]',
      '',
      'Все ли норм?',
      '',
      '## QUESTION 2.2',
      '[fd-to:: HUMAN.CODER]',
      '',
      'Все ли норм?',
    ].join('\n');
    expect(fileChatMd.parse(coreMd.parse(md))).toEqual({
      messageList: [
        {
          idx: { i1: 2 },
          title: 'MESSAGE',
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:01:03Z') },
            { kind: ECommonPropertyKind.fdFrom, role: 'AI.HOST' },
            { kind: EChatPropertyKind.fdStageRequest, stage: 'ISSUE' },
          ],
          itemList: [
            {
              idx: { i1: 2, i2: 1 },
              title: 'QUESTION',
              propList: [{ kind: ECommonPropertyKind.fdTo, role: 'HUMAN.ANALYST' }],
              text: 'Все ли норм?',
            },
            {
              idx: { i1: 2, i2: 2 },
              title: 'QUESTION',
              propList: [{ kind: ECommonPropertyKind.fdTo, role: 'HUMAN.CODER' }],
              text: 'Все ли норм?',
            },
          ],
        },
      ],
    });
  });
});

describe('fileChatMdParse: ответ (reply)', () => {
  it('reply по канонической ссылке [[#QUESTION X.Y]]', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.1]]]\n\nвсе норм';
    expect(fileChatMd.parse(coreMd.parse(md))).toEqual({
      messageList: [
        {
          idx: { i1: 3 },
          title: 'MESSAGE',
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:04:03Z') },
            { kind: EChatPropertyKind.fdReply, idx: { i1: 2, i2: 1 }, title: 'QUESTION' },
          ],
          text: 'все норм',
        },
      ],
    });
  });

  it('reply с незакрытой скобкой свойства — ошибка, не молчаливый текст', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.1]\n\nвсе норм';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/незакрытая скобка в свойстве/);
  });

  it('legacy-форма <TITLE X.Y.> отклоняется', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: <QUESTION 2.1.>]\n\nвсе норм';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/некорректная ссылка/);
  });

  it('reply с файлом [[file#QUESTION X.Y]]', () => {
    const md = '# MESSAGE 3\n[fd-reply:: [[chat.md#QUESTION 2.1]]]\n\nвсе норм';
    const parsed = fileChatMd.parse(coreMd.parse(md));
    expect(parsed.messageList[0].propList[0]).toEqual({
      kind: EChatPropertyKind.fdReply,
      idx: { i1: 2, i2: 1 },
      file: 'chat.md',
      title: 'QUESTION',
    });
  });

  it('reply с Obsidian-титулом [[#QUESTION X.Y]]', () => {
    const md = '# MESSAGE 3\n[fd-reply:: [[#QUESTION 2.1]]]\n\nвсе норм';
    const parsed = fileChatMd.parse(coreMd.parse(md));
    expect(parsed.messageList[0].propList[0]).toEqual({
      kind: EChatPropertyKind.fdReply,
      idx: { i1: 2, i2: 1 },
      title: 'QUESTION',
    });
    const core = fileChatMd.serialize(parsed);
    expect(core.chapterList[0].propertyList[0]).toEqual({ kind: 'fd-reply', val: '[[#QUESTION 2.1]]' });
  });

  it('reply с титулом и файлом [[file#TITLE X.Y]]', () => {
    const md = '# MESSAGE 3\n[fd-reply:: [[chat.md#QUESTION 2.1]]]\n\nвсе норм';
    const parsed = fileChatMd.parse(coreMd.parse(md));
    expect(parsed.messageList[0].propList[0]).toEqual({
      kind: EChatPropertyKind.fdReply,
      idx: { i1: 2, i2: 1 },
      file: 'chat.md',
      title: 'QUESTION',
    });
  });

  it('титул без "#" [[QUESTION X.Y]] отклоняется', () => {
    const md = '# MESSAGE 3\n[fd-reply:: [[QUESTION 2.1]]]\n\nвсе норм';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/требуется "#"/);
  });

  it('номер без титула [[#2.1]] отклоняется', () => {
    const md = '# MESSAGE 3\n[fd-reply:: [[#2.1]]]\n\nвсе норм';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/титул QUESTION\/REVIEW/);
  });
});

describe('fileChatMdParse: fd-placeholder (ответ-заглушка)', () => {
  it('reply-заглушка: fd-placeholder последним свойством, пустой текст', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.1]]][fd-placeholder:: true]\n';
    expect(fileChatMd.parse(coreMd.parse(md))).toEqual({
      messageList: [
        {
          idx: { i1: 3 },
          title: 'MESSAGE',
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:04:03Z') },
            { kind: EChatPropertyKind.fdReply, idx: { i1: 2, i2: 1 }, title: 'QUESTION' },
            { kind: EChatPropertyKind.fdPlaceholder, val: 'true' },
          ],
          text: '',
        },
      ],
    });
  });

  it('fd-placeholder сериализуется последним и переживает round-trip', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.1]]][fd-placeholder:: true]\n\nответ';
    const once = fileChatMd.serialize(fileChatMd.parse(coreMd.parse(md)));
    expect(once.chapterList[0].propertyList[2]).toEqual({ kind: 'fd-placeholder', val: 'true' });
    expect(viaText(once)).toEqual(once);
  });

  it('между заглушками — 3 пустые строки (и после последней тоже)', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.1]]][fd-placeholder:: true]\n# MESSAGE 4\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.2]]][fd-placeholder:: true]\n';
    const core = fileChatMd.serialize(fileChatMd.parse(coreMd.parse(md)));
    // MESSAGE 3 — не последняя заглушка: текст = два EOL → 3 пустые строки до MESSAGE 4.
    expect(core.chapterList[0].text).toBe('\n\n');
    // MESSAGE 4 — последняя: три EOL (3 пустые строки в конце файла).
    expect(core.chapterList[1].text).toBe('\n\n\n');
    const s = coreMd.serialize(core);
    expect(s).toContain('[fd-placeholder:: true]\n\n\n\n# MESSAGE 4');
    expect(s.endsWith('[fd-placeholder:: true]\n\n\n\n')).toBe(true);
    expect(viaText(core)).toEqual(core);
  });

  it('fd-placeholder с неверным значением отклоняется', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.1]]][fd-placeholder:: false]'))).toThrow(/допускает только значение "true"/);
  });

  it('fd-placeholder недопустим на простом сообщении', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-placeholder:: true]\n\nтекст'))).toThrow(/недопустимо/);
  });
});

describe('fileChatMdParse: fd-draft (черновик составного сообщения)', () => {
  it('compound с fd-draft парсится как свойство составного сообщения', () => {
    const md = [
      '# MESSAGE 2',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: HUMAN.ANALYST][fd-stage-request:: AUDIT][fd-draft:: true]',
      '',
      '## QUESTION 2.1',
      '[fd-to:: AI.ANALYST]',
      '',
      '',
      '## QUESTION 2.2',
      '[fd-to:: AI.ANALYST]',
      '',
      '',
    ].join('\n');
    const parsed = fileChatMd.parse(coreMd.parse(md));
    const msg = parsed.messageList[0] as TFileChatMessageCompound;
    expect(msg.propList).toEqual([
      { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:01:03Z') },
      { kind: ECommonPropertyKind.fdFrom, role: 'HUMAN.ANALYST' },
      { kind: EChatPropertyKind.fdStageRequest, stage: 'AUDIT' },
      { kind: EChatPropertyKind.fdDraft, val: 'true' },
    ]);
  });

  it('fd-draft сериализуется после fd-stage-request и переживает round-trip', () => {
    const md = [
      '# MESSAGE 2',
      '[fd-from:: HUMAN.ANALYST][fd-stage-request:: AUDIT][fd-draft:: true]',
      '',
      '## QUESTION 2.1',
      '[fd-to:: AI.ANALYST]',
      '',
      '',
    ].join('\n');
    const once = fileChatMd.serialize(fileChatMd.parse(coreMd.parse(md)));
    expect(coreMd.serialize(once)).toContain('[fd-stage-request:: AUDIT][fd-draft:: true]');
    expect(viaText(once)).toEqual(once);
  });

  it('fd-draft с неверным значением отклоняется', () => {
    const md = '# MESSAGE 2\n[fd-stage-request:: AUDIT][fd-draft:: false]\n\n## QUESTION 2.1\n[fd-to:: X]\n\nq';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/допускает только значение "true"/);
  });

  it('fd-draft недопустим на реплике (item)', () => {
    const md = '# MESSAGE 2\n[fd-stage-request:: AUDIT]\n\n## QUESTION 2.1\n[fd-to:: X][fd-draft:: true]\n\nq';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/недопустимо/);
  });

  it('fd-draft недопустим на простом сообщении', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-draft:: true]\n\nтекст';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/недопустимо/);
  });
});

describe('fileChatMdParse: ошибки', () => {
  it('известный заголовок без нумерации', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE'))).toThrow(/без нумерации/);
  });

  it('номер 0', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 0'))).toThrow(/>= 1/);
  });

  it('сообщение с номером X.Y', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 42.1'))).toThrow(/без X\.Y/);
  });

  it('реплика без родительского сообщения', () => {
    expect(() => fileChatMd.parse(coreMd.parse('## QUESTION 1.1'))).toThrow(/без родительского сообщения/);
  });

  it('заголовок MESSAGE на уровне 2', () => {
    const md = '# MESSAGE 1\n\n## MESSAGE 2';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/MESSAGE допустим только на уровне 1/);
  });

  it('заголовок уровня 3 в теле реплики — текст (не структурный)', () => {
    const md = '# MESSAGE 1\n\n## QUESTION 1.1\n[fd-to:: X]\n\n### QUESTION 1.2';
    const dom1 = fileChatMd.parse(coreMd.parse(md));
    const dom2 = fileChatMd.parse(coreMd.parse(coreMd.serialize(fileChatMd.serialize(dom1))));
    expect(dom2).toEqual(dom1);
  });

  it('заголовок уровня 3 под прозой — текст (не структурный)', () => {
    const md = '# MESSAGE 1\n[fd-from:: X]\n\n## Привет\n### QUESTION 1.1';
    const dom1 = fileChatMd.parse(coreMd.parse(md));
    const dom2 = fileChatMd.parse(coreMd.parse(coreMd.serialize(fileChatMd.serialize(dom1))));
    expect(dom2).toEqual(dom1);
  });

  it('неизвестное свойство', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1\n[fd-xxx:: y]'))).toThrow(/неизвестное свойство/);
  });

  it('неизвестный этап', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1\n[fd-stage:: UNKNOWN]'))).toThrow(/неизвестный этап/);
  });

  it('fd-stage-request на простом сообщении (только составное)', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2026-12-17T23:01:03Z][fd-stage-request:: ISSUE]\n\nтело';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/недопустимо/);
  });

  it('fd-stage на составном сообщении (только простое)', () => {
    const md = '# MESSAGE 2\n[fd-createdAt:: 2026-12-17T23:01:03Z][fd-stage:: CODE]\n\n## QUESTION 2.1\n[fd-to:: Y]\n\nвопрос';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/недопустимо/);
  });

  it('fd-stage-request не может запрашивать CRASH', () => {
    const md = '# MESSAGE 2\n[fd-createdAt:: 2026-12-17T23:01:03Z][fd-stage-request:: CRASH]\n\n## QUESTION 2.1\n[fd-to:: Y]\n\nвопрос';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/не может запрашивать CRASH/);
  });

  it('fd-createdAt с несуществующей датой (2026-02-30) отклоняется', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2026-02-30T23:01:03Z][fd-from:: X]\n\nтекст';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/несуществующая календарная дата/);
  });

  it('fd-createdAt с високосной датой (2024-02-29) принимается', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2024-02-29T23:01:03Z][fd-from:: X]\n\nтекст';
    expect(() => fileChatMd.parse(coreMd.parse(md))).not.toThrow();
  });

  it('некорректная ссылка fd-reply', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1\n[fd-reply:: abc]'))).toThrow(/некорректная ссылка/);
  });

  it('parse отклоняет имя файла fd-reply с переводом строки / U+2028/U+2029 (симметрия serialize)', () => {
    for (const sep of ['\n', '\r', '\u2028', '\u2029']) {
      for (const val of [`[[a${sep}b#QUESTION 2.1]]`, `[[a${sep}#QUESTION 2.1]]`]) {
        const tcore = {
          chapterList: [
            { level: 1, title: 'MESSAGE 1', propertyList: [{ kind: 'fd-reply', val }], chapterList: [], text: 'x' },
          ],
        };
        expect(() => fileChatMd.parse(tcore as never)).toThrow(/недопустимое имя файла/);
      }
    }
  });

  it('fd-reply с | или ^ в имени файла (разделители Obsidian-ссылки) отклоняется', () => {
    for (const val of ['[[chat.md|alias#QUESTION 2.1]]', '[[chat.md^block#QUESTION 2.1]]']) {
      expect(() => fileChatMd.parse(coreMd.parse(`# MESSAGE 1\n[fd-reply:: ${val}]\n\nx`))).toThrow(/недопустимое имя файла/);
    }
  });

  it('fd-reply с тремя уровнями номера (i3 убран)', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1\n[fd-reply:: [[#QUESTION 1.2.3]]]'))).toThrow(/двухуровневым X\.Y/);
  });

  it('fd-reply с номером в научной нотации ([[1e2]]) отклоняется', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1\n[fd-reply:: [[#QUESTION 1e2]]]'))).toThrow(/десятичным целым/);
  });

  it('fd-reply с пробелами в номере ([[2 . 1]]) отклоняется', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1\n[fd-reply:: [[#QUESTION 2 . 1]]]'))).toThrow(/десятичным целым/);
  });

  it('fd-reply с номером вне безопасного диапазона отклоняется', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1\n[fd-reply:: [[#QUESTION 9007199254740993.1]]]'))).toThrow(/>= 1/);
  });

  it('заголовок с тремя уровнями номера', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 1.2.3'))).toThrow(/больше 2 уровней/);
  });

  it('составное сообщение с текстом', () => {
    const md = '# MESSAGE 2\n[fd-from:: X]\n\nтекст\n\n## QUESTION 2.1\n[fd-to:: Y]\n\nвопрос';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/не должно иметь текст/);
  });

  it('составное сообщение с fd-reply', () => {
    const md = '# MESSAGE 2\n[fd-reply:: [[#QUESTION 2.1]]]\n\n## QUESTION 2.1\n[fd-to:: Y]\n\nвопрос';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/не может иметь fd-reply/);
  });

  it('ответ с fd-from (недопустимое свойство)', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-from:: X][fd-reply:: [[#QUESTION 3.1]]]\n\nответ';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/недопустимо/);
  });

  it('fd-reply с одноуровневым адресом ([[1]]) отклоняется', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2026-12-17T23:01:03Z][fd-reply:: [[#QUESTION 1]]]\n\nответ';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/двухуровневым X\.Y/);
  });

  it('дата не в каноническом формате (пробел вместо T) отклоняется', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2026-12-17 23:01:03Z]';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/каноническом формате/);
  });

  it('дата с миллисекундами (.123Z) отклоняется', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2026-12-17T23:01:03.123Z]';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/каноническом формате/);
  });

  it('legacy-адрес <QUESTION X.Y> отклоняется', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: <QUESTION 1e2.3>]\n\nвсе норм';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/некорректная ссылка/);
  });

  it('два fd-reply в одном ответе отклоняются', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.1]]][fd-reply:: [[#QUESTION 2.2]]]\n\nвсе норм';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/повторяется/);
  });
});

describe('fileChatMdParse: не-заголовки в тексте тела', () => {
  it('строка "# Привет" в теле сообщения — текст, не заголовок', () => {
    const md = '# MESSAGE 1\n[fd-from:: X]\n\nВот тело.\n# Привет\nпродолжение.';
    const doc = fileChatMd.parse(coreMd.parse(md));
    expect((doc.messageList[0] as { text: string }).text).toBe('Вот тело.\n# Привет\nпродолжение.');
  });

  it('не-заголовок в теле переживает round-trip', () => {
    const md = '# MESSAGE 1\n[fd-from:: X]\n\nВот тело.\n# Привет\nпродолжение.';
    const once = fileChatMd.serialize(fileChatMd.parse(coreMd.parse(md)));
    expect(viaText(once)).toEqual(once);
  });

  it('"## Привет" между репликами склеивается в предыдущую реплику', () => {
    const md = [
      '# MESSAGE 1',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: X][fd-stage-request:: ISSUE]',
      '',
      '## QUESTION 1.1',
      '[fd-to:: Y]',
      '',
      'вопрос',
      '',
      '## Привет',
      'деталь',
    ].join('\n');
    const doc = fileChatMd.parse(coreMd.parse(md));
    const msg = doc.messageList[0] as { itemList: { text: string }[] };
    expect(msg.itemList[0].text).toBe('вопрос\n\n## Привет\nдеталь');
  });

  it('не-заголовок уровня 3 в теле реплики склеивается в реплику', () => {
    const md = [
      '# MESSAGE 1',
      '',
      '## QUESTION 1.1',
      '[fd-to:: X]',
      '',
      '### C 1.1.1',
      'деталь',
    ].join('\n');
    const doc = fileChatMd.parse(coreMd.parse(md));
    const msg = doc.messageList[0] as { itemList: { text: string }[] };
    expect(msg.itemList[0].text).toBe('### C 1.1.1\nдеталь');
  });
});

describe('fileChatMdParse: пробелы в конце заголовка', () => {
  it('trailing-пробелы после номера обрезаются', () => {
    const doc = fileChatMd.parse(coreMd.parse('# MESSAGE 1  '));
    const m = doc.messageList[0] as { title: string; idx: { i1: number } };
    expect(m.title).toBe('MESSAGE');
    expect(m.idx).toEqual({ i1: 1 });
  });

  it('trailing-таб после номера реплики обрезается', () => {
    const md = '# MESSAGE 1\n\n## QUESTION 1.1\t\n[fd-to:: X]\n\nвопрос';
    const doc = fileChatMd.parse(coreMd.parse(md));
    const msg = doc.messageList[0] as { itemList: { title: string; idx: { i1: number; i2: number } }[] };
    expect(msg.itemList[0].title).toBe('QUESTION');
    expect(msg.itemList[0].idx).toEqual({ i1: 1, i2: 1 });
  });
});

describe('fileChatMdSerialize', () => {
  it('round-trip: parse -> serialize -> parse идемпотентен', () => {
    const md = [
      'вступление',
      '',
      '# MESSAGE 1',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: AI.WRITER][fd-to:: AI.HOST][fd-stage:: DRAFT]',
      '',
      'Тут ТЗ',
      '',
      '# MESSAGE 2',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: AI.HOST][fd-stage-request:: ISSUE]',
      '',
      '## QUESTION 2.1',
      '[fd-to:: HUMAN.ANALYST]',
      '',
      'Все ли норм?',
      '',
      '## QUESTION 2.2',
      '[fd-to:: HUMAN.CODER]',
      '',
      'Все ли норм?',
      '',
      '# MESSAGE 3',
      '[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[#QUESTION 2.1]]]',
      '',
      'все норм',
    ].join('\n');

    const once = fileChatMd.serialize(fileChatMd.parse(coreMd.parse(md)));
    expect(viaText(once)).toEqual(once);
  });

  it('reply с файлом сериализуется обратно в [[file#QUESTION X.Y]]', () => {
    const parsed = fileChatMd.parse(coreMd.parse('# MESSAGE 3\n[fd-reply:: [[chat.md#QUESTION 2.1]]]\n\nвсе норм'));
    const core = fileChatMd.serialize(parsed);
    expect(core.chapterList[0].propertyList[0]).toEqual({ kind: 'fd-reply', val: '[[chat.md#QUESTION 2.1]]' });
  });

  it('serialize отклоняет | или ^ в имени файла fd-reply', () => {
    for (const file of ['chat.md|alias', 'chat.md^block']) {
      const fd = {
        messageList: [
          { idx: { i1: 1 }, title: 'MESSAGE', propList: [{ kind: EChatPropertyKind.fdReply, idx: { i1: 2, i2: 1 }, title: 'QUESTION', file }], text: 'x' },
        ],
      };
      expect(() => fileChatMd.serialize(fd as never)).toThrow(/недопустимое имя файла/);
    }
  });

  it('тип: составное сообщение не принимает text (text?: never)', () => {
    // @ts-expect-error составное сообщение не имеет text (текст — в itemList)
    const bad: TFileChatMessageCompound = { idx: { i1: 1 }, title: 'MESSAGE', propList: [], itemList: [{ idx: { i1: 1, i2: 1 }, title: 'QUESTION', propList: [], text: 'q' }], text: 'не должно компилироваться' };
    expect(bad).toBeDefined();
  });

  it('serialize идемпотентен (double round-trip)', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: AI.HOST]\n\nтело';
    const core = coreMd.parse(md);
    const once = fileChatMd.serialize(fileChatMd.parse(core));
    expect(viaText(once)).toEqual(once);
  });

  it('serialize отклоняет текст с битым свойством после заголовка (round-trip)', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: 'Итог\n## Заметка\n[см. std::vector' },
      ],
    };
    expect(() => coreMd.serialize(fileChatMd.serialize(fd))).toThrow(/незакрытая скобка в свойстве/);
  });

  it('serialize отклоняет индекс с нулём', () => {
    const fd = {
      messageList: [{ idx: { i1: 0 }, title: 'MESSAGE' as const, propList: [], text: 'x' }],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/>= 1/);
  });

  it('serialize отклоняет дробный индекс', () => {
    const fd = {
      messageList: [{ idx: { i1: 1.5 }, title: 'MESSAGE' as const, propList: [], text: 'x' }],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/>= 1/);
  });

  it('serialize отклоняет составное сообщение без реплик', () => {
    const fd = {
      messageList: [{ idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], itemList: [] as never }],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/без реплик/);
  });

  it('serialize отклоняет сообщение с номером X.Y', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1, i2: 1 }, title: 'MESSAGE', propList: [], text: 'x' } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/без X\.Y/);
  });

  it('serialize отклоняет реплику без номера X.Y', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE' as const,
          propList: [],
          itemList: [
            { idx: { i1: 1 }, title: 'QUESTION', propList: [], text: 'x' } as never,
          ],
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/должна иметь номер X\.Y/);
  });

  it('serialize отклоняет некорректную дату fd-createdAt', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE' as const,
          propList: [{ kind: ECommonPropertyKind.fdCreatedAt as const, ts: new Date('not-a-date') }],
          text: 'x',
        },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/некорректная дата/);
  });

  it('serialize сохраняет преамбулу при пустом messageList', () => {
    const parsed = fileChatMd.parse(coreMd.parse('вступление'));
    expect(parsed.startText).toBe('вступление');
    expect(fileChatMd.serialize(parsed).startText).toBe('вступление\n');
  });

  it('fileChatMd round-trip сохраняет CRLF', () => {
    const md = '# MESSAGE 1\r\n[fd-from:: AI.HOST]\r\n\r\nтело';
    const once = fileChatMd.serialize(fileChatMd.parse(coreMd.parse(md)));
    expect(once.eol).toBe('\r\n');
    expect(viaText(once)).toEqual(once);
  });

  it('serialize отклоняет fd-stage-request с CRASH', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 2 },
          title: 'MESSAGE' as const,
          propList: [{ kind: EChatPropertyKind.fdStageRequest as const, stage: 'CRASH' as never }],
          itemList: [{ idx: { i1: 2, i2: 1 }, title: 'QUESTION' as const, propList: [], text: 'x' }],
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/не может запрашивать CRASH/);
  });

  it('serialize отклоняет номер родителя реплики, отличный от номера сообщения', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 2 },
          title: 'MESSAGE' as const,
          propList: [],
          itemList: [{ idx: { i1: 1, i2: 1 }, title: 'QUESTION' as const, propList: [], text: 'x' }],
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/номер родителя/);
  });

  it('serialize отклоняет роль с несбалансированной скобкой ]', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [{ kind: ECommonPropertyKind.fdFrom as const, role: 'A]B' }], text: 'x' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/несбалансированные скобки/);
  });

  it('serialize отклоняет роль с U+2028/U+2029 (разделитель строки)', () => {
    for (const sep of ['\u2028', '\u2029']) {
      const fd = {
        messageList: [
          { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [{ kind: ECommonPropertyKind.fdFrom as const, role: `A${sep}B` }], text: 'x' },
        ],
      };
      expect(() => fileChatMd.serialize(fd)).toThrow(/недопустимая роль/);
    }
  });

  it('serialize отклоняет составное сообщение с текстом', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE' as const,
          propList: [],
          itemList: [{ idx: { i1: 1, i2: 1 }, title: 'QUESTION' as const, propList: [], text: 'x' }],
          text: 'не должен быть здесь',
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/не должно иметь текст/);
  });

  it('serialize отклоняет реплику с title MESSAGE (MESSAGE только на уровне 1)', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE' as const,
          propList: [],
          itemList: [{ idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: 'x' }],
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd as never)).toThrow(/MESSAGE допустим только на уровне 1/);
  });

  it('serialize отклоняет имя файла с #', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 3 },
          title: 'MESSAGE' as const,
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt as const, ts: new Date('2026-12-17T23:01:03Z') },
            { kind: EChatPropertyKind.fdReply as const, idx: { i1: 2, i2: 1 }, file: 'x#y' },
          ],
          text: 'x',
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/недопустимое имя файла/);
  });

  it('serialize отклоняет дату с годом 10000', () => {
    const ts = new Date(0);
    ts.setUTCFullYear(10000);
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [{ kind: ECommonPropertyKind.fdCreatedAt as const, ts }], text: 'x' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/вне канонического диапазона/);
  });

  it('serialize отклоняет строгий fd-заголовок в теле', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: 'текст\n## QUESTION 1.2' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/строгий chat-заголовок/);
  });

  it('serialize отклоняет незакрытый fence в теле', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: 'текст\n~~~код' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/незакрытый fence/);
  });

  it('serialize отклоняет заголовок уровня 1 в непоследней реплике составного сообщения', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE' as const,
          propList: [],
          itemList: [
            { idx: { i1: 1, i2: 1 }, title: 'QUESTION' as const, propList: [], text: '# Контекст' },
            { idx: { i1: 1, i2: 2 }, title: 'QUESTION' as const, propList: [], text: 'второй' },
          ],
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/заголовок уровня 1/);
  });

  it('serialize допускает заголовок уровня 1 в последней реплике составного сообщения', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE' as const,
          propList: [],
          itemList: [{ idx: { i1: 1, i2: 1 }, title: 'QUESTION' as const, propList: [], text: '# Контекст' }],
        } as never,
      ],
    };
    expect(fileChatMd.serialize(fd).chapterList[0]).toBeTruthy();
  });

  it('serialize допускает заголовок уровня 1 в простом сообщении', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: 'текст\n# Привет\nхвост' },
      ],
    };
    expect(fileChatMd.serialize(fd).chapterList[0]).toBeTruthy();
  });
});

describe('регрессии ревью (chat, P1/P2)', () => {
  it('сохраняет отступ первой строки тела сообщения (не trim-ит содержимое)', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: '    код\n    строка2' },
      ],
    };
    const out = coreMd.serialize(fileChatMd.serialize(fd));
    expect((fileChatMd.parse(coreMd.parse(out)).messageList[0] as { text?: string }).text).toBe('    код\n    строка2');
  });

  it('преамбула с L1-заголовком сериализуется и переживает round-trip', () => {
    const fd = {
      startText: '# Чат задачи',
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: 'тело' },
      ],
    };
    const out = coreMd.serialize(fileChatMd.serialize(fd));
    expect(out).toContain('# Чат задачи');
    expect(fileChatMd.parse(coreMd.parse(out)).startText).toBe('# Чат задачи');
  });

  it('serialize отклоняет роль с несбалансированной скобкой [', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [{ kind: ECommonPropertyKind.fdFrom as const, role: 'A[B' }], text: 'x' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/несбалансированные скобки/);
  });

  it('serialize отклоняет имя файла с [', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 3 },
          title: 'MESSAGE' as const,
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt as const, ts: new Date('2026-12-17T23:01:03Z') },
            { kind: EChatPropertyKind.fdReply as const, idx: { i1: 2, i2: 1 }, file: 'x[y' },
          ],
          text: 'x',
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/недопустимое имя файла/);
  });

  it('serialize отклоняет роль из пробелов (whitespace-only)', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [{ kind: ECommonPropertyKind.fdFrom as const, role: '   ' }], text: 'x' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/недопустимая роль/);
  });

  it('serialize отклоняет чужой EOL в теле (\\n при \\r\\n)', () => {
    const fd = {
      eol: '\r\n' as const,
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: 'строка1\nстрока2' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/EOL/);
  });

  it('parse отклоняет более одного fd-placeholder', () => {
    const md = [
      '# MESSAGE 1',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-reply:: [[#QUESTION 2.1]]][fd-placeholder:: true][fd-placeholder:: true]',
      '',
      'x',
    ].join('\n');
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/повторяется/);
  });

  it('serialize отклоняет невалидный fd-stage', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [{ kind: EChatPropertyKind.fdStage as const, stage: 'BOGUS' as never }], text: 'x' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/неизвестный этап/);
  });

  it('parse отклоняет два fd-stage в одном сообщении', () => {
    const md = [
      '# MESSAGE 1',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER][fd-stage:: DRAFT][fd-stage:: CODE]',
      '',
      'x',
    ].join('\n');
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/повторяется/);
  });

  it('L1 в последней реплике составного сообщения + ещё MESSAGE — round-trip', () => {
    const md = [
      '# MESSAGE 1',
      '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-stage-request:: ISSUE]',
      '',
      '## QUESTION 1.1',
      '[fd-to:: AI.CODER]',
      '',
      'вопрос',
      '',
      '# Обычный L1 заголовок',
      'текст под заголовком',
      '',
      '# MESSAGE 2',
      '[fd-createdAt:: 2026-12-20T18:23:13Z][fd-from:: AI.ANALYST][fd-to:: AI.CODER]',
      '',
      'второе сообщение',
    ].join('\n');
    const parsed = fileChatMd.parse(coreMd.parse(md));
    expect(parsed.messageList).toHaveLength(2);
    const first = parsed.messageList[0] as { itemList?: { text?: string }[] };
    expect(first.itemList?.[0].text).toContain('# Обычный L1 заголовок');
    const out = coreMd.serialize(fileChatMd.serialize(parsed));
    expect(fileChatMd.parse(coreMd.parse(out)).messageList).toHaveLength(2);
  });

  it('serialize отклоняет два fd-stage (кратность на записи)', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE' as const,
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:01:03Z') },
            { kind: ECommonPropertyKind.fdFrom, role: 'AI.ANALYST' },
            { kind: ECommonPropertyKind.fdTo, role: 'AI.CODER' },
            { kind: EChatPropertyKind.fdStage, stage: 'DRAFT' },
            { kind: EChatPropertyKind.fdStage, stage: 'CODE' },
          ],
          text: 'x',
        } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/повторяется/);
  });

  it('serialize отклоняет чужой EOL, съедаемый trimBody до валидации (тело из \\r при \\n)', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1 }, title: 'MESSAGE' as const, propList: [], text: '\r' },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/EOL/);
  });

  it('serialize отклоняет fd-reply без i2 (одноуровневый номер)', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 3 },
          title: 'MESSAGE' as const,
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-20T18:23:13Z') },
            { kind: EChatPropertyKind.fdReply, idx: { i1: 1 } },
          ] as never,
          text: 'x',
        },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/двухуровневым/);
  });

  it('serialize отклоняет сообщение верхнего уровня с title != MESSAGE', () => {
    const fd = {
      messageList: [
        { idx: { i1: 1, i2: 1 }, title: 'QUESTION', propList: [], text: 'x' } as never,
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/MESSAGE/);
  });

  it('serialize отклоняет fd-reply с недопустимым титулом', () => {
    const fd = {
      messageList: [
        {
          idx: { i1: 3 },
          title: 'MESSAGE' as const,
          propList: [
            { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-20T18:23:13Z') },
            { kind: EChatPropertyKind.fdReply, idx: { i1: 1, i2: 1 }, title: 'FOO' },
          ] as never,
          text: 'x',
        },
      ],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/титул/);
  });
});

describe('fileChatMd: регрессии ревью №6', () => {
  it('legacy fd-reply <MESSAGE X.Y> отклоняется', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: <MESSAGE 2.1>]';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/некорректная ссылка/);
  });

  it('legacy fd-reply <REVIEW X.Y> отклоняется', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: <REVIEW 2.1>]\n\nвсе норм';
    expect(() => fileChatMd.parse(coreMd.parse(md))).toThrow(/некорректная ссылка/);
  });

  it('fd-reply с точкой после номера [[#QUESTION 2.1.]] принимается (как заголовок)', () => {
    const md = '# MESSAGE 3\n[fd-reply:: [[#QUESTION 2.1.]]]\n\nвсе норм';
    const parsed = fileChatMd.parse(coreMd.parse(md));
    expect(parsed.messageList[0].propList[0]).toEqual({
      kind: EChatPropertyKind.fdReply,
      idx: { i1: 2, i2: 1 },
      title: 'QUESTION',
    });
  });

  it('fd-reply с пробельным именем файла отклоняется при сериализации', () => {
    const fd = {
      messageList: [{
        idx: { i1: 3 },
        title: 'MESSAGE' as const,
        propList: [
          { kind: ECommonPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:04:03Z') },
          { kind: EChatPropertyKind.fdReply, idx: { i1: 2, i2: 1 }, file: ' ', title: 'QUESTION' },
        ] as never,
        text: 'x',
      }],
    };
    expect(() => fileChatMd.serialize(fd)).toThrow(/имя файла/);
  });

  it('преамбула с чужим EOL (голый \\r) отклоняется при сериализации', () => {
    expect(() => fileChatMd.serialize({ startText: 'ввод\n\r', messageList: [] })).toThrow(/EOL/);
  });
});


describe('fileChatMd регрессии ревью №7', () => {
  it('reply [[2.1.]] (без "#" и титула) отклоняется', () => {
    expect(() => fileChatMd.parse(coreMd.parse('# MESSAGE 3\n[fd-reply:: [[2.1.]]]\n\nвсе норм'))).toThrow(/требуется "#"/);
  });

  it('ответ без fd-createdAt (reply+placeholder) round-trips — тип допускает [reply, placeholder]', () => {
    const md = '# MESSAGE 3\n[fd-reply:: [[#QUESTION 2.1]]][fd-placeholder:: true]\n\nчерновик';
    const parsed = fileChatMd.parse(coreMd.parse(md));
    expect(parsed.messageList[0].propList).toEqual([
      { kind: EChatPropertyKind.fdReply, idx: { i1: 2, i2: 1 }, title: 'QUESTION' },
      { kind: EChatPropertyKind.fdPlaceholder, val: 'true' },
    ]);
    const core = fileChatMd.serialize(parsed);
    expect(viaText(core)).toEqual(core);
  });
});
