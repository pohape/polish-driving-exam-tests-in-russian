(function () {
    'use strict';

    const baseUrl = 'https://jazda.dobroedelo39.ru/'
    const signsImagesBasePath = 'https://raw.githubusercontent.com/pohape/polish-driving-exam-tests-in-russian/main/images/znaki/'

    // Дата - ключ списка избранного на сервере, поэтому в неё не должны попадать теги (<strong>)
    const regexRegistrationDate = /Konto zostało utworzone:\s*(?:<[^>]+>\s*)*([^<]+?)\s*</;

    // Компоненты сайта, которые рендерят содержимое внутри Shadow DOM
    const shadowHostsSelector = 'quiz-app, learning-app';

    // Помечает всё, что расширение добавляет внутрь элементов сайта
    const ownNodeClass = 'pj-ext';

    const selectors = {
        "question": [
            // страница отдельного вопроса
            '.questions-page-v2__question',
            // тест и отчёт по нему (<quiz-app>)
            '.question-text',
            // обучение: вопрос и результат ответа (<learning-app>)
            '.learning-question-text',
            '.learning-result-question-text'
        ],
        "others": [
            '.questions-page-v2__answer',
            '.answer-option-text',
            '.report-explanation-copy',
            '.learning-answer-copy',
            '.learning-result-answer-copy',
            '.q-result-explanation:not(.learning-result-question) > div'
        ]
    };

    // Надписи страницы обучения и блока статистики: перевод показываем без тумблера, звезды и 👍/👎
    const interfaceSelector = [
        '.learning-sections-grid__title',
        '.learning-section-card__heading',
        '.learning-section-card__content',
        '.learning-section-card__action',
        '.learning-section-card__toggle',
        '.learning-section-card__status',
        '.learning-section-card__reset',
        '.knowledge-heading strong',
        '.knowledge-copy',
        '.knowledge-ring-label',
        '.knowledge-stat-label',
        '.knowledge-stat-value',
        '.knowledge-cta',
        '.mode-shell-v2__category-switcher-title',
        '.mode-shell-v2__category-switcher-lead'
    ].join(', ');

    const imagesSelector = [
        '.questions-page-v2__media img',
        '.resource > img',
        '.learning-resource-image',
        '.learning-result-resource img'
    ].join(', ');

    // Реклама и мусор. Только точечные селекторы: общий "iframe" сломал бы reCAPTCHA при регистрации,
    // а "a.google-anno" - это слова самого вопроса, их обрабатывает unwrapAdLinks()
    const selectorsToRemove = [
        // реклама Google
        '.adsbygoogle',
        '.google-auto-placed',
        '.google-aiuf',
        '.google-anno-sc',
        '[id^="google-anno-sa"]',
        'iframe[id^="aswift"]',
        'iframe[src*="googlesyndication.com"]',
        'iframe[src*="doubleclick.net"]',
        // пустые места под рекламу
        '.layout-ad-shell',
        '.questions-page-v2__sidebar',
        // контакты фирмы, Facebook, плашка о cookie
        '.mail-us-wrapper',
        '.society-like',
        // удаление аккаунта на странице "Moje konto"
        '.my-account-v2__danger',
        '.cc_banner-wrapper',
        // рекламные тексты вокруг теста и обучения (кроме блока с приглашением войти)
        '.mode-shell-v2__hero',
        '.mode-shell-v2__intro-shell',
        '.mode-shell-v2__content-shell:not(:has(.learning-login-callout))',
        '.faq-v2'
    ];

    let registrationDate = null
    let contentCache = new WeakMap();
    let favoritesObject = {};
    let imagesWithFullscreen = new WeakSet();

    function simpleHash(str) {
        let hash = 0;
        for (let i = 0; i < str.length; i++) {
            const char = str.charCodeAt(i);
            hash = ((hash << 5) - hash) + char;
            hash |= 0;
        }

        return Math.abs(hash).toString();
    }

    function isLoggedIn() {
        return document.querySelector('[href*="/wyloguj"], [action*="/wyloguj"]') !== null;
    }

    function loadRegistrationDateAndFavorites() {
        addMenuItem(
            'О ПРОЕКТЕ',
            'https://github.com/pohape/polish-driving-exam-tests-in-russian#readme',
            false,
            'green'
        )

        if (isLoggedIn()) {
            registrationDate = loadFromCacheRegistrationDate()
            console.log("The user is logged in. Registration date from the cache: " + registrationDate);
            favoritesObject = loadFavoritesFromCache()

            fetch('/moje-konto')
                .then(response => response.text())
                .then(html => {
                    let match = html.match(regexRegistrationDate);

                    if (match) {
                        registrationDate = match[1]
                        saveToCacheRegistrationDate(registrationDate)

                        if (window.location.pathname === '/moje-konto') {
                            makeHttpRequest('favorites/getFull', {registration_date: registrationDate}, function (result) {
                                if (result.favorites_full) {
                                    createFavoriteQuestionsElement(result.favorites_full)
                                }
                            });
                        } else {
                            loadFavorites(registrationDate)
                        }
                    }
                })
                .catch(error => console.error('Error fetching the data:', error));
        } else {
            console.log("The user is logged out");
            registrationDate = null
            saveToCacheRegistrationDate(registrationDate)
            // На этом же компьютере может войти другой пользователь
            localStorage.removeItem('favorites')
        }
    }

    function addMenuItem(menuTitle, menuLink, blink = true, color = 'red') {
        const menus = document.querySelectorAll('.site-header__desktop-links, .site-header__mobile-panel');

        if (!menus.length) {
            console.error('Menu element not found');
            return;
        }

        menus.forEach(menu => {
            const link = document.createElement('a');
            const isMobile = menu.classList.contains('site-header__mobile-panel');

            link.className = isMobile ? 'site-header__mobile-link' : 'site-header__desktop-link';
            link.target = "_blank";
            link.href = menuLink;
            link.textContent = menuTitle;
            link.style.fontWeight = 'bold';

            // Мобильное меню тёмное: там остаётся цвет ссылок самого сайта
            if (!isMobile) {
                link.style.color = color;
            }

            if (blink) {
                link.style.animation = 'blink 1s step-start infinite';
            }

            menu.prepend(link);
        });
    }

    function createHint(mouseX, mouseY) {
        const hintDiv = document.createElement('div');

        hintDiv.style.position = 'fixed';
        hintDiv.style.top = mouseY + 'px';
        hintDiv.style.left = mouseX + 'px';
        hintDiv.style.zIndex = '1000';
        hintDiv.style.border = '1px solid black';
        hintDiv.style.backgroundColor = 'white';
        hintDiv.style.padding = '5px';
        hintDiv.style.boxShadow = '0px 0px 10px rgba(0,0,0,0.5)';
        document.body.appendChild(hintDiv);

        return hintDiv
    }

    function createImgHint(src, mouseX, mouseY) {
        let hintDiv = createHint(mouseX, mouseY)

        const img = document.createElement('img');
        img.src = src;
        img.style.width = '200px';
        img.style.height = 'auto';

        hintDiv.appendChild(img);

        return hintDiv;
    }

    function createTextHint(text, mouseX, mouseY) {
        let hintDiv = createHint(mouseX, mouseY)
        hintDiv.style.pointerEvents = 'none';
        hintDiv.style.maxWidth = '400px';
        hintDiv.style.wordWrap = 'break-word';

        const textNode = document.createElement('span');
        textNode.textContent = text;
        hintDiv.appendChild(textNode);

        return hintDiv;
    }

    function makeHttpRequest(endpoint, data, callback, onError = () => {}) {
        const url = baseUrl + endpoint;
        const requestData = {
            action: 'makeHttpRequest',
            url: url,
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            data: JSON.stringify(data)
        };

        chrome.runtime.sendMessage(requestData, response => {
            if (response && response.success) {
                callback(response.data);
            } else {
                console.error('Error:', response ? response.error : chrome.runtime.lastError);
                onError();
            }
        });
    }

    // Только свои ключи: остальное в localStorage принадлежит сайту
    function clearTranslationCache() {
        Object.keys(localStorage)
            .filter(key => /^(translationCache|emojiFlagsCache)_/.test(key))
            .forEach(key => localStorage.removeItem(key));
    }

    // После обновления расширения берём с сервера свежие переводы
    function refreshCacheAfterUpdate() {
        const version = chrome.runtime.getManifest().version;

        if (localStorage.getItem('pj_cache_version') !== version) {
            clearTranslationCache();
            localStorage.setItem('pj_cache_version', version);
        }
    }

    function sendTranslationFeedback(translation, endpoint, onError) {
        clearTranslationCache();

        makeHttpRequest(endpoint, {text: translation}, function (result) {
            if (result.error) {
                console.error(endpoint + ': ' + result.error);
                onError();
            }
        }, onError);
    }

    function markTranslationAsIncorrect(translation, onError) {
        sendTranslationFeedback(translation, 'translations/markIncorrect', onError);
    }

    function markTranslationAsCorrect(translation, onError) {
        sendTranslationFeedback(translation, 'translations/markCorrect', onError);
    }

    // hint - значение или функция, которая его возвращает; по умолчанию показывается как текст
    function addHoverHint(element, hint, createHintElement = null) {
        let hintElement = null;
        let watcher = null;

        const hide = () => {
            clearInterval(watcher);

            if (hintElement) {
                hintElement.remove();
                hintElement = null;
            }
        };

        element.onmouseenter = (e) => {
            hide();
            const value = typeof hint === 'function' ? hint() : hint;
            hintElement = (createHintElement || createTextHint)(value, e.clientX + 10, e.clientY + 10);

            // Если сайт сам сменил вопрос (вышло время), mouseleave не сработает
            watcher = setInterval(() => element.isConnected || hide(), 200);
        };
        element.onmouseleave = hide;

        return hide;
    }

    function createApprovedMark(span) {
        const mark = document.createElement('span');
        mark.className = 'pj-approved';
        mark.textContent = '✅';
        addHoverHint(mark, 'Перевод проверен экспертом ПДД');

        span.append(' ', mark);
    }

    function createLikeOrDislikeEmojiLink(span, onClickHandler, itIsLike = true) {
        const link = document.createElement('a');
        link.href = '#';
        link.className = 'pj-icon-link';
        link.innerHTML = itIsLike ? ' 👍' : ' 👎';

        const hideHint = addHoverHint(
            link,
            itIsLike ? 'Пометить перевод как качественный' : 'Пометить перевод как некачественный'
        );

        link.onclick = (e) => {
            e.preventDefault();
            // После клика ссылка исчезает, и mouseleave уже не сработает
            hideHint();
            let result = itIsLike ? 'Спасибо, ваша оценка принята' : 'Перевод отклонён и будет заменён';
            span.textContent = itIsLike ? ' ✅' : ' 🔄';
            addHoverHint(span, () => result);
            onClickHandler(() => {
                result = 'Оценка не сохранилась. Обновите страницу и попробуйте ещё раз';
                span.textContent = ' ⚠️';
            });
        };

        span.appendChild(link);
    }

    function createFavoritesEmojiLink(span, text) {
        const titleAdd = 'Добавить в избранные, чтобы вернуться к вопросу позже и повторить его';
        const titleRemove = 'Убрать из избранных';
        const emojiAdded = ' ⭐ ';
        const emojiNotAdded = ' ☆ ';

        // Внутренний ID вопроса. Число в адресе (",o-1882") - это официальный номер, а не ID.
        const questionIdElement = document.getElementById('qid');
        let questionId = questionIdElement ? questionIdElement.textContent.trim() : null;
        let addedToFavorites = questionId ? localFavoritesFindQuestionId(questionId) : localFavoritesCheckText(text);

        const link = document.createElement('a');
        link.className = 'pj-icon-link pj-star';
        let hintText

        if (registrationDate) {
            hintText = addedToFavorites ? titleRemove : titleAdd;
            link.href = '#';
            link.innerHTML = addedToFavorites ? emojiAdded : emojiNotAdded;

            link.onclick = (e) => {
                e.preventDefault();
                addedToFavorites = !addedToFavorites;
                link.innerHTML = addedToFavorites ? emojiAdded : emojiNotAdded;
                hintText = addedToFavorites ? titleRemove : titleAdd;

                if (addedToFavorites) {
                    addToFavoritesIfNotPresent(text, questionId)
                } else {
                    removeFromFavorites(text, questionId)
                }
            };
        } else {
            hintText = 'Чтобы добавить вопрос в избранные и повторить его позже, нужно зарегистрироваться и авторизоваться на этом сайте (никакие личные данные никуда не передаются, в плагине для ведения списка избранных вопросов используется только обезличенный идентификатор вашего аккаунта)'
            link.href = '/zaloguj'
            link.target = '_blank'
            link.innerHTML = emojiNotAdded
        }

        addHoverHint(link, () => hintText);

        span.appendChild(link);
    }

    function localFavoritesCheckText(text) {
        return Object.values(favoritesObject).includes(text);
    }

    function localFavoritesFindQuestionId(questionId) {
        if (questionId in favoritesObject) {
            return favoritesObject[questionId];
        }

        return null;
    }

    function localFavoritesAddByQuestionId(questionId, text) {
        favoritesObject[questionId] = text;
        console.log('Added to local Favorites: ' + questionId);
    }

    function localFavoritesRemoveByText(text) {
        for (let key in favoritesObject) {
            if (favoritesObject[key] === text) {
                delete favoritesObject[key];
                console.log(`'${key}' was removed from Favorites.`);
            }
        }
    }

    function localFavoritesRemoveById(questionId) {
        if (questionId in favoritesObject) {
            delete favoritesObject[questionId];
            console.log('Removed from local Favorites: ' + questionId);
        }
    }

    function addToFavoritesIfNotPresent(translation, questionId) {
        if (questionId) {
            if (localFavoritesFindQuestionId(questionId)) {
                console.log('Already is in local Favorites: ' + translation);
            } else {
                localFavoritesAddByQuestionId(questionId, translation)
            }
        }

        makeHttpRequest(
            'favorites/add',
            {question_or_id: (questionId ? questionId : translation), registration_date: registrationDate},
            function (result) {
                if (result.error === null) {
                    console.log('Added to API Favorites: ' + translation);
                    setFavorites(result)
                } else {
                    console.log('Error adding to API Favorites: ' + translation);
                }
            }
        );
    }

    function removeFromFavorites(text, questionId) {
        if (questionId) {
            localFavoritesRemoveById(questionId)
        } else {
            localFavoritesRemoveByText(text);
        }

        let questionOrId = questionId ? questionId : text

        makeHttpRequest(
            'favorites/remove',
            {question_or_id: questionOrId, registration_date: registrationDate},
            function (result) {
                if (result.error === null) {
                    console.log('Removed from API Favorites: ' + questionOrId);
                    setFavorites(result)
                } else {
                    console.log('Error removing from API Favorites: ' + questionOrId);
                }
            }
        );
    }

    function setSwitchState(event = null) {
        let switchIsOn = event ? event.target.checked : loadFromCacheSwitchState();

        queryAll('.toggle-switch input').forEach(input => {
            input.checked = switchIsOn;
        });

        queryAll('.translation').forEach(element => {
            element.style.display = switchIsOn ? 'block' : 'none';
        });

        saveToCacheSwitchState(switchIsOn)
    }

    function addToggleSwitch(element) {
        if (element.querySelector(':scope > .toggle-switch')) {
            return;
        }

        const label = document.createElement('label');
        label.className = 'toggle-switch ' + ownNodeClass;
        label.title = 'Показать или скрыть перевод';

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.hidden = true;
        input.checked = loadFromCacheSwitchState();
        input.addEventListener('change', setSwitchState);

        const slider = document.createElement('span');
        slider.className = 'switch';

        label.appendChild(input);
        label.appendChild(slider);
        element.prepend(label);
    }

    function prepareTranslationElementAndAddToDom(category, element, translation, originalText) {
        if (category === 'question') {
            const spanForFavorite = document.createElement('span');
            createFavoritesEmojiLink(spanForFavorite, originalText);
            element.appendChild(spanForFavorite);
        }

        const regex = /\b([A-Z]-\d+[A-Za-z]?)\b/g;
        let lastIndex = 0;
        let match;

        while ((match = regex.exec(translation)) !== null) {
            const beforeMatch = document.createElement('b');
            beforeMatch.textContent = translation.substring(lastIndex, match.index);
            element.appendChild(beforeMatch);

            const link = document.createElement('a');
            link.href = signsImagesBasePath + match[1].toUpperCase() + '.png';
            link.textContent = match[1];

            addHoverHint(link, link.href, createImgHint);
            element.appendChild(link);

            lastIndex = regex.lastIndex;
        }

        if (lastIndex < translation.length) {
            const remainingText = document.createElement('b');
            remainingText.textContent = translation.substring(lastIndex);
            element.appendChild(remainingText);
        }

        const span = document.createElement('span');

        if (loadFromCacheEmojiFlag(translation)) {
            createLikeOrDislikeEmojiLink(span, onError => markTranslationAsCorrect(translation, onError), true);
            span.appendChild(document.createTextNode(' '));
            createLikeOrDislikeEmojiLink(span, onError => markTranslationAsIncorrect(translation, onError), false);
        } else if (isApprovedInCache(translation)) {
            createApprovedMark(span);
        }

        element.classList.add('translation');
        element.appendChild(span);

        setSwitchState()
    }

    function getCacheKey(originalText) {
        return 'translationCache_' + simpleHash(originalText);
    }

    function getCacheKeyForEmojiFlags(translation) {
        return 'emojiFlagsCache_' + simpleHash(translation);
    }

    function saveToCacheEmojiFlag(translate, flag) {
        localStorage.setItem(getCacheKeyForEmojiFlags(translate), flag ? '1' : '0');
    }

    function loadFromCacheEmojiFlag(translate) {
        return localStorage.getItem(getCacheKeyForEmojiFlags(translate)) === '1';
    }

    function isApprovedInCache(translate) {
        return localStorage.getItem(getCacheKeyForEmojiFlags(translate)) === '0';
    }

    function saveToCacheSwitchState(isItEnabled) {
        localStorage.setItem('translation_switch_state', isItEnabled ? '1' : '0');
    }

    function loadFromCacheSwitchState() {
        // Пока пользователь ничего не выбрал, перевод включён
        return localStorage.getItem('translation_switch_state') !== '0';
    }

    function saveToCacheRegistrationDate(registrationDate) {
        console.log('Save the registration date: "' + registrationDate + '"');

        if (registrationDate) {
            localStorage.setItem('registration_date', registrationDate);
        } else {
            localStorage.removeItem('registration_date');
        }
    }

    function loadFromCacheRegistrationDate() {
        const date = localStorage.getItem('registration_date');

        // Прежние версии записывали для гостя строку "null"
        return date === 'null' ? null : date;
    }

    function saveTranslateToCache(original, translate) {
        localStorage.setItem(getCacheKey(original), translate);
    }

    function loadTranslateFromCache(original) {
        let cachedTranslation = localStorage.getItem(getCacheKey(original));

        if (cachedTranslation !== null) {
            return cachedTranslation;
        }

        return null;
    }

    function saveFavoritesToCache(favorites) {
        localStorage.setItem('favorites', JSON.stringify(favorites));
    }

    function loadFavoritesFromCache() {
        const jsonData = localStorage.getItem('favorites');
        const favoritesFromCache = jsonData ? JSON.parse(jsonData) : {}
        console.log("Favorites from the cache:");
        console.log(Object.keys(favoritesFromCache));

        return favoritesFromCache;
    }

    // Одинаковые надписи на странице ("START" в каждом разделе) ждут один общий запрос
    const pendingTranslations = new Map();

    function translateText(text, callback) {
        const cachedTranslation = loadTranslateFromCache(text);

        if (cachedTranslation !== null) {
            callback(cachedTranslation);
            return;
        }

        if (pendingTranslations.has(text)) {
            pendingTranslations.get(text).push(callback);
            return;
        }

        pendingTranslations.set(text, [callback]);

        const finish = (...result) => {
            const callbacks = pendingTranslations.get(text);
            pendingTranslations.delete(text);
            callbacks.forEach(waiting => waiting(...result));
        };

        const request = attempt => makeHttpRequest('translations/get', {text: text}, function (result) {
            if (result.translation && result.translation.trim() !== '') {
                saveTranslateToCache(text, result.translation);
                saveToCacheEmojiFlag(result.translation, !result.approved);
                finish(result.translation);
            } else {
                console.log('Invalid translation received for: ' + text);
                finish('Ошибка: не получилось перевести.', false);
            }
        }, () => {
            // Сервер недоступен: повторяем через 3, 6, 12 и 24 секунды
            if (attempt < 4) {
                setTimeout(() => request(attempt + 1), 3000 * 2 ** attempt);
            } else {
                pendingTranslations.delete(text);
            }
        });

        request(0);
    }

    // document и Shadow DOM компонентов сайта: обычный querySelectorAll внутрь них не заглядывает
    function getRoots() {
        const roots = [document];

        document.querySelectorAll(shadowHostsSelector).forEach(host => {
            if (host.shadowRoot) {
                roots.push(host.shadowRoot);
            }
        });

        return roots;
    }

    function queryAll(selector) {
        return getRoots().flatMap(root => Array.from(root.querySelectorAll(selector)));
    }

    function getOriginalText(element) {
        const clone = element.cloneNode(true);
        clone.querySelectorAll('.' + ownNodeClass).forEach(node => node.remove());

        return clone.innerHTML.replace(/<\/?[^>]+(>|$)/g, '').replace(/\s+/g, ' ').trim();
    }

    function processElement(element, category) {
        const cached = contentCache.get(element);

        // Страница вопроса статична: если текст изменился, это вставка рекламы, а не новый вопрос
        const isStatic = element.matches('.questions-page-v2__question, .questions-page-v2__answer');
        const originalText = cached && isStatic ? cached.text : getOriginalText(element);

        if (category === 'question' && originalText !== '') {
            addToggleSwitch(element);
        }

        if (cached && cached.text === originalText && (!cached.box || cached.box.parentNode === element)) {
            return;
        }

        if (cached && cached.box) {
            cached.box.remove();
        }

        const state = {text: originalText, box: null};
        contentCache.set(element, state);

        if (originalText === '') {
            return;
        }

        translateText(originalText, function (translatedText) {
            // Пока ждали ответ, сайт мог показать в этом же элементе другой вопрос
            if (contentCache.get(element) !== state) {
                return;
            }

            // Ответы вроде "TAK" и числа сервер возвращает без изменений
            if (category !== 'question' && translatedText === originalText) {
                return;
            }

            // Добавляем строго в конец: компоненты сайта (Lit) обновляют свой текст в начале элемента
            state.box = document.createElement('div');
            state.box.className = ownNodeClass;
            element.appendChild(state.box);
            prepareTranslationElementAndAddToDom(category, state.box, translatedText, originalText);
        });
    }

    function processTranslations() {
        for (let category in selectors) {
            queryAll(selectors[category].join(', ')).forEach(element => processElement(element, category));
        }
    }

    function translateInterface() {
        document.querySelectorAll(interfaceSelector).forEach(element => {
            const text = [...element.childNodes]
                .filter(node => !(node.classList && node.classList.contains(ownNodeClass)))
                .map(node => node.textContent)
                .join('')
                .replace(/\s+/g, ' ')
                .trim();
            const cached = contentCache.get(element);

            if (cached && cached.text === text && (!cached.box || cached.box.parentNode === element)) {
                return;
            }

            if (cached && cached.box) {
                cached.box.remove();
            }

            const state = {text: text, box: null};
            contentCache.set(element, state);

            // Нет букв: это счётчик, переводить нечего
            if (!/\p{L}/u.test(text)) {
                return;
            }

            // Числа меняются у каждого раздела, поэтому на сервере лежит один шаблон с {n}
            const numbers = [];
            const template = element.matches('.learning-section-card__heading, .learning-section-card__status')
                ? text.replace(/\d+(?:[.,]\d+)?/g, number => {
                    numbers.push(number);
                    return '{n}';
                })
                : text;

            translateText(template, (translation, success = true) => {
                if (contentCache.get(element) !== state || !success || translation === template) {
                    return;
                }

                state.box = document.createElement('span');
                state.box.className = ownNodeClass + ' pj-ui';
                state.box.textContent = translation.replace(/\{n\}/g, () => numbers.shift() ?? '');
                element.appendChild(state.box);
            });
        });
    }

    const switchToPolishNotices = {
        en: {
            text: 'You have an extension installed that translates driving theory questions into Russian and helps you study them. To use it, switch the site to Polish.',
            link: 'Switch to Polish'
        },
        uk: {
            text: 'У вас встановлено розширення, яке перекладає питання з ПДР російською та допомагає їх вивчати. Щоб ним скористатися, перемкніть сайт на польську мову.',
            link: 'Перейти на польську'
        }
    };

    function addSwitchToPolishNotice() {
        const header = document.querySelector('.site-header');

        if (!header || header.querySelector('.pj-notice')) {
            return;
        }

        // Ссылка с флага в шапке ведёт на эту же страницу на польском
        const flagLink = document.querySelector('.site-header__languages a[hreflang="pl"]');
        const {text, link} = switchToPolishNotices[foreignLanguage];
        addNotice(header, text, link, flagLink ? flagLink.href : '/');
    }

    // Гостю напоминаем о входе (без него не работают обучение и избранное), вошедшему предлагаем учиться
    function addStudyNotice() {
        const header = document.querySelector('.site-header');

        if (!header || header.querySelector('.pj-notice')) {
            return;
        }

        if (!isLoggedIn()) {
            addNotice(
                header,
                'Чтобы заниматься с расширением, войдите в свой аккаунт на teoria.pl.',
                'Войти',
                location.pathname === '/zaloguj' ? null : '/zaloguj'
            );
        } else if (!/^\/prawo-jazdy\/nauka(\/|$)/.test(location.pathname)) {
            addNotice(
                header,
                'Учите вопросы по темам с переводом на русский.',
                'Перейти к изучению',
                'https://www.teoria.pl/prawo-jazdy/nauka'
            );
        }
    }

    function addNotice(header, text, linkText, url) {
        const notice = document.createElement('div');
        notice.className = ownNodeClass + ' pj-notice';
        notice.append(text);

        // На самой странице входа кнопка не нужна: она вела бы на эту же страницу
        if (url) {
            const button = document.createElement('a');
            button.href = url;
            button.textContent = linkText;
            notice.append(' ', button);
        }

        header.prepend(notice);
    }

    let lastConsentClick = 0;

    function acceptConsent() {
        const consentButton = document.querySelector('button.fc-button.fc-cta-consent.fc-primary-button');

        // Первый клик может случиться раньше, чем Google подключит обработчик, поэтому повторяем
        if (consentButton && Date.now() - lastConsentClick > 1000) {
            lastConsentClick = Date.now();
            consentButton.click();
        }
    }

    function improveMedia() {
        queryAll('video').forEach(video => {
            video.controls = true;
        });

        queryAll(imagesSelector).forEach(image => {
            if (!imagesWithFullscreen.has(image)) {
                imagesWithFullscreen.add(image);
                image.addEventListener('click', () => image.requestFullscreen());
            }
        });
    }

    // Google превращает слова в тексте вопросов в рекламные ссылки: возвращаем обычный текст
    function unwrapAdLinks() {
        document.querySelectorAll('a.google-anno').forEach(link => {
            const parent = link.parentNode;
            const word = link.querySelector('.google-anno-t') || link;
            link.replaceWith(word.textContent);
            parent.normalize();
        });
    }

    // Плашка "Jak są używane Twoje dane": div без id и классов, опознаётся только по содержимому Shadow DOM
    function removePrivacyNotice() {
        document.querySelectorAll('body > div:not([id]):not([class])').forEach(element => {
            if (element.shadowRoot && element.shadowRoot.querySelector('#ft-floating-toolbar')) {
                element.remove();
            }
        });
    }

    function removeAds() {
        document.querySelectorAll(selectorsToRemove.join(', ')).forEach(element => element.remove());
    }

    function addStyles() {
        getRoots().forEach(root => {
            if (!root.querySelector('#pj-ext-style')) {
                const style = document.createElement('style');
                style.id = 'pj-ext-style';
                style.textContent = styles;
                (root.head || root).appendChild(style);
            }
        });
    }

    function setFavorites(result) {
        if (result.error === null && typeof result.favorites === 'object' && result.favorites !== null) {
            // Пустой список PHP отдаёт как массив
            favoritesObject = {...result.favorites};
            saveFavoritesToCache(favoritesObject)
            console.log('Favorites loaded successfully from API:', Object.keys(favoritesObject));
        } else {
            console.error('Failed to load favorites from API:', result.error);
        }
    }

    function loadFavorites(registrationDate) {
        makeHttpRequest('favorites/get', {registration_date: registrationDate}, function (result) {
            if (result.favorites) {
                setFavorites(result)
                addMenuItem(
                    'ИЗБРАННОЕ',
                    'https://www.teoria.pl/moje-konto'
                )
            }
        });
    }

    function createElement(tag, className, text = '') {
        const element = document.createElement(tag);
        element.className = className;
        element.textContent = text;

        return element;
    }

    function createFavoriteQuestionsElement(favorites) {
        const questions = Object.keys(favorites);
        const box = createElement('section', ownNodeClass + ' pj-favorites');

        box.append(
            createElement('h2', 'pj-favorites__title', '⭐ Избранные вопросы'),
            createElement(
                'p',
                'pj-favorites__lead',
                questions.length
                    ? 'Вопросы, которые вы отметили звездой. Возвращайтесь к ним, чтобы повторить.'
                    : 'Здесь пока пусто. Нажмите на звезду ☆ рядом с вопросом, чтобы вернуться к нему позже и повторить.'
            )
        );

        questions.forEach(question => box.appendChild(createFavoriteQuestionCard(question, favorites[question])));

        // Внутри карточки "Moje konto"; если вёрстка сайта изменится, то перед подвалом
        const shell = document.querySelector('.my-account-v2__shell');

        if (shell) {
            shell.appendChild(box);
        } else {
            document.body.insertBefore(box, document.querySelector('body > footer'));
        }
    }

    function createFavoriteQuestionCard(question, ids) {
        const card = createElement('article', 'pj-favorite');
        const star = createElement('button', 'pj-favorite__star', '⭐');
        const text = createElement('div', 'pj-favorite__text');
        const translation = createElement('div', 'pj-favorite__translation');
        const actions = createElement('div', 'pj-favorite__actions');
        let added = true;

        star.type = 'button';
        addHoverHint(star, () => added ? 'Убрать из избранных' : 'Вернуть в избранные');

        // Карточка остаётся на месте до обновления страницы, чтобы случайный клик можно было отменить
        star.onclick = () => {
            added = !added;
            star.textContent = added ? '⭐' : '☆';
            card.classList.toggle('pj-favorite--removed', !added);
            ids.forEach(id => added ? addToFavoritesIfNotPresent(question, String(id)) : removeFromFavorites(question, String(id)));
        };

        translateText(question, translated => {
            translation.textContent = translated;
        });
        text.append(createElement('div', 'pj-favorite__original', question), translation);

        // Один и тот же текст бывает у нескольких вопросов с разными фото и видео
        ids.forEach((id, index) => {
            const link = createElement('a', 'pj-favorite__link', ids.length > 1 ? 'Повторить № ' + (index + 1) : 'Повторить');
            link.href = `https://www.teoria.pl/pytania-na-prawo-jazdy-z-odpowiedziami/,${id}`;
            link.target = '_blank';
            actions.appendChild(link);
        });

        card.append(star, text, actions);

        return card;
    }

    const styles = `
    ${selectorsToRemove.join(', ')} {
        display: none !important;
    }
    .questions-page-v2__layout {
        grid-template-columns: minmax(0, 1fr) !important;
    }
    /* Внутри Shadow DOM стили сайта для ссылок не действуют, поэтому задаём свои */
    a.pj-icon-link, a.pj-icon-link:hover, a.pj-icon-link:focus {
        text-decoration: none !important;
    }
    a.pj-star, a.pj-star:visited {
        color: #f5a623 !important;
    }
    /* Клик по переводу на кнопке должен попадать в саму кнопку */
    .pj-ui {
        display: block;
        pointer-events: none;
        margin-top: 2px;
        font-size: 0.88em;
        font-weight: 400;
        line-height: 1.35;
        letter-spacing: normal;
        text-transform: none;
        opacity: 0.8;
    }
    .learning-section-card__action:has(.pj-ui) {
        height: auto !important;
        padding-top: 7px !important;
        padding-bottom: 7px !important;
        line-height: 1.3 !important;
    }
    .learning-section-card__action .pj-ui {
        margin-top: 0;
        opacity: 0.95;
    }
    .knowledge-cta:has(.pj-ui) {
        flex-direction: column !important;
    }
    .learning-section-card__toggle .pj-ui {
        padding-left: 23px;
    }
    .pj-approved {
        cursor: help;
    }
    .pj-notice {
        padding: 10px 20px;
        background: #fff3cd;
        border-bottom: 2px solid #f5a623;
        color: #3d2f00;
        font-size: 15px;
        font-weight: 600;
        line-height: 1.5;
        text-align: center;
    }
    .pj-notice a {
        display: inline-block;
        margin-left: 8px;
        padding: 3px 14px;
        border-radius: 14px;
        background: #2b3a5c;
        color: #fff !important;
        text-decoration: none !important;
        white-space: nowrap;
    }
    .pj-favorites {
        margin-top: 1.75rem;
    }
    .pj-favorites__title {
        margin: 0;
        color: #7a5518;
        font-size: 1.6rem;
        font-weight: 800;
    }
    .pj-favorites__lead {
        margin: 0.6rem 0 1.25rem;
        color: #6f5b39;
        line-height: 1.6;
    }
    .pj-favorite {
        display: flex;
        align-items: center;
        gap: 1rem;
        margin-top: 0.9rem;
        padding: 1.1rem 1.35rem;
        border: 1px solid rgba(220, 197, 154, 0.72);
        border-left: 5px solid #f5a623;
        border-radius: 18px;
        background: #fff;
        box-shadow: rgba(122, 85, 24, 0.06) 0 12px 26px;
    }
    .pj-favorite--removed {
        border-left-color: #d9d2c5;
    }
    .pj-favorite--removed .pj-favorite__text {
        opacity: 0.45;
    }
    .pj-favorite__star {
        flex: none;
        padding: 0;
        border: 0;
        background: none;
        color: #f5a623;
        font-size: 1.5rem;
        line-height: 1;
        cursor: pointer;
    }
    .pj-favorite__text {
        flex: 1 1 auto;
        min-width: 0;
        line-height: 1.5;
    }
    .pj-favorite__original {
        color: #5f5138;
    }
    .pj-favorite__translation {
        margin-top: 0.2rem;
        color: #24344f;
        font-weight: 700;
    }
    .pj-favorite__actions {
        display: flex;
        flex: none;
        flex-direction: column;
        gap: 0.5rem;
    }
    .pj-favorite__link, .pj-favorite__link:visited, .pj-favorite__link:hover {
        padding: 0.6rem 1.3rem;
        border-radius: 999px;
        background: linear-gradient(135deg, #4f85ca 0%, #3f72b2 100%);
        color: #fff;
        font-weight: 800;
        text-align: center;
        text-decoration: none;
        white-space: nowrap;
    }
    .pj-favorite__link:hover {
        filter: brightness(1.08);
    }
    @media (max-width: 767px) {
        .pj-favorite {
            flex-wrap: wrap;
        }
        .pj-favorite__text {
            flex-basis: calc(100% - 3.5rem);
        }
        .pj-favorite__actions {
            width: 100%;
        }
    }
    @keyframes blink {
        50% { opacity: 0; }
    }
    .toggle-switch {
      position: relative;
      display: block;
      width: 60px;
      height: 34px;
      margin: 5px 5px 5px 0;
    }
    .switch {
      position: absolute;
      cursor: pointer;
      top: 0;
      left: 0;
      right: 0;
      bottom: 0;
      background-color: #ccc;
      transition: .4s;
      border-radius: 34px;
    }
    .switch:before {
      position: absolute;
      content: "";
      height: 26px;
      width: 26px;
      left: 4px;
      bottom: 4px;
      background-color: white;
      transition: .4s;
      border-radius: 50%;
    }
    input:checked + .switch {
      background-color: #2196F3;
    }
    input:checked + .switch:before {
      transform: translateX(26px);
    }`;

    // Английская и украинская версии сайта: только убираем рекламу и предлагаем перейти на польскую.
    // Смотрим на адрес, а не на <html lang>: его меняет встроенный переводчик Chrome
    const foreignLanguage = (location.pathname.match(/^\/(en|uk)(\/|$)/) || [])[1];

    const steps = foreignLanguage ? [
        addStyles,
        removeAds,
        unwrapAdLinks,
        removePrivacyNotice,
        addSwitchToPolishNotice,
        acceptConsent,
        improveMedia
    ] : [
        addStyles,
        removeAds,
        unwrapAdLinks,
        removePrivacyNotice,
        processTranslations,
        translateInterface,
        addStudyNotice,
        acceptConsent,
        improveMedia
    ];

    if (!foreignLanguage) {
        refreshCacheAfterUpdate()
        loadRegistrationDateAndFavorites()
    }

    setInterval(function () {
        // Сбой одного шага (например, после смены вёрстки) не должен ломать остальные
        steps.forEach(step => {
            try {
                step();
            } catch (error) {
                console.error('Error in ' + step.name + ':', error);
            }
        });
    }, 100);
})();
