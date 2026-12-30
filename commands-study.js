// Signed in, progress also follows the account (story-progress.js).
const accountSync = import('/story-progress.js').catch(() => null);
function syncToAccount() { accountSync.then(m => m?.changed()); }

(function () {
    // All commands share the UI; each page retains its own source cards and progress.
    const commandLabel = document.body.dataset.commandLabel || '';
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
    const steps = [
        { section: 'lookback', primary: 'care', ids: ['care', 'worship'], icon: 'love-icon.webp', title: 'Care & Worship', legacy: 1 },
        { section: 'lookback', primary: 'accountability', ids: ['accountability'], icon: 'repent-icon.webp', title: 'Follow & Fish', legacy: 3 },
        { section: 'lookback', primary: 'vision', ids: ['vision'], icon: 'vision-icon.jpg', title: 'Vision', titleKey: 'cmd_study.steps.4.title', legacy: 4 },
        { section: 'lookup', primary: 'teaching', ids: ['teaching'], icon: 'word-icon.webp', title: 'Hear the Story', titleKey: 'story_study.steps.3.title', bible: true, legacy: 5 },
        { section: 'lookup', primary: 'discuss-god', ids: ['discuss-god', 'discuss-people', 'pray-listen', 'discuss-obey'], icon: 'word-icon.webp', title: 'Discover & Obey', titleKey: 'story_study.steps.4.title', legacy: 5 },
        { section: 'lookforward', primary: 'practice', ids: ['practice'], icon: 'go-make-disciples-icon.webp', title: 'Practice', titleKey: 'common.practice_title', legacy: 6 },
        { section: 'lookforward', primary: 'goals', ids: ['goals'], icon: 'repent-icon.webp', title: 'Follow & Fish', legacy: 7 },
        { section: 'lookforward', primary: 'commission', ids: ['commission'], icon: 'pray-icon.webp', title: 'Commission with Prayer', titleKey: 'cmd_study.steps.8.title', legacy: 8 }
    ].map((step, index) => ({ ...step, number: index + 1 }));
    let accordionRoot, phaseRoot, openStepNumber = null;
    let wasComplete = false, studyReady = false;
    let quiet = false;
    window.addEventListener('load', () => setTimeout(() => { studyReady = true; }, 800), { once: true });

    const personIcon = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="4"/><path d="M4.5 21c.6-4 3.7-6.5 7.5-6.5s6.9 2.5 7.5 6.5"/></svg>';
    const checkIcon = '<svg class="story-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4 4 10-10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    const chevron = '<span class="accordion-chevron" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m6.5 9 5.5 5.5L17.5 9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>';
    const card = id => document.querySelector('.content [data-card="' + id + '"]');
    const isStepComplete = step => step.ids.every(id => card(id)?.classList.contains('completed'));
    const itemFor = step => accordionRoot?.querySelector('[data-step="' + step.number + '"]');
    const lang = () => window.i18n?.getLang?.() || 'en';
    const titleFor = step => {
        if (lang() === 'en') return step.title;
        if (step.primary === 'care') return T('common.care_story_title', 'Care') + ' & ' + T('common.worship_title', 'Worship');
        if (step.titleKey) return T(step.titleKey, step.title);
        const flow = RAW('cmd_study.steps.' + step.legacy + '.flow');
        const follow = flow?.[0]?.[0];
        const fish = flow?.[1]?.[0];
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
    function textOnly(value) {
        const template = document.createElement('template');
        template.innerHTML = String(value || '');
        template.content.querySelectorAll('a').forEach(a => a.remove());
        return template.content.textContent.trim();
    }
    function addLink(parent, label, href) {
        const a = document.createElement('a');
        a.className = 'command-inline-link';
        a.textContent = label;
        a.href = href;
        a.target = '_blank'; a.rel = 'noopener';
        parent.append(a);
    }
    function addBulletList(parent, prompts) {
        const list = document.createElement('ul');
        list.className = 'command-discovery-list';
        for (const prompt of prompts) {
            const item = document.createElement('li');
            item.textContent = prompt;
            list.append(item);
        }
        parent.append(list);
    }
    function addBulletGroup(parent, title, icon, prompts) {
        const group = document.createElement('div');
        group.className = 'command-bullet-group';
        const header = document.createElement('div');
        header.className = 'command-bullet-heading';
        const image = document.createElement('img');
        image.src = ICONS + icon;
        image.alt = '';
        image.width = 24;
        image.height = 24;
        const label = document.createElement('span');
        label.textContent = title;
        header.append(image, label);
        const list = document.createElement('ul');
        for (const prompt of prompts) {
            const item = document.createElement('li');
            item.textContent = prompt;
            list.append(item);
        }
        group.append(header, list);
        parent.append(group);
    }
    function addPrompts(step, before, after) {
        // The two reading sources are separate from translated prompt text.
        before.replaceChildren();
        after.replaceChildren();
        const en = lang() === 'en';
        const flow = RAW('cmd_study.steps.' + step.legacy + '.flow') || [];
        const useFlow = (fallbacks) => (en ? fallbacks : flow.map(row => textOnly(row[1]))).forEach(text => addPrompt(before, text));
        if (step.primary === 'care') {
            const worship = RAW('cmd_study.steps.2.flow') || [];
            addBulletGroup(before, T('common.care_story_title', 'Care'), 'love-icon.webp',
                en ? ['How is everyone doing?', 'Care for one another and pray as needed.'] : flow.map(row => textOnly(row[1])));
            addBulletGroup(before, T('common.worship_title', 'Worship'), 'worship-icon.webp',
                en ? ['Praise God together.', 'Give toward needs.', 'Share the Lord’s Supper.'] : worship.map(row => textOnly(row[1])));
        } else if (step.primary === 'accountability') {
            addBulletList(before, en ? ['How did you obey Jesus?', 'Who did you share with?'] : flow.map(row => textOnly(row[1])));
            const localized = document.createElement('template');
            localized.innerHTML = flow[1]?.[1] || '';
            const link = localized.content.querySelector('a');
            addLink(before, link?.textContent.trim() || 'Open Conversation Box ↗', '/conversation-box.html');
        } else if (step.primary === 'vision') {
            addPrompt(before, en ? 'Read Acts 2:36–47.' : T('cmd_study.steps.4.reference', 'Acts 2:36–47'));
            addPrompt(before, en ? 'Be a part of a church and start a church.' : T('cmd_study.steps.4.intro', 'Be a part of a church and start a church.'));
            const button = document.createElement('button');
            button.type = 'button'; button.className = 'command-inline-link';
            button.textContent = T('study_ui.view_church_circle', 'View Church Circle');
            button.addEventListener('click', showVisionPopup);
            before.append(button);
        } else if (step.bible) {
            addPrompt(before, en ? (commandLabel ? 'Leader: read the command and tell the story from memory.' : 'Leader: tell the story from memory.') : (commandLabel ? textOnly(flow[0]?.[1]) : T('common.tell_story_title', 'Tell the Story')));
            const read = before.closest('ol').querySelector('.story-read-instruction');
            read.textContent = en ? 'Read the story together.' : textOnly(flow[1]?.[1]);
            addPrompt(after, en ? 'Retell the story in your own words.' : textOnly(flow[2]?.[1]));
        } else if (step.primary === 'discuss-god') {
            addBulletList(before, en ? ['What do we learn about God?', 'What do we learn about people?', 'Pray and listen.', 'How will you obey?'] : flow.slice(3).map(row => textOnly(row[1])));
        } else if (step.primary === 'practice') {
            useFlow(['Practice sharing the 3 Circles gospel tool.']);
            addLink(before, T('common.practice_3circles_title', 'Open 3 Circles') + ' ↗', '/3-circles.html');
        } else if (step.primary === 'goals') {
            addBulletList(before, en ? ['What is Jesus asking you to obey?', 'Who needs to hear this story?'] : flow.map(row => textOnly(row[1])));
        } else {
            useFlow(['Pray for one another.', 'Send one another out to obey Jesus.']);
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
            instructions.innerHTML = '<li><div class="story-before"></div></li><li class="story-read"><p class="story-prompt story-read-instruction"></p></li><li class="story-after"></li>';
            body.prepend(instructions);
            const commandSource = document.querySelector('#command-reading-source .bible-text');
            if (commandSource) {
                const details = document.createElement('details');
                details.className = 'command-reading';
                const summary = document.createElement('summary');
                summary.className = 'command-inline-link';
                const localizedHeader = document.querySelector('.header .scripture')?.textContent || '';
                const firstPart = localizedHeader.split('|')[0];
                const localizedReference = firstPart.includes(':') ? firstPart.slice(firstPart.indexOf(':') + 1).trim() : '';
                summary.textContent = (lang() === 'en' ? commandLabel : localizedReference || window.i18n?.reference?.(commandLabel) || commandLabel) + (lang() === 'ur' ? ' (OUCV)' : ' (CSB)');
                details.append(summary, commandSource);
                instructions.firstElementChild.append(details);
            }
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
            label.textContent = T('nav.back_commands', 'Commands of Christ').replace(/^[\s←→‹›«»]+/u, '').trim();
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
        document.getElementById('next-command-panel')?.classList.toggle('visible', count === steps.length);
        const complete = count === steps.length;
        if (complete && !wasComplete && studyReady && !quiet) showNotification(T('common.study_complete', 'Study complete'));
        wasComplete = complete;
    }
    function setOpenStep(number) {
        if (number !== steps.find(step => step.bible).number) {
            closeExpandedBible();
            document.querySelector('.command-reading')?.removeAttribute('open');
        }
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
        if (step.primary === 'teaching') {
            stepProgress.teaching = complete ? ['1', '2', '3'] : [];
            card('teaching')?.querySelectorAll('.step-dot').forEach(dot => dot.classList.toggle('completed', complete));
        }
        saveProgress();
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
        quiet = true;
        syncAccordion();
        quiet = false;
    });
    const originalResetAll = window.resetAll;
    window.resetAll = function () {
        if (originalResetAll() !== true) return;
        closeExpandedBible();
        setOpenStep(null);
    };
    window.updateProgress = syncAccordion;
    window.openAuthPanel = toggleAccountPanel;
    window.closeAuthPanel = closeAccountPanel;
    window.addEventListener('i18n:ready', function () {
        enhanceLayout();
        refreshCopy();
    });
    document.addEventListener('DOMContentLoaded', function () {
        if (window.i18n?.isReady) enhanceLayout();
        else if (!window.i18n) setTimeout(enhanceLayout, 600);
    }, { once: true });
})();
