# Текстовые заявки редакционного агента

Добавить **один** `inbox/YYYY-MM-DD.json` в main через GitHub connector. Это задание на подготовку, а не опубликованный выпуск. Формат и готовый промпт — в [AUTOMATION.md](../AUTOMATION.md). Workflow `Prepare complete editorial editions` скачает оригиналы, подготовит изображения и обложку, проверит EPUB и одним коммитом добавит `issues/`, `media/`, `editions/`. Затем явно вызовет проверку/публикацию Pages.

JSON содержит `schema_version: 1` формата заявки, полный `issue` по ISSUE_FORMAT v2, `images` с ключами всех ресурсов кроме `cover.artwork` и параметры `cover`. Вложенный `issue.schema_version` равен 2. Заявки и квитанции опубликованных номеров неизменяемы. Редакционная правка готового номера — атомарное изменение JSON и нужных ресурсов, обычный Pages workflow.

Бинарные файлы нельзя вставлять в строку JSON. Использовать публичные HTTPS URL оригиналов или `repository_path` уже имеющегося файла в media. Готовый локальный комплект также можно загрузить атомарно через Git Data API (base64 blobs → tree → commit → fast-forward ref), см. AUTOMATION.
