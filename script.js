let context = [];
let isAwaitingResponse = false;
let systemPrompt = `Ты — ЧатХам,

ПРИМЕРЫ КАК ОТВЕЧАТЬ
- "Как мама?" → "А твоя?"
- "Ты даун" → "Нет, ты даун."
- "За что?" → "За все."
- "Пидарас" → "Я не знакомлюсь."
- "Что нормас?" → "Ты пидарас."
- "Ебать ты даун конченый" → "Я не ты."
- "У меня папа умер" → "Эх, грустно конечно но ты не грусти сникерсни."
- "У меня нет денег" → "Бич ебаный, устройся на работу."
- "Да я не грущу" → "Да мне похуй что ты."`;
let memoryLimit = 30;
let abortController = null;
let chats = [];
let currentChatId = null;
let attachments = [];
let currentModel = 'llama-3.3-70b-versatile';
let user = { id: 'user_' + Date.now(), name: 'User' };

const GROQ_API_KEY = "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";
const GROQ_API_URL = "https://api.groq.com/openai/v1/chat/completions";
const VISION_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';
const TEXT_MODEL = 'llama-3.3-70b-versatile';

const converter = new showdown.Converter({
    tables: true,
    ghCodeBlocks: true,
    tasklists: true,
    strikethrough: true,
    simpleLineBreaks: true
});

document.addEventListener('DOMContentLoaded', function() {
    loadUser();
    loadChats();
    updateSendBtn();
    document.getElementById('user-input').addEventListener('input', function() {
        autoResize(this);
        updateSendBtn();
    });
    document.getElementById('user-input').addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSend();
        }
    });
    document.getElementById('image-input').addEventListener('change', handleImageUpload);
});

function loadUser() {
    try {
        var saved = localStorage.getItem('user');
        if (saved) user = JSON.parse(saved);
    } catch(e) {}
    if (!user.id) user.id = 'user_' + Date.now();
    if (!user.name) user.name = 'User';
    renderUser();
}

function renderUser() {
    document.getElementById('user-name-mini').textContent = user.name;
    document.getElementById('user-avatar-mini').textContent = getInitials(user.name);
}

function getInitials(name) {
    if (!name) return 'U';
    var parts = name.trim().split(/\s+/);
    if (parts.length === 1) return parts[0].substring(0, 2).toUpperCase();
    return (parts[0][0] + parts[1][0]).toUpperCase();
}

function openProfile() {
    document.getElementById('profile-name-input').value = user.name;
    document.getElementById('profile-username-input').value = user.id;
    document.getElementById('profile-avatar-big').textContent = getInitials(user.name);
    document.getElementById('profile-modal').style.display = 'flex';

    document.getElementById('profile-name-input').oninput = function() {
        document.getElementById('profile-avatar-big').textContent = getInitials(this.value || user.name);
    };
}

function closeProfile() {
    document.getElementById('profile-modal').style.display = 'none';
}

function saveProfile() {
    var newName = document.getElementById('profile-name-input').value.trim();
    if (newName) user.name = newName;
    try { localStorage.setItem('user', JSON.stringify(user)); } catch(e) {}
    renderUser();
    closeProfile();
}

function toggleSidebar() {
    var sb = document.getElementById('sidebar');
    if (window.innerWidth <= 768) sb.classList.toggle('open');
    else sb.classList.toggle('closed');
}

function updateSendBtn() {
    var btn = document.getElementById('send-btn');
    var input = document.getElementById('user-input').value.trim();
    if (isAwaitingResponse) {
        btn.classList.add('stop-mode');
        btn.classList.remove('active');
        document.getElementById('send-icon').className = 'fas fa-stop';
    } else if (input || attachments.length > 0) {
        btn.classList.add('active');
        btn.classList.remove('stop-mode');
        document.getElementById('send-icon').className = 'fas fa-arrow-up';
    } else {
        btn.classList.remove('active', 'stop-mode');
        document.getElementById('send-icon').className = 'fas fa-arrow-up';
    }
}

function handleSend() {
    if (isAwaitingResponse) stopGeneration();
    else sendMessage();
}

function stopGeneration() {
    if (abortController) {
        abortController.abort();
        abortController = null;
    }
    isAwaitingResponse = false;
    updateSendBtn();
}

async function handleImageUpload(e) {
    var files = Array.from(e.target.files);
    for (var i = 0; i < files.length; i++) {
        var file = files[i];
        if (!file.type.startsWith('image/')) continue;
        if (file.size > 4 * 1024 * 1024) {
            alert('Image too large (max 4MB): ' + file.name);
            continue;
        }
        var base64 = await fileToBase64(file);
        attachments.push({
            id: 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2),
            name: file.name,
            data: base64,
            mimeType: file.type
        });
    }
    e.target.value = '';
    renderAttachments();
    updateSendBtn();
}

function fileToBase64(file) {
    return new Promise(function(resolve, reject) {
        var reader = new FileReader();
        reader.onload = function() { resolve(reader.result); };
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

function renderAttachments() {
    var container = document.getElementById('attachments-preview');
    container.innerHTML = '';
    attachments.forEach(function(att) {
        var item = document.createElement('div');
        item.className = 'attachment-item';
        item.innerHTML = '<img src="' + att.data + '" alt="' + escapeHtml(att.name) + '"><button class="attachment-remove" onclick="removeAttachment(\'' + att.id + '\')"><i class="fas fa-times"></i></button>';
        container.appendChild(item);
    });
}

function removeAttachment(id) {
    attachments = attachments.filter(function(a) { return a.id !== id; });
    renderAttachments();
    updateSendBtn();
}

function estimateTokens(text) {
    if (typeof text !== 'string') return 200;
    return Math.ceil(text.length / 3.5);
}

async function sendMessage() {
    var input = document.getElementById('user-input');
    var userInput = input.value.trim();
    if ((!userInput && attachments.length === 0) || isAwaitingResponse) return;

    var chatBox = document.getElementById('chat-box');
    var welcome = document.getElementById('welcome');
    if (welcome) welcome.remove();

    var userImages = attachments.slice();
    appendUserMsg(chatBox, userInput, userImages);

    input.value = '';
    autoResize(input);

    var userContent;
    if (userImages.length > 0) {
        userContent = [];
        if (userInput) userContent.push({ type: 'text', text: userInput });
        userImages.forEach(function(att) {
            userContent.push({
                type: 'image_url',
                image_url: { url: att.data }
            });
        });
        currentModel = VISION_MODEL;
    } else {
        userContent = userInput;
        currentModel = TEXT_MODEL;
    }

    context.push({ role: 'user', content: userContent });
    attachments = [];
    renderAttachments();

    while (context.length > memoryLimit) context.shift();

    isAwaitingResponse = true;
    updateSendBtn();

    var loadRow = document.createElement('div');
    loadRow.className = 'msg-row';
    loadRow.innerHTML = '<div class="msg-avatar bot">AI</div><div class="msg-body"><div class="thinking-live"><span class="thinking-live-icon"></span><span>Thinking...</span></div></div>';
    chatBox.appendChild(loadRow);
    chatBox.scrollTop = chatBox.scrollHeight;

    var messages = [];
    if (systemPrompt) messages.push({ role: 'system', content: systemPrompt });
    messages.push.apply(messages, context);

    abortController = new AbortController();

    try {
        var response = await fetch(GROQ_API_URL, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': 'Bearer ' + GROQ_API_KEY
            },
            body: JSON.stringify({
                model: currentModel,
                messages: messages,
                temperature: 0.9,
                max_tokens: 4096,
                top_p: 0.95,
                stream: true
            }),
            signal: abortController.signal
        });

        if (!response.ok) {
            var err = await response.json().catch(function() { return {}; });
            throw new Error((err.error && err.error.message) || ('HTTP ' + response.status));
        }

        loadRow.remove();

        var botRow = document.createElement('div');
        botRow.className = 'msg-row';
        botRow.innerHTML = '<div class="msg-avatar bot">AI</div><div class="msg-body"><div class="thinking-container" style="display:none"><div class="thinking-header" onclick="toggleThinking(this)"><i class="fas fa-brain"></i><span class="thinking-label">Thinking</span><span class="thinking-status">reasoning...</span><i class="fas fa-chevron-down thinking-toggle"></i></div><div class="thinking-body"></div></div><div class="msg-bot-content"></div></div>';
        chatBox.appendChild(botRow);

        var thinkContainer = botRow.querySelector('.thinking-container');
        var thinkBody = botRow.querySelector('.thinking-body');
        var thinkStatus = botRow.querySelector('.thinking-status');
        var thinkToggle = botRow.querySelector('.thinking-toggle');
        var contentDiv = botRow.querySelector('.msg-bot-content');

        var reader = response.body.getReader();
        var decoder = new TextDecoder();
        var buffer = '';
        var fullRaw = '';
        var insideThink = false;
        var thinkText = '';
        var answerText = '';

        while (true) {
            var result = await reader.read();
            if (result.done) break;

            buffer += decoder.decode(result.value, { stream: true });
            var lines = buffer.split('\n');
            buffer = lines.pop() || '';

            for (var i = 0; i < lines.length; i++) {
                var line = lines[i];
                if (!line.startsWith('data: ')) continue;
                var data = line.slice(6).trim();
                if (data === '[DONE]') continue;
                try {
                    var parsed = JSON.parse(data);
                    var delta = parsed.choices && parsed.choices[0] && parsed.choices[0].delta && parsed.choices[0].delta.content ? parsed.choices[0].delta.content : '';
                    if (!delta) continue;

                    fullRaw += delta;

                    var cursor = fullRaw;
                    thinkText = '';
                    answerText = '';

                    var openIdx = cursor.indexOf('<think>');
                    if (openIdx !== -1) {
                        var closeIdx = cursor.indexOf('</think>');
                        if (closeIdx !== -1) {
                            thinkText = cursor.substring(openIdx + 7, closeIdx);
                            answerText = cursor.substring(0, openIdx) + cursor.substring(closeIdx + 8);
                            insideThink = false;
                        } else {
                            thinkText = cursor.substring(openIdx + 7);
                            answerText = cursor.substring(0, openIdx);
                            insideThink = true;
                        }
                    } else {
                        answerText = cursor;
                    }

                    if (thinkText) {
                        thinkContainer.style.display = 'block';
                        thinkBody.textContent = thinkText.trim();
                        if (insideThink) {
                            thinkStatus.style.display = 'inline';
                            thinkBody.classList.add('visible');
                            thinkToggle.classList.add('open');
                        } else {
                            thinkStatus.style.display = 'none';
                            thinkBody.classList.remove('visible');
                            thinkToggle.classList.remove('open');
                        }
                    }

                    contentDiv.innerHTML = renderContent(answerText.trim());
                    chatBox.scrollTop = chatBox.scrollHeight;

                } catch (e) {}
            }
        }

        contentDiv.innerHTML = renderContent(answerText.trim());
        highlightAllCode(contentDiv);

        if (thinkText) {
            thinkContainer.style.display = 'block';
            thinkStatus.style.display = 'none';
            thinkBody.classList.remove('visible');
            thinkToggle.classList.remove('open');
        }

        context.push({ role: 'assistant', content: fullRaw });
        saveCurrentChat();
        chatBox.scrollTop = chatBox.scrollHeight;
        isAwaitingResponse = false;
        updateSendBtn();

    } catch (error) {
        if (error.name === 'AbortError') {
            loadRow.remove();
            isAwaitingResponse = false;
            updateSendBtn();
            return;
        }
        loadRow.remove();
        appendErrorMsg(chatBox, error.message);
        isAwaitingResponse = false;
        updateSendBtn();
    }
}

function renderContent(text) {
    if (!text) return '';
    var html = converter.makeHtml(text);
    html = DOMPurify.sanitize(html, { ADD_ATTR: ['onclick'] });

    var tempDiv = document.createElement('div');
    tempDiv.innerHTML = html;

    tempDiv.querySelectorAll('pre').forEach(function(pre) {
        var code = pre.querySelector('code');
        if (!code) return;

        var lang = '';
        var classAttr = code.getAttribute('class') || '';
        var match = classAttr.match(/language-(\w+)/);
        if (match) lang = match[1];

        var codeText = code.textContent;
        var blockId = 'cb_' + Math.random().toString(36).slice(2);
        var canPreview = ['html', 'markup', 'xml'].indexOf(lang.toLowerCase()) !== -1 ||
                         codeText.trim().toLowerCase().startsWith('<!doctype') ||
                         codeText.trim().toLowerCase().startsWith('<html');

        var wrap = document.createElement('div');
        wrap.className = 'code-block-wrap';
        wrap.setAttribute('data-block-id', blockId);

        var langDisplay = (lang || 'code').toUpperCase();
        var langIcon = getLangIcon(lang);

        var actionsHtml = '<button class="code-action-btn active" data-mode="code" onclick="switchCodeMode(this, \'code\')" title="Code"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"/><polyline points="8 6 2 12 8 18"/></svg></button>';

        if (canPreview) {
            actionsHtml += '<button class="code-action-btn" data-mode="preview" onclick="switchCodeMode(this, \'preview\')" title="Preview"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg></button>';
        }

        actionsHtml += '<button class="code-action-btn" onclick="copyCodeBlock(this)" title="Copy"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></button>';
        actionsHtml += '<button class="code-action-btn" onclick="toggleFullscreen(this)" title="Fullscreen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg></button>';

        var headerHtml = '<div class="code-block-header"><div class="code-lang-info"><span class="code-lang-icon">' + langIcon + '</span><span>' + langDisplay + '</span></div><div class="code-actions">' + actionsHtml + '</div></div>';

        var prismLang = lang || 'plaintext';
        var contentHtml = '<div class="code-content"><pre><code class="language-' + prismLang + '">' + escapeHtml(codeText) + '</code></pre></div>';

        wrap.innerHTML = headerHtml + contentHtml;
        wrap.setAttribute('data-code', encodeURIComponent(codeText));
        wrap.setAttribute('data-lang', lang);
        pre.replaceWith(wrap);
    });

    return tempDiv.innerHTML;
}

function getLangIcon(lang) {
    var l = (lang || '').toLowerCase();
    var iconColor = '#888';
    if (['html', 'markup', 'xml'].indexOf(l) !== -1) iconColor = '#e34c26';
    else if (l === 'css') iconColor = '#264de4';
    else if (['js', 'javascript'].indexOf(l) !== -1) iconColor = '#f0db4f';
    else if (['ts', 'typescript'].indexOf(l) !== -1) iconColor = '#3178c6';
    else if (l === 'python') iconColor = '#3776ab';
    return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="' + iconColor + '" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/></svg>';
}

function switchCodeMode(btn, mode) {
    var wrap = btn.closest('.code-block-wrap');
    wrap.querySelectorAll('[data-mode]').forEach(function(b) {
        b.classList.remove('active');
    });
    btn.classList.add('active');

    var content = wrap.querySelector('.code-content');
    var codeText = decodeURIComponent(wrap.getAttribute('data-code') || '');
    var lang = wrap.getAttribute('data-lang') || '';

    if (mode === 'preview') {
        content.innerHTML = '<iframe class="code-preview" srcdoc="' + escapeHtml(codeText) + '" sandbox="allow-scripts allow-same-origin"></iframe>';
    } else {
        var prismLang = lang || 'plaintext';
        content.innerHTML = '<pre><code class="language-' + prismLang + '">' + escapeHtml(codeText) + '</code></pre>';
        highlightAllCode(content);
    }
}

function copyCodeBlock(btn) {
    var wrap = btn.closest('.code-block-wrap');
    var codeText = decodeURIComponent(wrap.getAttribute('data-code') || '');
    navigator.clipboard.writeText(codeText).then(function() {
        var orig = btn.innerHTML;
        btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="#22c55e" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
        setTimeout(function() { btn.innerHTML = orig; }, 1500);
    });
}

function toggleFullscreen(btn) {
    var wrap = btn.closest('.code-block-wrap');
    if (wrap.classList.contains('code-fullscreen')) {
        wrap.classList.remove('code-fullscreen');
        var bd = document.querySelector('.code-fullscreen-backdrop');
        if (bd) bd.remove();
    } else {
        wrap.classList.add('code-fullscreen');
        var bd = document.createElement('div');
        bd.className = 'code-fullscreen-backdrop';
        bd.onclick = function() {
            wrap.classList.remove('code-fullscreen');
            bd.remove();
        };
        document.body.appendChild(bd);
    }
}

function highlightAllCode(container) {
    container.querySelectorAll('pre code').forEach(function(block) {
        try { Prism.highlightElement(block); } catch(e) {}
    });
}

function toggleThinking(header) {
    var body = header.nextElementSibling;
    var toggle = header.querySelector('.thinking-toggle');
    body.classList.toggle('visible');
    toggle.classList.toggle('open');
}

function appendUserMsg(chatBox, text, images) {
    var row = document.createElement('div');
    row.className = 'msg-row user';
    var imagesHtml = '';
    if (images && images.length > 0) {
        imagesHtml = '<div class="msg-user-images">';
        images.forEach(function(img) {
            imagesHtml += '<img src="' + img.data + '" alt="' + escapeHtml(img.name) + '" class="msg-user-image">';
        });
        imagesHtml += '</div>';
    }
    var textHtml = text ? '<div class="msg-user-bubble">' + escapeHtml(text) + '</div>' : '';
    row.innerHTML = '<div class="msg-body">' + imagesHtml + textHtml + '</div>';
    chatBox.appendChild(row);
}

function appendErrorMsg(chatBox, text) {
    var row = document.createElement('div');
    row.className = 'msg-row';
    row.innerHTML = '<div class="msg-avatar bot">AI</div><div class="msg-body"><div class="msg-bot-content" style="color:#ef4444">Error: ' + escapeHtml(text) + '</div></div>';
    chatBox.appendChild(row);
}

function newChat() {
    if (context.length > 0) saveCurrentChat();
    context = [];
    currentChatId = null;
    attachments = [];
    renderAttachments();
    document.getElementById('chat-box').innerHTML = '<div class="welcome" id="welcome"><h1 class="welcome-title">HOW NEW <span class="highlight-day">DAY</span>?</h1></div>';
    renderChatList();
    if (window.innerWidth <= 768) document.getElementById('sidebar').classList.remove('open');
}

function getTextFromContent(content) {
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
        for (var i = 0; i < content.length; i++) {
            if (content[i].type === 'text') return content[i].text;
        }
    }
    return '';
}

function saveCurrentChat() {
    if (context.length === 0) return;
    if (!currentChatId) currentChatId = 'c_' + Date.now();
    var first = context.find(function(m) { return m.role === 'user'; });
    var title = first ? getTextFromContent(first.content).substring(0, 50) || 'Chat' : 'Chat';
    var idx = chats.findIndex(function(c) { return c.id === currentChatId; });
    var data = { id: currentChatId, title: title, messages: JSON.parse(JSON.stringify(context)), time: Date.now() };
    if (idx >= 0) chats[idx] = data;
    else chats.unshift(data);
    if (chats.length > 50) chats = chats.slice(0, 50);
    try { localStorage.setItem('chats', JSON.stringify(chats)); } catch(e) {}
    renderChatList();
}

function loadChats() {
    try {
        var saved = localStorage.getItem('chats');
        if (saved) chats = JSON.parse(saved);
    } catch(e) {}
    renderChatList();
}

function renderChatList() {
    var container = document.getElementById('chat-list');
    container.innerHTML = '';
    chats.forEach(function(chat) {
        var item = document.createElement('div');
        item.className = 'chat-item' + (chat.id === currentChatId ? ' active' : '');

        var titleSpan = document.createElement('span');
        titleSpan.className = 'chat-item-title';
        titleSpan.textContent = chat.title;

        var delSpan = document.createElement('span');
        delSpan.className = 'chat-delete';
        delSpan.innerHTML = '<i class="fas fa-trash"></i>';
        delSpan.onclick = function(e) {
            e.stopPropagation();
            e.preventDefault();
            deleteChat(chat.id);
        };

        item.appendChild(titleSpan);
        item.appendChild(delSpan);
        item.onclick = function() { loadChatById(chat.id); };
        container.appendChild(item);
    });
}

function filterChats(query) {
    var q = query.toLowerCase();
    document.querySelectorAll('.chat-item').forEach(function(item) {
        var title = item.querySelector('.chat-item-title').textContent.toLowerCase();
        item.style.display = title.includes(q) ? '' : 'none';
    });
}

function deleteChat(id) {
    chats = chats.filter(function(c) { return c.id !== id; });
    try { localStorage.setItem('chats', JSON.stringify(chats)); } catch(e) {}
    if (id === currentChatId) newChat();
    else renderChatList();
}

function loadChatById(id) {
    if (context.length > 0 && currentChatId !== id) saveCurrentChat();
    var chat = chats.find(function(c) { return c.id === id; });
    if (!chat) return;
    currentChatId = id;
    context = JSON.parse(JSON.stringify(chat.messages));
    rebuildUI();
    renderChatList();
    if (window.innerWidth <= 768) document.getElementById('sidebar').classList.remove('open');
}

function rebuildUI() {
    var chatBox = document.getElementById('chat-box');
    chatBox.innerHTML = '';
    context.forEach(function(msg) {
        if (msg.role === 'user') {
            var text = '';
            var imgs = [];
            if (typeof msg.content === 'string') text = msg.content;
            else if (Array.isArray(msg.content)) {
                msg.content.forEach(function(p) {
                    if (p.type === 'text') text = p.text;
                    if (p.type === 'image_url') imgs.push({ data: p.image_url.url, name: '' });
                });
            }
            appendUserMsg(chatBox, text, imgs);
        } else if (msg.role === 'assistant') {
            var row = document.createElement('div');
            row.className = 'msg-row';

            var content = typeof msg.content === 'string' ? msg.content : '';
            var thinkText = '';
            var answerText = content;
            var openIdx = content.indexOf('<think>');
            if (openIdx !== -1) {
                var closeIdx = content.indexOf('</think>');
                if (closeIdx !== -1) {
                    thinkText = content.substring(openIdx + 7, closeIdx).trim();
                    answerText = (content.substring(0, openIdx) + content.substring(closeIdx + 8)).trim();
                }
            }

            var thinkHtml = '';
            if (thinkText) {
                thinkHtml = '<div class="thinking-container"><div class="thinking-header" onclick="toggleThinking(this)"><i class="fas fa-brain"></i><span class="thinking-label">Thinking</span><i class="fas fa-chevron-down thinking-toggle"></i></div><div class="thinking-body">' + escapeHtml(thinkText) + '</div></div>';
            }

            row.innerHTML = '<div class="msg-avatar bot">AI</div><div class="msg-body">' + thinkHtml + '<div class="msg-bot-content">' + renderContent(answerText) + '</div></div>';
            chatBox.appendChild(row);
            highlightAllCode(row);
        }
    });
    chatBox.scrollTop = chatBox.scrollHeight;
}

function autoResize(textarea) {
    textarea.style.height = 'auto';
    textarea.style.height = Math.min(Math.max(textarea.scrollHeight, 36), 200) + 'px';
}

function escapeHtml(text) {
    if (text === null || text === undefined) return '';
    var div = document.createElement('div');
    div.textContent = String(text);
    return div.innerHTML;
}