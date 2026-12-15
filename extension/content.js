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

    function loadRegistrationDateAndFavorites() {
        addMenuItem(
            'О ПРОЕКТЕ',
            'https://github.com/pohape/polish-driving-exam-tests-in-russian#readme',
            false,
            'green'
        )

        if (document.querySelector('[href*="/wyloguj"], [action*="/wyloguj"]')) {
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

    function makeHttpRequest(endpoint, data, callback) {
        const url = baseUrl + endpoint;
        const requestData = {
            action: 'makeHttpRequest',
            url: url,
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            data: JSON.stringify(data)
        };

        chrome.runtime.sendMessage(requestData, response => {
            if (response.success) {
                callback(response.data);
            } else {
                console.error('Error:', response.error);
            }
        });
    }

    function sendTranslationFeedback(translation, endpoint) {
        let switchState = loadFromCacheSwitchState()
        localStorage.clear();
        saveToCacheSwitchState(switchState)
        saveToCacheRegistrationDate(registrationDate)

        makeHttpRequest(endpoint, {text: translation}, function (result) {
            console.log(endpoint + " " + translation + ": " + result);
        });
    }

    function markTranslationAsIncorrect(translation) {
        sendTranslationFeedback(translation, 'translations/markIncorrect');
    }

    function markTranslationAsCorrect(translation) {
        sendTranslationFeedback(translation, 'translations/markCorrect');
    }

    function createLikeOrDislikeEmojiLink(span, onClickHandler, itIsLike = true) {
        const link = document.createElement('a');
        link.href = '#';
        link.innerHTML = itIsLike ? ' 👍' : ' 👎';
        link.onclick = (e) => {
            e.preventDefault();
            span.innerHTML = ' ✅';
            onClickHandler();
        };

        span.appendChild(link);
    }

    function createFavoritesEmojiLink(span, text) {
        const titleAdd = 'Добавить в список сложных';
        const titleRemove = 'Убрать из списка сложных';
        const emojiAdded = ' ⭐ ';
        const emojiNotAdded = ' ☆ ';

        // Внутренний ID вопроса. Число в адресе (",o-1882") - это официальный номер, а не ID.
        const questionIdElement = document.getElementById('qid');
        let questionId = questionIdElement ? questionIdElement.textContent.trim() : null;
        let addedToFavorites = questionId ? localFavoritesFindQuestionId(questionId) : localFavoritesCheckText(text);

        const link = document.createElement('a');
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
            hintText = 'Для добавления вопроса в "избранные" нужно зарегистрироваться и авторизоваться на этом сайте (никакие личные данные никуда не передаются, в плагине для ведения списка избранных вопросов используется только обезличенный идентификатор вашего аккаунта)'
            link.href = '/zaloguj'
            link.target = '_blank'
            link.innerHTML = emojiNotAdded
        }

        let hintElement;

        link.onmouseover = (e) => {
            hintElement = createTextHint(
                hintText,
                e.clientX + 10,
                e.clientY + 10
            );
        };

        link.onmouseout = () => {
            if (hintElement) document.body.removeChild(hintElement);
        };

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

            let hintElement;

            link.onmouseover = (e) => {
                const mouseX = e.clientX + 10;
                const mouseY = e.clientY + 10;
                hintElement = createImgHint(link.href, mouseX, mouseY);
            };

            link.onmouseout = () => {
                if (hintElement) document.body.removeChild(hintElement);
            };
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
            createLikeOrDislikeEmojiLink(span, () => markTranslationAsCorrect(translation), true);
            span.appendChild(document.createTextNode(' '));
            createLikeOrDislikeEmojiLink(span, () => markTranslationAsIncorrect(translation), false);
        } else {
            span.innerHTML = ' ✅';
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

    function saveToCacheSwitchState(isItEnabled) {
        localStorage.setItem('translation_switch_state', isItEnabled ? '1' : '0');
    }

    function loadFromCacheSwitchState() {
        // Пока пользователь ничего не выбрал, перевод включён
        return localStorage.getItem('translation_switch_state') !== '0';
    }

    function saveToCacheRegistrationDate(registrationDate) {
        console.log('Save the registration date: "' + registrationDate + '"');
        localStorage.setItem('registration_date', registrationDate);
    }

    function loadFromCacheRegistrationDate() {
        return localStorage.getItem('registration_date');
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

    function translateText(text, callback) {
        let cachedTranslation = loadTranslateFromCache(text);

        if (cachedTranslation !== null) {
            callback(cachedTranslation);
        } else {
            makeHttpRequest('translations/get', {text: text}, function (result) {
                if (result.translation && result.translation.trim() !== '') {
                    saveTranslateToCache(text, result.translation);
                    saveToCacheEmojiFlag(result.translation, !result.approved);
                    callback(result.translation);
                } else {
                    console.log('Invalid translation received for: ' + text);
                    callback('Ошибка: не получилось перевести.', false);
                }
            });
        }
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

    function acceptConsent() {
        const consentButton = document.querySelector('button.fc-button.fc-cta-consent.fc-primary-button');

        if (consentButton && !consentButton.classList.contains('clicked')) {
            consentButton.classList.add('clicked');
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
            favoritesObject = result.favorites;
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

    function createFavoriteQuestionsElement(favorites) {
        const container = document.createElement('div');
        container.className = 'row'
        container.appendChild(document.createElement('br'));
        container.appendChild(document.createElement('br'));
        container.appendChild(document.createElement('br'));

        const header = document.createElement('h2');
        header.textContent = 'Мои избранные вопросы';
        container.appendChild(header);
        container.appendChild(document.createElement('br'));

        Object.keys(favorites).forEach(question => {
            const questionHeader = document.createElement('h3');
            questionHeader.textContent = question;
            container.appendChild(questionHeader);

            const list = document.createElement('ol');
            favorites[question].forEach(id => {
                const listItem = document.createElement('li');
                const link = document.createElement('a');
                link.href = `https://www.teoria.pl/pytania-na-prawo-jazdy-z-odpowiedziami/,${id}`;
                link.textContent = id;
                link.target = '_blank';
                listItem.appendChild(link);
                list.appendChild(listItem);
            });
            container.appendChild(list);
        });

        const container2 = document.createElement('div');
        container2.className = 'container'
        container2.appendChild(container);
        document.body.insertBefore(container2, document.querySelector('body > footer'));
    }

    const styles = `
    ${selectorsToRemove.join(', ')} {
        display: none !important;
    }
    .questions-page-v2__layout {
        grid-template-columns: minmax(0, 1fr) !important;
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

    loadRegistrationDateAndFavorites()

    const steps = [
        addStyles,
        removeAds,
        unwrapAdLinks,
        removePrivacyNotice,
        processTranslations,
        acceptConsent,
        improveMedia
    ];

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
