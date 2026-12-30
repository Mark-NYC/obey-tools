/* Shared Stories of Hope and Signs of John controller with legacy progress
   compatibility. Signs of John pages set data-collection="john" on <body>. */

        const storageKey = document.body.dataset.storyProgressKey;
        let completedCards = [], stepProgress = {};

        // Signed in, progress also follows the account (story-progress.js).
        const accountSync = import('/story-progress.js').catch(function() { return null; });
        function syncToAccount() { accountSync.then(function(m) { if (m) m.changed(); }); }

        function initializeProgress() {
            try {
                const saved = JSON.parse(localStorage.getItem(storageKey));
                completedCards = Array.isArray(saved) ? saved : [];
                stepProgress = JSON.parse(localStorage.getItem(storageKey + '-steps')) || {};
            } catch (error) { completedCards = []; stepProgress = {}; }
        }

        function saveProgress() {
            localStorage.setItem(storageKey, JSON.stringify(completedCards));
            localStorage.setItem(storageKey + '-steps', JSON.stringify(stepProgress));
            syncToAccount();
            updateProgress();
        }

        function toggleCard(card) {
            const id = card.dataset.card;
            if (card.classList.contains('completed')) {
                card.classList.remove('completed');
                completedCards = completedCards.filter(function(i) { return i !== id; });
            } else {
                card.classList.add('completed');
                completedCards.push(id);
            }
            saveProgress();
        }

        function toggleStep(dot, cardId) {
            const step = dot.dataset.step;
            const card = dot.closest('.card');
            if (!stepProgress[cardId]) stepProgress[cardId] = [];

            if (stepProgress[cardId].includes(step)) {
                stepProgress[cardId] = stepProgress[cardId].filter(function(s) { return s !== step; });
                dot.classList.remove('completed');
            } else {
                stepProgress[cardId].push(step);
                dot.classList.add('completed');
            }

            if (stepProgress[cardId].length === 3) {
                if (!completedCards.includes(cardId)) {
                    completedCards.push(cardId);
                    card.classList.add('completed');
                }
            } else {
                completedCards = completedCards.filter(function(i) { return i !== cardId; });
                card.classList.remove('completed');
            }
            saveProgress();
        }

        function updateProgress() {
            const total = document.querySelectorAll('.card:not(.step-card)').length + 1;
            const completed = completedCards.length;
            document.getElementById('progressFill').style.width = (completed / total * 100) + '%';
            document.getElementById('progressText').textContent = completed + ' of ' + total + ' completed';
            if (completed === total) showNotification(window.t('common.study_complete'));
        }

        function resetAll() {
            if (confirm(window.t('common.reset_confirm'))) {
                completedCards = [];
                stepProgress = {};
                localStorage.removeItem(storageKey);
                localStorage.removeItem(storageKey + '-steps');
                syncToAccount();
                document.querySelectorAll('.card').forEach(function(c) { c.classList.remove('completed'); });
                document.querySelectorAll('.step-dot').forEach(function(d) { d.classList.remove('completed'); });
                updateProgress();
                showNotification(window.t('common.progress_reset'));
                return true;
            }
            return false;
        }

        function showNotification(msg) {
            const n = document.createElement('div');
            n.className = 'notification';
            n.textContent = msg;
            document.body.appendChild(n);
            setTimeout(function() { n.remove(); }, 3000);
        }

        function showVisionPopup() {
            document.getElementById('visionPopup').classList.add('active');
        }

        function closeVisionPopup() {
            document.getElementById('visionPopup').classList.remove('active');
        }

        function toggleBible(e) {
            e.stopPropagation();
            const accordion = document.getElementById('bible-accordion');
            const isOpen = accordion.classList.toggle('open');
            document.querySelectorAll('.bible-btn').forEach(function(btn) {
                btn.classList.toggle('open', isOpen);
                btn.setAttribute('aria-expanded', String(isOpen));
            });
        }






        window.addEventListener('DOMContentLoaded', function() {
            initializeProgress();
            completedCards.forEach(function(id) {
                const c = document.querySelector('[data-card="' + id + '"]');
                if (c) c.classList.add('completed');
            });
            Object.keys(stepProgress).forEach(function(id) {
                stepProgress[id].forEach(function(s) {
                    const d = document.querySelector('[data-card="' + id + '"] [data-step="' + s + '"]');
                    if (d) d.classList.add('completed');
                });
            });
            window.addEventListener('i18n:ready', updateProgress, { once: true });
        });

        document.addEventListener('click', function(e) {
            if (e.target.classList.contains('popup-overlay')) closeVisionPopup();
        });



(function () {
    // Each story keeps its own translation namespace and progress key.
    const PAGE = document.body.dataset.storyKey;
    const ICONS = 'assets/images/icons/';
    const T = (key, fallback) => {
        const value = window.t && window.t(key);
        return value && value !== key ? value : fallback;
    };
    const RAW = key => window.i18n && window.i18n.raw && window.i18n.raw(key);
    const phases = [
        ['lookback', 'common.look_back', 'Look back'],
        ['lookup', 'common.look_up', 'Look up'],
        ['lookforward', 'common.look_forward', 'Look forward']
    ];
    const JOHN = document.body.dataset.collection === 'john';
    const steps = [
        // Signs of John opens with Care; Stories of Hope does not have that step.
        ...(JOHN ? [{ section: 'lookback', primary: 'care', ids: ['care'], icon: 'love-icon.webp', title: 'Care', titleKey: 'common.care_title' }] : []),
        { section: 'lookback', primary: 'accountability', ids: ['accountability'], icon: 'repent-icon.webp', title: 'Loving Accountability', titleKey: 'common.accountability_title' },
        { section: 'lookup', primary: 'read-story', ids: ['tell-story', 'read-story', 'retell-story'], icon: 'word-icon.webp', title: 'Hear the Story', titleKey: 'story_study.steps.3.title', bible: true },
        { section: 'lookup', primary: 'discuss-god', ids: ['discuss-god', 'discuss-people', 'discuss-identify', 'discuss-obey'], icon: 'word-icon.webp', title: 'Discover & Obey', titleKey: 'story_study.steps.4.title' },
        { section: 'lookforward', primary: 'practice', ids: ['practice'], icon: 'go-make-disciples-icon.webp', title: 'Practice', titleKey: 'common.practice_title' },
        { section: 'lookforward', primary: 'follow-goal', ids: ['follow-goal', 'fish-goal'], icon: 'repent-icon.webp', title: 'Follow & Fish' },
        { section: 'lookforward', primary: 'pray', ids: ['pray'], icon: 'pray-icon.webp', title: 'Pray', titleKey: 'common.pray_title' }
    ].map((step, index) => ({ ...step, number: index + 1 }));
    let accordionRoot, phaseRoot, openStepNumber = null;
    let justCompleted = false; // only finishing a step announces "complete", not opening a finished story

    const personIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 21c.6-4 3.7-6.5 7.5-6.5s6.9 2.5 7.5 6.5"/></svg>';
    const checkIcon = '<svg class="story-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const chevron = '<span class="accordion-chevron" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6.5 9 5.5 5.5L17.5 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    const card = id => document.querySelector('.content [data-card="' + id + '"]');
    const isStepComplete = step => step.ids.every(id => card(id)?.classList.contains('completed'));
    const itemFor = step => accordionRoot?.querySelector('[data-step="' + step.number + '"]');
    const lang = () => window.i18n?.getLang?.() || 'en';
    const titleFor = step => {
        if (step.titleKey) return T(step.titleKey, step.title);
        const follow = RAW('story_study.steps.6.flow')?.[0]?.[0];
        const fish = RAW('story_study.steps.7.flow')?.[0]?.[0];
        return lang() !== 'en' && follow && fish ? follow + ' & ' + fish : step.title;
    };
    function promptFor(id, selector, fallback) {
        const node = card(id)?.querySelector(selector);
        return node ? T(node.dataset.i18n, node.textContent.trim() || fallback) : fallback;
    }
    function addPrompt(parent, text) {
        const p = document.createElement('p');
        p.className = 'story-prompt';
        p.textContent = text;
        parent.appendChild(p);
        return p;
    }
    function addPrompts(step, before, after) {
        before.replaceChildren();
        after.replaceChildren();
        if (step.primary === 'care') {
            addPrompt(before, promptFor('care', '.card-description', 'Share briefly how you are doing. Pray if appropriate.'));
        } else if (step.primary === 'accountability') {
            const flow = RAW('story_study.steps.2.flow');
            const follow = lang() === 'en' ? 'How did you obey Jesus?' : flow?.[0]?.[1] || 'How did you obey Jesus?';
            // Localized flows may include a link: only retain the question, never the link.
            const fishText = document.createElement('template');
            fishText.innerHTML = flow?.[1]?.[1] || '';
            fishText.content.querySelectorAll('a').forEach(link => link.remove());
            const fish = lang() === 'en' ? 'Who did you share with?' : fishText.content.textContent.trim() || 'Who did you share with?';
            addPrompt(before, follow);
            addPrompt(before, fish);
        } else if (step.bible) {
            addPrompt(before, lang() === 'en' ? 'Leader: tell the story from memory.' : T(PAGE + '.tell_story_desc', 'Tell the story from memory.'));
            const read = before.parentElement.querySelector('.story-read-instruction');
            if (read) read.textContent = lang() === 'en' ? 'Read the story together.' : T(PAGE + '.read_story_desc', 'Read the story together.');
            addPrompt(after, T('story_study.steps.3.retell', 'Retell the story in your own words.'));
        } else if (step.primary === 'discuss-god') {
            step.ids.forEach(id => addPrompt(before, promptFor(id, '.card-title', '')));
        } else if (step.primary === 'practice') {
            addPrompt(before, lang() === 'en' ? 'Tell the story from memory.' : T(PAGE + '.practice_desc', 'Tell the story from memory.'));
        } else if (step.primary === 'follow-goal') {
            addPrompt(before, lang() === 'en' ? 'What will you obey?' : promptFor('follow-goal', '.card-description', 'What will you obey?'));
            addPrompt(before, lang() === 'en' ? 'Who will you share with?' : promptFor('fish-goal', '.card-description', 'Who will you share with?'));
        } else {
            addPrompt(before, lang() === 'en' ? 'Pray for one another and your goals.' : T('story_study.steps.8.intro', 'Pray for one another and your goals.'));
        }
    }
    function closeExpandedBible() {
        const bible = document.getElementById('bible-accordion');
        if (bible) bible.classList.remove('open');
        document.querySelectorAll('.bible-btn').forEach(button => {
            button.classList.remove('open');
            button.setAttribute('aria-expanded', 'false');
        });
    }
    function createStep(step) {
        const item = document.createElement('section');
        item.className = 'accordion-step';
        item.dataset.step = String(step.number);
        item.dataset.primary = step.primary;
        if (step.number > 1 && steps[step.number - 2].section !== step.section) item.classList.add('phase-start');
        const trigger = document.createElement('button');
        trigger.type = 'button'; trigger.className = 'accordion-trigger';
        trigger.id = 'story-step-' + step.number;
        trigger.setAttribute('aria-expanded', 'false');
        trigger.setAttribute('aria-controls', 'accordion-panel-' + step.number);
        trigger.innerHTML = '<span class="story-step-icon" aria-hidden="true"><img alt="" width="28" height="28" src="' + ICONS + step.icon + '">' + checkIcon + '</span><span class="accordion-title"></span>' + chevron;
        trigger.addEventListener('click', () => setOpenStep(openStepNumber === step.number ? null : step.number));
        const panel = document.createElement('div');
        panel.className = 'accordion-panel';
        panel.id = 'accordion-panel-' + step.number;
        panel.setAttribute('role', 'region');
        panel.setAttribute('aria-labelledby', trigger.id);
        panel.inert = true;
        panel.setAttribute('aria-hidden', 'true');
        panel.innerHTML = '<div class="story-panel-clip"><div class="story-panel-body"><div class="story-before"></div><div class="story-after"></div><div class="guide-action-row"></div></div></div>';
        if (step.bible) {
            const body = panel.querySelector('.story-panel-body');
            body.querySelector('.story-before').remove();
            body.querySelector('.story-after').remove();
            const instructions = document.createElement('ol');
            instructions.className = 'story-instructions';
            instructions.innerHTML = '<li class="story-before"></li><li class="story-read"><p class="story-prompt story-read-instruction"></p></li><li class="story-after"></li>';
            body.prepend(instructions);
            const teachingCard = card(step.primary);
            const bibleWrap = teachingCard?.querySelector('.bible-btn-mobile-wrap');
            const bible = teachingCard?.querySelector('.bible-accordion');
            if (bibleWrap && bible) {
                const inlineBible = document.createElement('div');
                inlineBible.className = 'inline-bible-wrap';
                inlineBible.append(bibleWrap, bible);
                const button = bibleWrap.querySelector('button');
                button?.setAttribute('aria-controls', bible.id);
                button?.setAttribute('aria-expanded', 'false');
                instructions.querySelector('.story-read').append(inlineBible);
            }
        }
        const complete = document.createElement('button');
        complete.type = 'button'; complete.className = 'complete-step-btn';
        complete.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        complete.addEventListener('click', () => setStepComplete(step, !isStepComplete(step)));
        panel.querySelector('.guide-action-row').append(complete);
        item.append(trigger, panel);
        return item;
    }
    function refreshCopy() {
        document.querySelectorAll('.story-back-label').forEach(label => {
            label.textContent = (JOHN ? T('nav.back_john', 'Signs of John') : T('nav.back_stories', 'Stories of Hope')).replace(/^[\s←→‹›«»]+|[\s←→‹›«»]+$/gu, '').trim();
        });
        if (!accordionRoot) return;
        phases.forEach(([key, translation, fallback]) => {
            const phase = phaseRoot.querySelector('[data-phase="' + key + '"]');
            const label = T(translation, fallback);
            phase.querySelector('.story-phase-label').textContent = label;
            phase.querySelector('[role="progressbar"]').setAttribute('aria-label', label);
        });
        steps.forEach(step => {
            const item = itemFor(step);
            item.querySelector('.accordion-title').textContent = titleFor(step);
            addPrompts(step, item.querySelector('.story-before'), item.querySelector('.story-after'));
        });
        syncAccordion();
    }
    function syncAccordion() {
        if (!accordionRoot) return;
        const pending = steps.find(step => !isStepComplete(step));
        const current = steps.find(step => step.number === openStepNumber) || pending;
        const count = steps.filter(isStepComplete).length;
        steps.forEach(step => {
            const item = itemFor(step);
            const completed = isStepComplete(step);
            item.classList.toggle('completed', completed);
            const trigger = item.querySelector('.accordion-trigger');
            trigger.setAttribute('aria-label', titleFor(step) + (completed ? ' ✓' : ''));
            const completeButton = item.querySelector('.complete-step-btn');
            const label = completed
                ? T('study_ui.mark_incomplete', 'Mark Step Incomplete')
                : T('study_ui.mark_complete', 'Mark Step Complete');
            completeButton.setAttribute('aria-label', label);
            completeButton.setAttribute('title', label);
            completeButton.setAttribute('aria-pressed', String(completed));
        });
        phases.forEach(([key]) => {
            const phase = phaseRoot.querySelector('[data-phase="' + key + '"]');
            const group = steps.filter(step => step.section === key);
            const done = group.filter(isStepComplete).length;
            phase.classList.toggle('active', current?.section === key);
            const track = phase.querySelector('[role="progressbar"]');
            track.setAttribute('aria-valuemax', String(group.length));
            track.setAttribute('aria-valuenow', String(done));
            track.querySelector('.story-phase-fill').style.width = (done / group.length * 100) + '%';
        });
        document.getElementById('progressText').textContent = count + ' / ' + steps.length;
        document.getElementById('progressFill').style.width = (count / steps.length * 100) + '%';
    }
    function setOpenStep(number) {
        if (number !== steps.find(step => step.bible).number) closeExpandedBible();
        openStepNumber = number;
        if (!accordionRoot) return;
        steps.forEach(step => {
            const item = itemFor(step);
            const open = number === step.number;
            item.classList.toggle('open', open);
            item.querySelector('.accordion-trigger').setAttribute('aria-expanded', String(open));
            const panel = item.querySelector('.accordion-panel');
            panel.inert = !open;
            panel.setAttribute('aria-hidden', String(!open));
        });
        syncAccordion();
    }
    function setStepComplete(step, complete) {
        step.ids.forEach(id => {
            card(id)?.classList.toggle('completed', complete);
            completedCards = completedCards.filter(value => value !== id);
            if (complete) completedCards.push(id);
        });
        justCompleted = complete;
        saveProgress();
        justCompleted = false;
        if (complete) {
            const next = steps.find(candidate => candidate.number > step.number && !isStepComplete(candidate));
            setOpenStep(next?.number ?? null);
            const target = itemFor(next || step)?.querySelector('.accordion-trigger');
            target?.focus({ preventScroll: true });
            target?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
        }
    }
    function toggleAccountPanel() {
        const section = document.getElementById('auth-section');
        if (!section) return;
        section.classList.toggle('open');
        if (section.classList.contains('open')) {
        }
        document.querySelector('.account-btn')?.setAttribute('aria-expanded', String(section.classList.contains('open')));
        if (section.classList.contains('open')) section.scrollIntoView({ block: 'nearest' });
    }
    function closeAccountPanel() {
        document.getElementById('auth-section')?.classList.remove('open');
        document.querySelector('.account-btn')?.setAttribute('aria-expanded', 'false');
    }
    function enhanceLayout() {
        if (accordionRoot) return;
        const container = document.querySelector('.container');
        const header = container?.querySelector('.header');
        const progress = container?.querySelector('.progress-bar-container');
        const content = container?.querySelector('.content');
        const reset = container?.querySelector('.reset-section');
        const auth = document.getElementById('auth-section');
        if (!header || !progress || !content || !reset || !auth) return;
        const account = document.createElement('button');
        account.type = 'button'; account.className = 'account-btn';
        account.innerHTML = personIcon;
        account.setAttribute('aria-label', T('study_ui.open_sign_in', 'Open sign in'));
        account.setAttribute('aria-controls', auth.id);
        account.setAttribute('aria-expanded', 'false');
        account.classList.toggle('signed-in', !!window._supabaseUser);
        account.addEventListener('click', toggleAccountPanel);
        // Keep the fallback trigger; the shared overlay hides it once mounted.
        header.append(account);
        phaseRoot = document.createElement('div');
        phaseRoot.className = 'story-phases';
        phases.forEach(([key]) => {
            const phase = document.createElement('div');
            phase.className = 'story-phase'; phase.dataset.phase = key;
            phase.innerHTML = '<div class="story-phase-track" role="progressbar" aria-valuemin="0"><div class="story-phase-fill"></div></div><span class="story-phase-label"></span>';
            phaseRoot.append(phase);
        });
        progress.append(phaseRoot);
        progress.insertAdjacentElement('afterend', auth);
        accordionRoot = document.createElement('main');
        accordionRoot.className = 'accordion-overview';
        steps.forEach(step => accordionRoot.append(createStep(step)));
        content.parentNode.insertBefore(accordionRoot, reset);
        refreshCopy();
        setOpenStep(null);
        new MutationObserver(syncAccordion).observe(content, { subtree: true, attributes: true, attributeFilter: ['class'] });
    }
    // Progress arrived from the account: show it, without a "complete" message.
    window.addEventListener('story:progress-synced', () => {
        initializeProgress();
        document.querySelectorAll('.content .card').forEach(node => node.classList.toggle('completed', completedCards.includes(node.dataset.card)));
        document.querySelectorAll('.content .step-dot').forEach(dot => dot.classList.toggle('completed', !!stepProgress[dot.closest('.card').dataset.card]?.includes(dot.dataset.step)));
        syncAccordion();
    });
    const originalResetAll = window.resetAll;
    window.resetAll = function () {
        if (originalResetAll() !== true) return;
        closeExpandedBible();
        setOpenStep(null);
    };
    window.updateProgress = function () {
        syncAccordion();
        if (justCompleted && steps.every(isStepComplete)) showNotification(T('common.study_complete', 'Study complete'));
    };
    window.openAuthPanel = toggleAccountPanel;
    window.closeAuthPanel = closeAccountPanel;
    window.addEventListener('i18n:ready', function () {
        enhanceLayout();
        refreshCopy();
    });
    document.addEventListener('DOMContentLoaded', function () {
        if (window.i18n?.isReady) enhanceLayout();
        else setTimeout(enhanceLayout, 600);
    }, { once: true });
})();
