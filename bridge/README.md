# MCP-мост

Отдельный адаптер stdio для установленного расширения OpenChamber. v0.2.0: edt_status, edt_start, edt_wait.

Установка зависимостей: `npm ci` из этой папки. Запуск: `node main.js`.

В opencode.jsonc добавьте в существующий объект mcp запись xandio1c типа local с command: [путь к node.exe, абсолютный путь к bridge/main.js], enabled: true, timeout: 90000. Не заменяйте существующие MCP-настройки. Порт OpenChamber читается из desktopLocalPort в локальном settings.json.

Обновление расширения из Git само по себе не перезапускает уже работающий stdio-мост. Новые инструменты моста и способ их развёртывания будут добавлены отдельно.
