// Russian and Ukrainian. The app writes English; when another language is picked, this swaps known phrases as
// they appear. Song titles, artists, lyrics and names people typed are left alone. Unknown text stays English.
(function () {
  'use strict';
  const lang = window.SL.settings.lang;
  if (lang !== 'ru' && lang !== 'uk') return;
  const D = `Home|Главная|Головна
Search|Поиск|Пошук
Library|Медиатека|Медіатека
You|Профиль|Профіль
Your library|Медиатека|Медіатека
Up late?|Не спится?|Не спиться?
How do you feel tonight?|Какое у тебя настроение?|Який у тебе настрій?
Leak it|Найти|Знайти
Your stuff|Твоё|Твоє
Liked songs|Любимые песни|Улюблені пісні
Recently played|Недавно играло|Нещодавно грало
Jump back in|Вернуться к музыке|Повернутися до музики
Saved albums & playlists|Сохранённые альбомы и плейлисты|Збережені альбоми й плейлисти
Quick picks|Быстрый выбор|Швидкий вибір
Playing from|Играет из|Грає з
Lyrics|Текст|Текст
Effects|Эффекты|Ефекти
Sleep|Сон|Сон
Up next|Далее|Далі
Fullscreen|Экран|Екран
Songs|Песни|Пісні
Albums|Альбомы|Альбоми
Videos|Видео|Відео
Playlists|Плейлисты|Плейлисти
SC playlists|Плейлисты SC|Плейлисти SC
Recent searches|Недавние запросы|Нещодавні запити
Clear|Очистить|Очистити
Browse by mood|По настроению|За настроєм
Nothing found|Ничего не найдено|Нічого не знайдено
Try other words, or another source.|Попробуй другие слова или другой источник.|Спробуй інші слова або інше джерело.
New playlist|Новый плейлист|Новий плейлист
Import|Импорт|Імпорт
Downloads|Загрузки|Завантаження
On this phone|На этом телефоне|На цьому телефоні
Music files you already have|Музыка, которая у тебя уже есть|Музика, яка в тебе вже є
Play|Играть|Грати
Shuffle|Вперемешку|Упереміш
Play all|Играть всё|Грати все
Play next|Играть следующей|Грати наступною
Add to queue|Добавить в очередь|Додати в чергу
Add to Liked songs|Добавить в любимые|Додати в улюблені
Remove from Liked songs|Убрать из любимых|Прибрати з улюблених
Add to playlist|Добавить в плейлист|Додати до плейлиста
Start radio|Включить радио|Увімкнути радіо
Copy link|Скопировать ссылку|Копіювати посилання
Download|Скачать|Завантажити
Remove download|Удалить загрузку|Видалити завантаження
Trim song|Обрезать песню|Обрізати пісню
Remove from this playlist|Убрать из этого плейлиста|Прибрати з цього плейлиста
Remove from queue|Убрать из очереди|Прибрати з черги
Add all to queue|Добавить всё в очередь|Додати все в чергу
Download all|Скачать всё|Завантажити все
Merge with another playlist|Объединить с другим плейлистом|Об’єднати з іншим плейлистом
Split back into the originals|Разделить обратно|Розділити назад
Export as JSON|Экспорт в JSON|Експорт у JSON
Rename|Переименовать|Перейменувати
Delete playlist|Удалить плейлист|Видалити плейлист
Cancel|Отмена|Скасувати
Save|Сохранить|Зберегти
Create|Создать|Створити
Delete|Удалить|Видалити
Remove|Удалить|Видалити
Done|Готово|Готово
Rank ladder|Лестница рангов|Сходи рангів
Badges|Значки|Значки
listened|прослушано|прослухано
plays|прослушиваний|прослуховувань
top artist|любимый артист|улюблений артист
Accounts|Аккаунты|Акаунти
Active|Активен|Активний
Add account|Добавить аккаунт|Додати акаунт
Its own library, history, stats and rank|Своя медиатека, история, статистика и ранг|Своя медіатека, історія, статистика й ранг
Import desktop account|Импорт аккаунта с ПК|Імпорт акаунта з ПК
A .rfacc file exported from Soulleak on PC|Файл .rfacc из Soulleak на ПК|Файл .rfacc із Soulleak на ПК
Switch to this account|Перейти в этот аккаунт|Перейти в цей акаунт
Add a picture|Добавить фото|Додати фото
Change picture|Сменить фото|Змінити фото
Remove picture|Убрать фото|Прибрати фото
Export as .rfacc (for the PC app)|Экспорт в .rfacc (для ПК)|Експорт у .rfacc (для ПК)
Delete account|Удалить аккаунт|Видалити акаунт
Look|Оформление|Оформлення
Customize|Настроить вид|Налаштувати вигляд
Your own color, wallpaper, lyrics style, custom CSS|Свой цвет, обои, стиль текста, свой CSS|Свій колір, шпалери, стиль тексту, свій CSS
Playback|Воспроизведение|Відтворення
Autoplay|Автовоспроизведение|Автовідтворення
Keep playing similar songs when your queue ends|Играть похожие песни, когда очередь закончится|Грати схожі пісні, коли черга закінчиться
Crossfade|Плавный переход|Плавний перехід
The end of a song blends into the next one|Конец песни переходит в следующую|Кінець пісні переходить у наступну
Off|Выкл|Вимк
Audio effects|Звуковые эффекты|Звукові ефекти
Connections|Подключения|Підключення
Listen Together|Слушать вместе|Слухати разом
Hear the same song at the same moment as friends, on phone or PC|Одна песня одновременно с друзьями, на телефоне или ПК|Одна пісня одночасно з друзями, на телефоні чи ПК
Search Spotify and import playlists|Поиск в Spotify и импорт плейлистов|Пошук у Spotify та імпорт плейлистів
App|Приложение|Застосунок
Plugins|Плагины|Плагіни
Small scripts that add to Soulleak|Небольшие скрипты для Soulleak|Невеликі скрипти для Soulleak
Language|Язык|Мова
Floating mini player|Плавающий мини-плеер|Плаваючий міні-плеєр
A small window over your game or any other app|Маленькое окно поверх игры или приложения|Маленьке вікно поверх гри чи застосунку
Quit Soulleak|Выйти из Soulleak|Вийти із Soulleak
The song winds down like a record stopping|Песня затихает, как останавливающаяся пластинка|Пісня стихає, як платівка, що зупиняється
Your data|Твои данные|Твої дані
Copy backup|Скопировать резервную копию|Копіювати резервну копію
Library, playlists, stats and ranks as text|Медиатека, плейлисты, статистика и ранги текстом|Медіатека, плейлисти, статистика й ранги текстом
Restore backup|Восстановить копию|Відновити копію
Paste a backup from this or another phone|Вставь копию с этого или другого телефона|Встав копію з цього чи іншого телефона
Clear listening history|Очистить историю|Очистити історію
Stats and ranks are kept|Статистика и ранги сохранятся|Статистика й ранги збережуться
All songs|Все песни|Усі пісні
Only this song|Только эта песня|Лише ця пісня
Equalizer|Эквалайзер|Еквалайзер
Save as preset|Сохранить пресет|Зберегти пресет
Normal|Обычный|Звичайний
As released|Как в оригинале|Як в оригіналі
8D audio|8D-звук|8D-звук
Circles your head|Кружит вокруг головы|Кружляє навколо голови
Slowed + reverb|Замедление + реверб|Сповільнення + реверб
Slower, deeper, roomy|Медленнее, глубже, объёмнее|Повільніше, глибше, об’ємніше
Faster and higher|Быстрее и выше|Швидше й вище
Sped up|Ускорение|Прискорення
Faster, same key|Быстрее, тон тот же|Швидше, тон той самий
Slow and dreamy|Медленно и мечтательно|Повільно й мрійливо
Bass boosted|Усиленный бас|Підсилений бас
Hits harder|Бьёт сильнее|Б’є сильніше
Custom|Свой|Власний
Speed|Скорость|Швидкість
Pitch|Тон|Тон
Reverb|Реверберация|Реверберація
Bass boost|Усиление баса|Підсилення басу
8D orbit|8D-орбита|8D-орбіта
Echo|Эхо|Відлуння
Distortion|Искажение|Спотворення
10 bands|10 полос|10 смуг
Bass, mids, treble|Низкие, средние, высокие|Низькі, середні, високі
Bass|Низкие|Низькі
Mids|Средние|Середні
Treble|Высокие|Високі
Flat|Сбросить|Скинути
Sleep timer|Таймер сна|Таймер сну
Turn off|Выключить|Вимкнути
Import a playlist|Импорт плейлиста|Імпорт плейлиста
A playlist file (.json)|Файл плейлиста (.json)|Файл плейлиста (.json)
Your Spotify Liked Songs|Любимые песни из Spotify|Улюблені пісні зі Spotify
Colors|Цвета|Кольори
Your own accent color|Свой акцентный цвет|Свій акцентний колір
Glow|Свечение|Сяйво
Panel brightness|Яркость панелей|Яскравість панелей
Wallpaper|Обои|Шпалери
Choose a picture|Выбрать картинку|Вибрати картинку
Darken|Затемнение|Затемнення
Blur|Размытие|Розмиття
Color|Цвет|Колір
Custom CSS|Свой CSS|Власний CSS
Apply|Применить|Застосувати
Top songs|Лучшие песни|Найкращі пісні
Top artists|Лучшие артисты|Найкращі артисти
Song of the month|Песня месяца|Пісня місяця
Artist of the month|Артист месяца|Артист місяця
Song of the year|Песня года|Пісня року
Artist of the year|Артист года|Артист року
Save as playlist|Сохранить как плейлист|Зберегти як плейлист
Start|Начало|Початок
End|Конец|Кінець
Use the current moment|Взять текущий момент|Узяти поточний момент
Remove trim|Убрать обрезку|Прибрати обрізку
Your name|Твоё имя|Твоє ім’я
Start a room|Создать комнату|Створити кімнату
Have a code?|Есть код?|Є код?
Join|Войти|Увійти
Friends join with this code|Друзья входят по этому коду|Друзі входять за цим кодом
Leave room|Выйти из комнаты|Вийти з кімнати
Close room|Закрыть комнату|Закрити кімнату
Add a plugin (.js)|Добавить плагин (.js)|Додати плагін (.js)
No plugins yet|Плагинов пока нет|Плагінів поки немає
Nothing playing|Ничего не играет|Нічого не грає
Playing next|Сыграет следующей|Зіграє наступною
Added to queue|Добавлено в очередь|Додано в чергу
Added to Liked songs|Добавлено в любимые|Додано в улюблені
Shuffle on|Перемешивание включено|Перемішування увімкнено
Shuffle off|Перемешивание выключено|Перемішування вимкнено
Songs, artists, albums|Песни, артисты, альбомы|Пісні, артисти, альбоми
late night drive, ranked grind…|ночная поездка, рейтинговые игры…|нічна поїздка, рейтингові ігри…
Paste a playlist link|Вставь ссылку на плейлист|Встав посилання на плейлист
Month by month|По месяцам|За місяцями
Peak month|Лучший месяц|Найкращий місяць
Longest on one song|Дольше всего одна песня|Найдовше одна пісня
Share card|Поделиться|Поділитися
Replay|Повторить|Повторити
RANK UNLOCKED|РАНГ ОТКРЫТ|РАНГ ВІДКРИТО
Claim rank|Забрать ранг|Забрати ранг
Everyone else went to bed. You played one more song.|Все уже ушли спать. Ты включил ещё одну песню.|Усі вже пішли спати. Ти ввімкнув ще одну пісню.
Search your files|Поиск по файлам|Пошук файлів`;
  const col = lang === 'ru' ? 1 : 2, dict = {};
  D.split('\n').forEach((l) => { const p = l.split('|'); dict[p[0]] = p[col]; });
  const form = (n, f) => { const a = n % 10, b = n % 100; return a === 1 && b !== 11 ? f[0] : a > 1 && a < 5 && (b < 12 || b > 14) ? f[1] : f[2]; };
  const W = lang === 'ru' ? { song: ['песня', 'песни', 'песен'], play: ['прослушивание', 'прослушивания', 'прослушиваний'], rank: 'Ранг $1 из $2', h: 'ч', min: 'мин', minutes: ['минута', 'минуты', 'минут'], more: 'Ещё от ', like: 'Похоже на ', to: 'до ранга ' }
    : { song: ['пісня', 'пісні', 'пісень'], play: ['прослуховування', 'прослуховування', 'прослуховувань'], rank: 'Ранг $1 із $2', h: 'год', min: 'хв', minutes: ['хвилина', 'хвилини', 'хвилин'], more: 'Ще від ', like: 'Схоже на ', to: 'до рангу ' };
  function tr(s) {
    const t = s.trim(); if (!t) return s;
    let r = dict[t];
    if (r === undefined) r = t.replace(/(\d+) songs?\b/g, (_, n) => `${n} ${form(+n, W.song)}`).replace(/(\d+) plays?\b/g, (_, n) => `${n} ${form(+n, W.play)}`).replace(/^(\d+) minutes$/, (_, n) => `${n} ${form(+n, W.minutes)}`)
      .replace(/^Rank (\d) of (\d)$/, W.rank).replace(/^More from /, W.more).replace(/^More like /, W.like).replace(/([\d.]+) h\b/g, `$1 ${W.h}`).replace(/([\d.]+) min\b/g, `$1 ${W.min}`).replace(/ (?:of listening )?to (?=[A-Z])/, ' ' + W.to).replace(/ liked\b/, '').replace(/ listened$/, ' ' + dict.listened);
    return r === t ? s : s.replace(t, () => r);
  }
  // Text that belongs to people or songs, not to the app.
  const SKIP = '.row, .card .t, .card .a, .mini-meta, .player-text, #player-from, .lyrics, .im-lyrics, .im-meta, .queue-now, .sheet-track, .recap-feat .t, .recap-feat .a, .acc-row .t, .ob-un-text, .ob-lt-mname, .ob-lt-code, script, style, textarea, code, svg';
  const seen = new WeakMap();
  function walk(n) {
    if (n.nodeType === 3) {
      if (seen.get(n) === n.data || !n.parentElement || n.parentElement.closest(SKIP)) return;
      const v = tr(n.data); seen.set(n, v); if (v !== n.data) n.data = v;
    } else if (n.nodeType === 1 && !n.matches(SKIP)) {
      if (n.placeholder && dict[n.placeholder]) n.placeholder = dict[n.placeholder];
      n.childNodes.forEach(walk);
    }
  }
  document.documentElement.lang = lang;
  walk(document.body);
  new MutationObserver((l) => l.forEach((m) => (m.type === 'characterData' ? walk(m.target) : m.addedNodes.forEach(walk)))).observe(document.body, { childList: true, subtree: true, characterData: true });
})();
