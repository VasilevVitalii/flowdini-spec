import { describe, expect, it } from 'vitest';
import { coreMd } from '../src/coreMd.js';
import { fdMd, EFdMdPropertyKind } from '../src/fdMd.js';

describe('fdMdParse: простое сообщение', () => {
  it('text-сообщение с from/to/stage', () => {
    const md = [
      '# MESSAGE 1',
      '[fd-createdAt:: 2026-12-17T23:01:03Z][fd-from:: AI.WRITER][fd-to:: AI.HOST][fd-stage:: DRAFT]',
      '',
      'Тут ТЗ',
    ].join('\n');
    expect(fdMd.parse(coreMd.parse(md))).toEqual({
      messageList: [
        {
          idx: { i1: 1 },
          title: 'MESSAGE',
          propList: [
            { kind: EFdMdPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:01:03Z') },
            { kind: EFdMdPropertyKind.fdFrom, role: 'AI.WRITER' },
            { kind: EFdMdPropertyKind.fdTo, role: 'AI.HOST' },
            { kind: EFdMdPropertyKind.fdStage, stage: 'DRAFT' },
          ],
          text: 'Тут ТЗ',
        },
      ],
    });
  });

  it('startText (преамбула) сохраняется', () => {
    const md = 'вступление\n\n# MESSAGE 1\n[fd-from:: AI.HOST]\n\nтело';
    expect(fdMd.parse(coreMd.parse(md)).startText).toBe('вступление');
  });
});

describe('fdMdParse: составное сообщение', () => {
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
    expect(fdMd.parse(coreMd.parse(md))).toEqual({
      messageList: [
        {
          idx: { i1: 2 },
          title: 'MESSAGE',
          propList: [
            { kind: EFdMdPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:01:03Z') },
            { kind: EFdMdPropertyKind.fdFrom, role: 'AI.HOST' },
            { kind: EFdMdPropertyKind.fdStageRequest, stage: 'ISSUE' },
          ],
          itemList: [
            {
              idx: { i1: 2, i2: 1 },
              title: 'QUESTION',
              propList: [{ kind: EFdMdPropertyKind.fdTo, role: 'HUMAN.ANALYST' }],
              text: 'Все ли норм?',
            },
            {
              idx: { i1: 2, i2: 2 },
              title: 'QUESTION',
              propList: [{ kind: EFdMdPropertyKind.fdTo, role: 'HUMAN.CODER' }],
              text: 'Все ли норм?',
            },
          ],
        },
      ],
    });
  });
});

describe('fdMdParse: ответ (reply)', () => {
  it('reply по канонической ссылке [[X.Y]]', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: [[2.1]]]\n\nвсе норм';
    expect(fdMd.parse(coreMd.parse(md))).toEqual({
      messageList: [
        {
          idx: { i1: 3 },
          title: 'MESSAGE',
          propList: [
            { kind: EFdMdPropertyKind.fdCreatedAt, ts: new Date('2026-12-17T23:04:03Z') },
            { kind: EFdMdPropertyKind.fdReply, idx: { i1: 2, i2: 1 } },
          ],
          text: 'все норм',
        },
      ],
    });
  });

  it('reply в формате черновика <TITLE X.Y.>', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-reply:: <QUESTION 2.1.>]\n\nвсе норм';
    const parsed = fdMd.parse(coreMd.parse(md));
    expect(parsed.messageList[0].propList[1]).toEqual({
      kind: EFdMdPropertyKind.fdReply,
      idx: { i1: 2, i2: 1 },
    });
  });

  it('reply с файлом [[file#X.Y]]', () => {
    const md = '# MESSAGE 3\n[fd-reply:: [[chat.md#2.1]]]\n\nвсе норм';
    const parsed = fdMd.parse(coreMd.parse(md));
    expect(parsed.messageList[0].propList[0]).toEqual({
      kind: EFdMdPropertyKind.fdReply,
      idx: { i1: 2, i2: 1 },
      file: 'chat.md',
    });
  });
});

describe('fdMdParse: ошибки', () => {
  it('заголовок без номера', () => {
    expect(() => fdMd.parse(coreMd.parse('# ISSUE'))).toThrow(/без номера/);
  });

  it('номер 0', () => {
    expect(() => fdMd.parse(coreMd.parse('# MESSAGE 0'))).toThrow(/>= 1/);
  });

  it('сообщение с номером X.Y', () => {
    expect(() => fdMd.parse(coreMd.parse('# MESSAGE 42.1'))).toThrow(/без X\.Y/);
  });

  it('реплика без родительского сообщения', () => {
    expect(() => fdMd.parse(coreMd.parse('## QUESTION 1.1'))).toThrow(/без родительского сообщения/);
  });

  it('уровень 3+ под репликой', () => {
    const md = '# MESSAGE 1\n\n## QUESTION 1.1\n[fd-to:: X]\n\n### C 1.1.1';
    expect(() => fdMd.parse(coreMd.parse(md))).toThrow(/уровень 3\+/);
  });

  it('неизвестное свойство', () => {
    expect(() => fdMd.parse(coreMd.parse('# MESSAGE 1\n[fd-xxx:: y]'))).toThrow(/неизвестное свойство/);
  });

  it('неизвестный этап', () => {
    expect(() => fdMd.parse(coreMd.parse('# MESSAGE 1\n[fd-stage:: UNKNOWN]'))).toThrow(/неизвестный этап/);
  });

  it('некорректная ссылка fd-reply', () => {
    expect(() => fdMd.parse(coreMd.parse('# MESSAGE 1\n[fd-reply:: abc]'))).toThrow(/некорректная ссылка/);
  });

  it('составное сообщение с текстом', () => {
    const md = '# MESSAGE 2\n[fd-from:: X]\n\nтекст\n\n## QUESTION 2.1\n[fd-to:: Y]\n\nвопрос';
    expect(() => fdMd.parse(coreMd.parse(md))).toThrow(/не должно иметь текст/);
  });

  it('составное сообщение с fd-reply', () => {
    const md = '# MESSAGE 2\n[fd-reply:: [[1]]]\n\n## QUESTION 2.1\n[fd-to:: Y]\n\nвопрос';
    expect(() => fdMd.parse(coreMd.parse(md))).toThrow(/не может иметь fd-reply/);
  });

  it('ответ с fd-from (недопустимое свойство)', () => {
    const md = '# MESSAGE 3\n[fd-createdAt:: 2026-12-17T23:04:03Z][fd-from:: X][fd-reply:: [[1]]]\n\nответ';
    expect(() => fdMd.parse(coreMd.parse(md))).toThrow(/недопустимо/);
  });
});

describe('fdMdSerialize', () => {
  it('round-trip: parse -> serialize -> parse идемпотентен', () => {
    const md = [
      'вступление',
      '',
      '# MESSAGE 1',
      '[fd-createdAt:: 2026-12-17T23:01:03.000Z][fd-from:: AI.WRITER][fd-to:: AI.HOST][fd-stage:: DRAFT]',
      '',
      'Тут ТЗ',
      '',
      '# MESSAGE 2',
      '[fd-createdAt:: 2026-12-17T23:01:03.000Z][fd-from:: AI.HOST][fd-stage-request:: ISSUE]',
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
      '[fd-createdAt:: 2026-12-17T23:04:03.000Z][fd-reply:: [[2.1]]]',
      '',
      'все норм',
    ].join('\n');

    const core = coreMd.parse(md);
    expect(fdMd.serialize(fdMd.parse(core))).toEqual(core);
  });

  it('reply с файлом сериализуется обратно в [[file#X.Y]]', () => {
    const parsed = fdMd.parse(coreMd.parse('# MESSAGE 3\n[fd-reply:: [[chat.md#2.1]]]\n\nвсе норм'));
    const core = fdMd.serialize(parsed);
    expect(core.chapterList[0].propertyList[0]).toEqual({ kind: 'fd-reply', val: '[[chat.md#2.1]]' });
  });

  it('serialize идемпотентен (double round-trip)', () => {
    const md = '# MESSAGE 1\n[fd-createdAt:: 2026-12-17T23:01:03.000Z][fd-from:: AI.HOST]\n\nтело';
    const core = coreMd.parse(md);
    const once = fdMd.serialize(fdMd.parse(core));
    expect(fdMd.serialize(fdMd.parse(once))).toEqual(once);
  });
});
