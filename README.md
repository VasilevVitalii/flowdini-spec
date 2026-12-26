# flowdini-spec

Низкоуровневый слой формата flowdini — синтаксис и доменная семантика `.md`-файлов задачи. Без процесса/ролей/LLM: поведение поверх этих модулей строит `flowdini-engine`.

Модули:

- `coreMd` — синтаксический парсер/сериализатор markdown-главы (нормализованный, идемпотентный round-trip, не байт-в-байт). Текстовые примитивы (`trimBody`, `renderChapterAsText`, `validateText`, `assertPositiveIndex`) — внутренние, из пакета не экспортируются.
- `commonMd` — общие доменные свойства `fd-createdAt` / `fd-from` / `fd-to` + блок версии `# ISSUE N` (актуальная версия — последний блок; консистентность нумерации обеспечивает `flowdini-engine`). Валидаторы (`validateRole`, `validateScalar`) — внутренние, из пакета не экспортируются.
- `fileChatMd` — доменная семантика чата задачи: `MESSAGE X` / `QUESTION X.Y` / `REVIEW X.Y`, свойства `fd-reply` / `fd-stage` / `fd-stage-request` / `fd-placeholder` / `fd-draft`.
- `fileIssueAppMd` — нотация `issue-app.md` (техТЗ): версии `# ISSUE N` со списком `## OBJECT N` (`fd-obj-action` / `fd-obj-kind` / `fd-obj`), тело секции — непрозрачное.
- `fileIssueDomMd` — нотация `issue-dom.md` (бизТЗ): версии `# ISSUE N` со свободным телом (без фиксированных L2).
- `DirFd` — сырой доступ к `.md`-файлам каталога задачи (список / чтение / запись).

> ⚠️ **Плейсхолдер.** Полная документация API будет написана после стабилизации формата (этапная машина состояний в `flowdini-engine`). Канон нотации — отдельный документ `states.md` (не в этом репозитории), а не этот файл.

## Разработка

```sh
npm install
npm test
npm run build
npm run test:smoke
```

Тип-чек тестов (сборка `tsconfig.json` включает только `src/`):

```sh
npx tsc --noEmit --strict --module nodenext --moduleResolution nodenext --target es2022 --esModuleInterop --skipLibCheck test/fileChatMd.test.ts test/fileIssueAppMd.test.ts test/fileIssueDomMd.test.ts test/coreMd.test.ts test/dirFd.test.ts
```
