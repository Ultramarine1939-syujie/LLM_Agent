const chatEl = document.getElementById('chat');
const msgEl = document.getElementById('message');
const sendBtn = document.getElementById('send-btn');
const fileInput = document.getElementById('file-input');
const statusEl = document.getElementById('status');
const inputInnerEl = document.getElementById('input-inner');
const promptToolbar = document.getElementById('prompt-toolbar');
const promptListEl = document.getElementById('prompt-list');
const promptLabelInput = document.getElementById('prompt-label');
const promptTextInput = document.getElementById('prompt-text');
const addPromptBtn = document.getElementById('add-prompt-btn');
const clearPromptBtn = document.getElementById('clear-prompt-btn');
const rightPanel = document.getElementById('right-panel');
const rightPanelToggle = document.getElementById('right-panel-toggle');
const sidebar = document.getElementById('sidebar');
const sidebarToggle = document.getElementById('sidebar-toggle');
const sidebarClose = document.getElementById('sidebar-close');
const newChatBtn = document.getElementById('new-chat-btn');
const chatList = document.getElementById('chat-list');
const inputBar = document.querySelector('.input-bar');
const searchInput = document.getElementById('search-input');
const dateFromInput = document.getElementById('date-from');
const dateToInput = document.getElementById('date-to');
const tagFilterInput = document.getElementById('tag-filter');
const manageBody = document.getElementById('manage-body');
const manageToggle = document.getElementById('manage-toggle');
const manageHeader = document.getElementById('manage-header');
const rightPanelFloatingToggle = document.getElementById('right-panel-floating-toggle');
const providerSelect = document.getElementById('provider-select');
const modelSelect = document.getElementById('model-select');
const temperatureRange = document.getElementById('temperature-range');
const maxTokensRange = document.getElementById('max-tokens-range');
const temperatureValue = document.getElementById('temperature-value');
const maxTokensValue = document.getElementById('max-tokens-value');
const tokenEstimateEl = document.getElementById('token-estimate');
const tokenUsageEl = document.getElementById('token-usage');
const controlBar = document.getElementById('model-panel');
const controlBody = document.getElementById('control-body');
const controlToggle = document.getElementById('control-toggle');
const historyEnabledInput = document.getElementById('history-enabled');
const historyLimitInput = document.getElementById('history-limit');

const MAX_HISTORY_MESSAGES = 12; // 默认最大历史条数（可被配置覆盖）

let pendingFiles = [];
let currentChatId = null;
let chats = [];
let activeStreamController = null;
let promptTemplates = [];
let providerOptions = [];
let currentProvider = null;
let currentModel = null;
let currentTemperature = 0.7;
let currentMaxTokens = 1024;
let historyEnabled = true;
let historyLimit = MAX_HISTORY_MESSAGES;

const typingIndicatorHTML = `
  <span class="typing-indicator">
    <span></span><span></span><span></span>
  </span>
`;

const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'gif'];
const TEXTAREA_MAX_HEIGHT = 260;
const DEFAULT_PROMPT_TEMPLATES = [
  { id: 'tpl-summary', label: '总结', text: '请帮我总结以下内容的要点：' },
  { id: 'tpl-polish', label: '润色', text: '请润色下面的文字，使其更流畅：' },
  { id: 'tpl-translate', label: '翻译', text: '请将以下内容翻译为英文：' },
  { id: 'tpl-comment', label: '生成代码注释', text: '为下面的代码补充中文注释：' },
];

function updateTokenEstimate() {
  if (!tokenEstimateEl) return;
  const text = msgEl?.value || '';
  const estimate = Math.max(1, Math.ceil(text.length / 2));
  tokenEstimateEl.textContent = estimate;
}

function updateTokenUsageDisplay(usage) {
  if (!tokenUsageEl) return;
  if (!usage) {
    tokenUsageEl.textContent = '-';
    return;
  }
  const prefix = usage.estimated ? '≈' : '';
  const prompt = usage.prompt_tokens ?? '-';
  const completion = usage.completion_tokens ?? '-';
  const total = usage.total_tokens ?? '-';
  tokenUsageEl.textContent = `${prefix}${total} (提示: ${prompt} / 回复: ${completion})`;
}

function syncSliderValues() {
  if (temperatureRange && temperatureValue) {
    temperatureRange.value = currentTemperature;
    temperatureValue.textContent = Number(currentTemperature).toFixed(2);
  }
  if (maxTokensRange && maxTokensValue) {
    maxTokensRange.value = currentMaxTokens;
    maxTokensValue.textContent = currentMaxTokens;
  }
}

function renderModelOptions(providerName) {
  if (!modelSelect) return;
  modelSelect.innerHTML = '';
  const target = providerOptions.find(p => p.provider === providerName);
  const models = target?.models?.length ? target.models : (target?.default_model ? [target.default_model] : []);
  const usable = target ? target.has_api_key !== false : true;
  models.forEach(m => {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m;
    modelSelect.appendChild(opt);
  });
  currentModel = models.includes(currentModel) ? currentModel : (models[0] || null);
  if (currentModel) {
    modelSelect.value = currentModel;
  }
  modelSelect.disabled = !usable || models.length === 0;
}

function renderProviderOptions() {
  if (!providerSelect) return;
  providerSelect.innerHTML = '';
  providerOptions.forEach(item => {
    const opt = document.createElement('option');
    opt.value = item.provider;
    const desc = item.default_model ? `${item.provider} · ${item.default_model}` : item.provider;
    if (item.has_api_key === false) {
      opt.textContent = `${desc}（缺少 API Key）`;
      opt.disabled = true;
    } else {
      opt.textContent = desc;
    }
    providerSelect.appendChild(opt);
  });
  if (currentProvider) {
    providerSelect.value = currentProvider;
  }
  renderModelOptions(providerSelect.value);
}

function buildHistoryPayload(limit = historyLimit) {
  const chat = chats.find(c => c.id === currentChatId);
  if (!chat || !Array.isArray(chat.messages)) return [];
  const sliced = chat.messages.slice(-limit);
  return sliced
    .map(m => {
      if (!m || !m.role || typeof m.text !== 'string') return null;
      if (m.role !== 'user' && m.role !== 'assistant') return null;
      return { role: m.role, text: m.text };
    })
    .filter(Boolean);
}

async function loadModelConfig() {
  try {
    const resp = await fetch('/api/config');
    const data = await resp.json();
    providerOptions = data.providers || [];
    currentProvider = data.default_provider || providerOptions[0]?.provider || null;
    currentModel = data.default_model || providerOptions[0]?.default_model || providerOptions[0]?.models?.[0] || null;
    currentTemperature = data.defaults?.temperature ?? currentTemperature;
    currentMaxTokens = data.defaults?.max_tokens ?? currentMaxTokens;
    historyEnabled = data.defaults?.history_enabled ?? historyEnabled;
    historyLimit = data.defaults?.history_limit ?? historyLimit;
  } catch (err) {
    console.error('加载模型配置失败:', err);
  } finally {
    renderProviderOptions();
    syncSliderValues();
    updateTokenEstimate();
    if (historyEnabledInput) {
      historyEnabledInput.checked = !!historyEnabled;
    }
    if (historyLimitInput) {
      historyLimitInput.value = historyLimit;
    }
  }
}

function bindModelControls() {
  if (controlBar && controlToggle && controlBody) {
    const setCollapsed = (collapsed) => {
      controlBar.classList.toggle('collapsed', collapsed);
      controlToggle.textContent = collapsed ? '展开' : '收起';
      controlToggle.setAttribute('aria-expanded', (!collapsed).toString());
      if (collapsed) {
        controlBody.style.paddingTop = '0';
        controlBody.style.paddingBottom = '0';
      } else {
        controlBody.style.paddingTop = '';
        controlBody.style.paddingBottom = '';
      }
    };
    setCollapsed(false);
    controlToggle.addEventListener('click', () => {
      const collapsed = controlBar.classList.contains('collapsed');
      setCollapsed(!collapsed);
    });
  }
  if (providerSelect) {
    providerSelect.addEventListener('change', () => {
      currentProvider = providerSelect.value || null;
      renderModelOptions(currentProvider);
    });
  }
  if (modelSelect) {
    modelSelect.addEventListener('change', () => {
      currentModel = modelSelect.value || null;
    });
  }
  if (temperatureRange) {
    temperatureRange.addEventListener('input', () => {
      currentTemperature = parseFloat(temperatureRange.value) || 0;
      syncSliderValues();
    });
  }
  if (maxTokensRange) {
    maxTokensRange.addEventListener('input', () => {
      currentMaxTokens = parseInt(maxTokensRange.value, 10) || currentMaxTokens;
      syncSliderValues();
    });
  }
  if (historyEnabledInput) {
    historyEnabledInput.addEventListener('change', () => {
      historyEnabled = !!historyEnabledInput.checked;
    });
  }
  if (historyLimitInput) {
    historyLimitInput.addEventListener('change', () => {
      const val = parseInt(historyLimitInput.value, 10);
      if (!Number.isNaN(val) && val >= 0) {
        historyLimit = val;
      }
    });
  }
}

function getChatTitleById(chatId) {
  const chat = chats.find(c => c.id === chatId);
  return chat ? (chat.title || '对话') : '对话';
}

function setRightPanelCollapsed(collapsed) {
  if (!rightPanel) return;
  if (collapsed) {
    rightPanel.classList.add('collapsed');
  } else {
    rightPanel.classList.remove('collapsed');
  }
  const icon = collapsed ? '⟩' : '⟨';
  if (rightPanelToggle) rightPanelToggle.textContent = icon;
  if (rightPanelFloatingToggle) rightPanelFloatingToggle.textContent = icon;
}

function toggleRightPanel() {
  const collapsed = rightPanel.classList.contains('collapsed');
  setRightPanelCollapsed(!collapsed);
}

function isImageFile(file) {
  if (!file) return false;
  const name = (file.name || '').toLowerCase();
  const ext = name.split('.').pop();
  return IMAGE_EXTS.includes(ext) || (file.type || '').startsWith('image/');
}

function normalizeFiles(files) {
  return (files || []).map((f) => {
    const isImg = isImageFile(f);
    const previewUrl = isImg && typeof URL !== 'undefined' ? URL.createObjectURL(f) : null;
    return {
      name: f.name || '未知文件',
      type: f.type || 'application/octet-stream',
      isImage: isImg,
      previewUrl,
    };
  });
}

function setStatus(text, loading = false) {
  statusEl.textContent = text || '';
  if (loading) {
    statusEl.classList.add('loading');
  } else {
    statusEl.classList.remove('loading');
  }
}

function addPendingFiles(files) {
  const fileArr = Array.from(files || []);
  if (!fileArr.length) return;
  pendingFiles = pendingFiles.concat(fileArr);
  setStatus(`已选择 ${pendingFiles.length} 个文件`, false);
}

function resetPendingFiles() {
  pendingFiles = [];
  fileInput.value = '';
  setStatus('');
}

// 初始化 marked.js 和代码高亮配置
function initMarkdownRenderer() {
  if (typeof marked === 'undefined') return;
  
  const renderer = new marked.Renderer();
  
  // 重写 code 渲染器，添加语言类名和复制按钮
  renderer.code = function(code, language) {
    const lang = language || '';
    const escapedCode = code
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
    
    // 将原始代码进行 HTML 转义，用于 data 属性
    const escapedForAttr = code
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;')
      .replace(/\n/g, '&#10;')
      .replace(/\r/g, '&#13;')
      .replace(/\t/g, '&#9;');
    
    const codeWithCopyBtn = `<pre data-code="${escapedForAttr}"><code class="language-${lang || 'text'}">${escapedCode}</code><button class="copy-btn" title="复制代码"><span>📋</span><span class="copy-text">复制</span></button></pre>`;
    
    return codeWithCopyBtn;
  };
  
  // 配置 marked 选项
  marked.setOptions({
    breaks: true, // 支持 GitHub 风格的换行
    gfm: true,    // 启用 GitHub 风格的 Markdown
    renderer: renderer
  });
}

// 应用代码高亮
function highlightCode(element) {
  if (typeof hljs !== 'undefined') {
    element.querySelectorAll('pre code').forEach((block) => {
      hljs.highlightElement(block);
    });
  }
  // 为所有代码块添加复制功能
  addCopyButtons(element);
}

// 为代码块添加复制按钮功能
function addCopyButtons(element) {
  element.querySelectorAll('pre[data-code]').forEach((preEl) => {
    const copyBtn = preEl.querySelector('.copy-btn');
    if (!copyBtn) return;
    
    // 移除已存在的事件监听器（如果重新渲染）
    const newCopyBtn = copyBtn.cloneNode(true);
    copyBtn.parentNode.replaceChild(newCopyBtn, copyBtn);
    
    newCopyBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      // 从 data 属性获取代码，并还原 HTML 实体
      let code = preEl.getAttribute('data-code');
      code = code
        .replace(/&#10;/g, '\n')
        .replace(/&#13;/g, '\r')
        .replace(/&#9;/g, '\t')
        .replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'")
        .replace(/&amp;/g, '&');
      
      const updateButtonState = () => {
        const copyText = newCopyBtn.querySelector('.copy-text');
        const originalText = copyText.textContent;
        copyText.textContent = '已复制';
        newCopyBtn.classList.add('copied');
        setTimeout(() => {
          copyText.textContent = originalText;
          newCopyBtn.classList.remove('copied');
        }, 2000);
      };
      
      try {
        await navigator.clipboard.writeText(code);
        updateButtonState();
      } catch (err) {
        // 如果 clipboard API 失败，使用备用方法
        const textArea = document.createElement('textarea');
        textArea.value = code;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.select();
        try {
          document.execCommand('copy');
          updateButtonState();
        } catch (fallbackErr) {
          console.error('复制失败:', fallbackErr);
          alert('复制失败，请手动选择文本复制');
        }
        document.body.removeChild(textArea);
      }
    });
  });
}

// 从localStorage加载对话列表
function loadChats() {
  const saved = localStorage.getItem('doubao_chats');
  if (saved) {
    chats = JSON.parse(saved).map(c => ({
      ...c,
      pinned: !!c.pinned,
      tags: c.tags || [],
    }));
  }
  if (chats.length === 0) {
    createNewChat();
  } else {
    chats = sortChats(chats);
    currentChatId = chats[0].id;
    loadChat(currentChatId);
  }
  renderChatList();
}

function loadPromptTemplates() {
  const saved = localStorage.getItem('doubao_prompts');
  if (saved) {
    try {
      promptTemplates = JSON.parse(saved);
    } catch (e) {
      promptTemplates = [];
    }
  }
  if (!promptTemplates || !promptTemplates.length) {
    promptTemplates = DEFAULT_PROMPT_TEMPLATES.slice();
  }
  renderPromptList();
}

function savePromptTemplates() {
  localStorage.setItem('doubao_prompts', JSON.stringify(promptTemplates));
}

// 保存对话列表到localStorage
function saveChats() {
  localStorage.setItem('doubao_chats', JSON.stringify(chats));
}

// 创建新对话
function createNewChat() {
  const newChat = {
    id: Date.now().toString(),
    title: '新对话',
    messages: [],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    pinned: false,
    tags: []
  };
  chats.unshift(newChat);
  currentChatId = newChat.id;
  chatEl.innerHTML = '';
  saveChats();
  renderChatList();
}

// 加载对话
function loadChat(chatId) {
  const chat = chats.find(c => c.id === chatId);
  if (!chat) return;
  
  currentChatId = chatId;
  chatEl.innerHTML = '';
  
  // 恢复消息
  chat.messages.forEach((msg, idx) => {
    // 文件数据只是元数据，用于显示文件名
    const fileObjects = (msg.files || []).map(f => ({
      name: f.name,
      type: f.type,
      isImage: !!(f.isImage || (f.type || '').startsWith('image/')),
      previewUrl: null, // 已保存的历史消息没有文件内容，只显示文件名
    }));
    appendMessage(msg.role, msg.text, fileObjects, { chatId: chat.id, messageIndex: idx });
  });
  
  renderChatList();
}

// 保存当前消息到对话
function saveMessage(role, text, files = []) {
  const chat = chats.find(c => c.id === currentChatId);
  if (!chat) return;
  
  const fileData = files.map(f => ({
    name: f.name || '未知文件',
    type: f.type || 'application/octet-stream',
    isImage: !!f.isImage,
  }));
  
  chat.messages.push({
    role,
    text,
    files: fileData
  });
  
  // 如果是第一条用户消息，自动生成标题
  if (chat.title === '新对话' && role === 'user' && chat.messages.length === 1) {
    chat.title = text.substring(0, 30) + (text.length > 30 ? '...' : '');
  }
  
  chat.updatedAt = new Date().toISOString();
  saveChats();
  renderChatList();
  return chat.messages.length - 1;
}

// 渲染对话列表
function renderChatList() {
  chatList.innerHTML = '';
  const visibleChats = getFilteredChats();
  visibleChats.forEach(chat => {
    const item = document.createElement('div');
    item.className = 'chat-item';
    if (chat.id === currentChatId) {
      item.classList.add('active');
    }
    
    const content = document.createElement('div');
    content.className = 'chat-item-content';
    
    const title = document.createElement('div');
    title.className = 'chat-item-title';
    title.textContent = chat.title;
    
    const time = document.createElement('div');
    time.className = 'chat-item-time';
    const date = new Date(chat.updatedAt);
    time.textContent = formatTime(date);
    
    content.appendChild(title);
    content.appendChild(time);
    
    const actions = document.createElement('div');
    actions.className = 'chat-item-actions';
    
    const pinBtn = document.createElement('button');
    pinBtn.className = 'chat-item-action';
    pinBtn.textContent = chat.pinned ? '📌' : '📍';
    pinBtn.title = chat.pinned ? '取消置顶' : '置顶';
    pinBtn.onclick = (e) => {
      e.stopPropagation();
      togglePin(chat.id);
    };

    const renameBtn = document.createElement('button');
    renameBtn.className = 'chat-item-action';
    renameBtn.textContent = '✏️';
    renameBtn.title = '重命名';
    renameBtn.onclick = (e) => {
      e.stopPropagation();
      renameChat(chat.id);
    };

    const tagBtn = document.createElement('button');
    tagBtn.className = 'chat-item-action';
    tagBtn.textContent = '🏷️';
    tagBtn.title = '编辑标签';
    tagBtn.onclick = (e) => {
      e.stopPropagation();
      editTags(chat.id);
    };

    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'chat-item-action';
    deleteBtn.textContent = '🗑';
    deleteBtn.title = '删除';
    deleteBtn.onclick = (e) => {
      e.stopPropagation();
      deleteChat(chat.id);
    };
    
    actions.appendChild(pinBtn);
    actions.appendChild(renameBtn);
    actions.appendChild(tagBtn);
    actions.appendChild(deleteBtn);
    
    item.appendChild(content);
    item.appendChild(actions);
    
    item.onclick = () => {
      loadChat(chat.id);
    };
    
    chatList.appendChild(item);
  });
}

function renderPromptList() {
  if (!promptListEl) return;
  promptListEl.innerHTML = '';
  promptTemplates.forEach(tpl => {
    const item = document.createElement('div');
    item.className = 'prompt-item';
    const meta = document.createElement('div');
    meta.className = 'meta';
    const title = document.createElement('div');
    title.className = 'title';
    title.textContent = tpl.label || '未命名';
    const content = document.createElement('div');
    content.className = 'content';
    content.textContent = tpl.text || '';
    meta.appendChild(title);
    meta.appendChild(content);

    const actions = document.createElement('div');
    actions.className = 'actions';
    const useBtn = document.createElement('button');
    useBtn.textContent = '插入';
    useBtn.onclick = () => insertTemplate(tpl.text || '');
    const delBtn = document.createElement('button');
    delBtn.textContent = '删除';
    delBtn.onclick = () => {
      promptTemplates = promptTemplates.filter(p => p.id !== tpl.id);
      savePromptTemplates();
      renderPromptList();
    };
    actions.appendChild(useBtn);
    actions.appendChild(delBtn);

    item.appendChild(meta);
    item.appendChild(actions);
    promptListEl.appendChild(item);
  });
}

// 格式化时间
function formatTime(date) {
  const now = new Date();
  const diff = now - date;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);
  
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes}分钟前`;
  if (hours < 24) return `${hours}小时前`;
  if (days < 7) return `${days}天前`;
  
  return date.toLocaleDateString('zh-CN', { month: 'short', day: 'numeric' });
}

// 删除对话
function deleteChat(chatId) {
  if (chats.length <= 1) {
    alert('至少需要保留一个对话');
    return;
  }
  
  chats = chats.filter(c => c.id !== chatId);
  if (currentChatId === chatId) {
    currentChatId = chats[0].id;
    loadChat(currentChatId);
  }
  saveChats();
  renderChatList();
}

function renameChat(chatId) {
  const chat = chats.find(c => c.id === chatId);
  if (!chat) return;
  const newTitle = prompt('输入新的标题', chat.title || '');
  if (newTitle && newTitle.trim()) {
    chat.title = newTitle.trim();
    chat.updatedAt = new Date().toISOString();
    saveChats();
    renderChatList();
  }
}

function editTags(chatId) {
  const chat = chats.find(c => c.id === chatId);
  if (!chat) return;
  const existing = (chat.tags || []).join(',');
  const input = prompt('输入标签，逗号分隔', existing);
  if (input !== null) {
    const tags = input.split(',').map(t => t.trim()).filter(Boolean);
    chat.tags = tags;
    chat.updatedAt = new Date().toISOString();
    saveChats();
    renderChatList();
  }
}

function togglePin(chatId) {
  const chat = chats.find(c => c.id === chatId);
  if (!chat) return;
  chat.pinned = !chat.pinned;
  chat.updatedAt = new Date().toISOString();
  chats = sortChats(chats);
  saveChats();
  renderChatList();
}

function sortChats(list) {
  return list
    .slice()
    .sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      return new Date(b.updatedAt) - new Date(a.updatedAt);
    });
}

function getFilteredChats() {
  const keyword = (searchInput?.value || '').trim().toLowerCase();
  const dateFrom = dateFromInput?.value ? new Date(dateFromInput.value) : null;
  const dateTo = dateToInput?.value ? new Date(dateToInput.value) : null;
  const tagFilterRaw = (tagFilterInput?.value || '').trim();
  const tagList = tagFilterRaw ? tagFilterRaw.split(',').map(t => t.trim().toLowerCase()).filter(Boolean) : [];

  let list = sortChats(chats);
  list = list.filter(chat => {
    const created = new Date(chat.createdAt);
    if (dateFrom && created < dateFrom) return false;
    if (dateTo && created > new Date(dateTo.getTime() + 24 * 60 * 60 * 1000)) return false;

    if (tagList.length) {
      const chatTags = (chat.tags || []).map(t => t.toLowerCase());
      const match = tagList.every(t => chatTags.includes(t));
      if (!match) return false;
    }

    if (keyword) {
      const titleMatch = (chat.title || '').toLowerCase().includes(keyword);
      const messageMatch = (chat.messages || []).some(m => (m.text || '').toLowerCase().includes(keyword));
      if (!titleMatch && !messageMatch) return false;
    }
    return true;
  });

  return list;
}

function exportChatsAsJson() {
  const blob = new Blob([JSON.stringify(chats, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `doubao-chats-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function exportChatsAsMarkdown() {
  const sections = chats.map(chat => {
    const header = `# ${chat.title || '未命名对话'}\n- ID: ${chat.id}\n- 创建: ${chat.createdAt}\n- 更新: ${chat.updatedAt}\n- 标签: ${(chat.tags || []).join(', ') || '无'}\n- 置顶: ${chat.pinned ? '是' : '否'}\n`;
    const msgs = (chat.messages || []).map(m => {
      const role = m.role === 'assistant' ? '助手' : '用户';
      const files = (m.files || []).map(f => `\`附件: ${f.name}\``).join(' ');
      return `\n**${role}**${files ? ' ' + files : ''}\n\n${m.text || ''}\n`;
    }).join('\n');
    return `${header}\n${msgs}`;
  });
  const blob = new Blob([sections.join('\n---\n')], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `doubao-chats-${Date.now()}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

function importChatsFromFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const data = JSON.parse(reader.result);
      if (!Array.isArray(data)) throw new Error('格式需为 chat 数组');
      const imported = data.map((c, idx) => ({
        id: c.id || `${Date.now()}-${idx}`,
        title: c.title || '导入对话',
        messages: Array.isArray(c.messages) ? c.messages : [],
        createdAt: c.createdAt || new Date().toISOString(),
        updatedAt: c.updatedAt || new Date().toISOString(),
        pinned: !!c.pinned,
        tags: c.tags || [],
      }));
      chats = sortChats([...imported, ...chats]);
      currentChatId = chats[0]?.id || null;
      saveChats();
      renderChatList();
      if (currentChatId) loadChat(currentChatId);
      alert(`成功导入 ${imported.length} 个对话`);
    } catch (err) {
      alert(`导入失败：${err.message}`);
    }
  };
  reader.readAsText(file);
}

function exportMessageAsJson(text, { chatTitle = '对话', messageIndex = 0 } = {}) {
  const payload = {
    role: 'assistant',
    text,
    exportedAt: new Date().toISOString(),
    messageIndex,
    chatTitle,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${chatTitle}-reply-${messageIndex + 1}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

function exportMessageAsMarkdown(text, { chatTitle = '对话', messageIndex = 0 } = {}) {
  const md = `### 来自「${chatTitle}」的回答 ${messageIndex + 1}\n\n${text || ''}`;
  const blob = new Blob([md], { type: 'text/markdown' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${chatTitle}-reply-${messageIndex + 1}.md`;
  a.click();
  URL.revokeObjectURL(url);
}

function updateMessageContent(chatId, messageIndex, newText) {
  const chat = chats.find(c => c.id === chatId);
  if (!chat || !Array.isArray(chat.messages) || !chat.messages[messageIndex]) return;
  chat.messages[messageIndex].text = newText;
  chat.updatedAt = new Date().toISOString();
  saveChats();
  renderChatList();
}

function attachMessageActions(container, text, { chatId, messageIndex, bubble }) {
  if (!container) return;
  if (messageIndex === null || messageIndex === undefined || messageIndex < 0) {
    container.classList.add('hidden');
    return;
  }
  container.classList.remove('hidden');
  container.innerHTML = '';
  const chatTitle = getChatTitleById(chatId);

  const exportJsonBtn = document.createElement('button');
  exportJsonBtn.textContent = '⬇';
  exportJsonBtn.title = '导出 JSON';
  exportJsonBtn.onclick = () => exportMessageAsJson(text, { chatTitle, messageIndex });

  const exportMdBtn = document.createElement('button');
  exportMdBtn.textContent = '📝';
  exportMdBtn.title = '导出 Markdown';
  exportMdBtn.onclick = () => exportMessageAsMarkdown(text, { chatTitle, messageIndex });

  container.appendChild(exportJsonBtn);
  container.appendChild(exportMdBtn);
}

function bindFilterListeners() {
  [searchInput, dateFromInput, dateToInput, tagFilterInput].forEach(el => {
    if (el) {
      el.addEventListener('input', () => renderChatList());
      el.addEventListener('change', () => renderChatList());
    }
  });
}

function bindManageSection() {
  if (!manageBody || !manageToggle) return;
  const toggle = () => {
    const collapsed = manageBody.classList.toggle('collapsed');
    manageToggle.textContent = collapsed ? '展开' : '收起';
    manageToggle.setAttribute('aria-expanded', (!collapsed).toString());
  };
  manageToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    toggle();
  });
  if (manageHeader) {
    manageHeader.addEventListener('click', (e) => {
      if (e.target === manageToggle) return;
      toggle();
    });
  }
}

function bindPromptToolbar() {
  if (!promptToolbar) return;
  const buttons = promptToolbar.querySelectorAll('button[data-template]');
  if (buttons.length) {
    buttons.forEach(btn => {
      btn.addEventListener('click', () => {
        const tpl = btn.getAttribute('data-template') || '';
        insertTemplate(tpl);
      });
    });
  }
  if (addPromptBtn) addPromptBtn.addEventListener('click', addCustomPrompt);
  if (clearPromptBtn) clearPromptBtn.addEventListener('click', clearCustomForm);
  if (rightPanelToggle && rightPanel) {
    rightPanelToggle.addEventListener('click', toggleRightPanel);
  }
  if (rightPanelFloatingToggle && rightPanel) {
    rightPanelFloatingToggle.addEventListener('click', toggleRightPanel);
  }
}

function insertTemplate(text) {
  const current = msgEl.value;
  const prefix = current && !current.endsWith('\n') ? current + '\n' : current;
  msgEl.value = prefix + text;
  msgEl.focus();
  msgEl.setSelectionRange(msgEl.value.length, msgEl.value.length);
  autoResizeTextarea();
  updateTokenEstimate();
}

function addCustomPrompt() {
  const label = (promptLabelInput?.value || '').trim();
  const text = (promptTextInput?.value || '').trim();
  if (!label || !text) {
    alert('名称和内容均不能为空');
    return;
  }
  const id = `custom-${Date.now()}`;
  promptTemplates.unshift({ id, label, text });
  savePromptTemplates();
  renderPromptList();
  promptLabelInput.value = '';
  promptTextInput.value = '';
}

function clearCustomForm() {
  if (promptLabelInput) promptLabelInput.value = '';
  if (promptTextInput) promptTextInput.value = '';
}

// 更新输入栏位置
function updateInputBarPosition() {
  if (!inputBar) return;
  if (window.innerWidth > 768) {
    // 桌面端：根据侧边栏状态调整
    if (sidebar.classList.contains('collapsed')) {
      inputBar.style.left = '0';
    } else {
      inputBar.style.left = '280px';
    }
  } else {
    // 移动端：输入栏始终全宽
    inputBar.style.left = '0';
  }
}

// 侧边栏切换
sidebarToggle.addEventListener('click', (e) => {
  e.stopPropagation();
  sidebar.classList.toggle('collapsed');
  updateInputBarPosition();
});

sidebarClose.addEventListener('click', (e) => {
  e.stopPropagation();
  sidebar.classList.add('collapsed');
  updateInputBarPosition();
});

// 移动端点击外部关闭侧边栏
document.addEventListener('click', (e) => {
  if (window.innerWidth <= 768) {
    if (!sidebar.contains(e.target) && 
        !sidebarToggle.contains(e.target) && 
        !sidebar.classList.contains('collapsed')) {
      sidebar.classList.add('collapsed');
      updateInputBarPosition();
    }
  }
});

newChatBtn.addEventListener('click', () => {
  createNewChat();
  if (window.innerWidth <= 768) {
    sidebar.classList.add('collapsed');
    updateInputBarPosition();
  }
});

// 初始化
initMarkdownRenderer();
loadChats();
loadPromptTemplates();
bindFilterListeners();
bindManageSection();
bindPromptToolbar();
bindModelControls();
loadModelConfig();

// 移动端默认隐藏侧边栏
if (window.innerWidth <= 768) {
  sidebar.classList.add('collapsed');
}

// 初始化输入栏位置
updateInputBarPosition();
autoResizeTextarea();
updateTokenEstimate();

// 监听侧边栏类名变化，自动更新输入栏位置
const sidebarObserver = new MutationObserver(() => {
  updateInputBarPosition();
});
sidebarObserver.observe(sidebar, {
  attributes: true,
  attributeFilter: ['class']
});

// 窗口大小改变时调整侧边栏
window.addEventListener('resize', () => {
  if (window.innerWidth > 768) {
    sidebar.classList.remove('collapsed');
  } else {
    sidebar.classList.add('collapsed');
  }
  updateInputBarPosition();
});

fileInput.addEventListener('change', () => {
  addPendingFiles(fileInput.files || []);
});

// 初始化右侧栏图标状态
setRightPanelCollapsed(true);

function createMessageElement(role, text, files = [], { streaming = false, chatId = currentChatId, messageIndex = null } = {}) {
  const wrap = document.createElement('div');
  wrap.className = `msg ${role}`;
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (role === 'assistant') {
    bubble.classList.add('markdown');
  }
  if (streaming) {
    bubble.classList.add('streaming');
    bubble.innerHTML = typingIndicatorHTML;
  } else {
    renderContentIntoBubble(bubble, role, text);
  }

  wrap.appendChild(bubble);

  if (files.length) {
    const filesEl = document.createElement('div');
    filesEl.className = 'files';
    files.forEach(f => {
      if (f.isImage && f.previewUrl) {
        const imgWrap = document.createElement('div');
        imgWrap.className = 'file-thumb';
        const img = document.createElement('img');
        img.src = f.previewUrl;
        img.alt = f.name || '图片';
        img.loading = 'lazy';
        imgWrap.appendChild(img);
        const caption = document.createElement('div');
        caption.className = 'file-name';
        caption.textContent = f.name || '图片';
        imgWrap.appendChild(caption);
        filesEl.appendChild(imgWrap);
      } else {
        const tag = document.createElement('span');
        tag.textContent = f.name || '未知文件';
        filesEl.appendChild(tag);
      }
    });
    bubble.appendChild(filesEl);
  }

  let actions = null;
  if (role === 'assistant') {
    actions = document.createElement('div');
    actions.className = 'msg-actions';
    if (!streaming) {
      attachMessageActions(actions, text, { chatId, messageIndex, bubble });
    } else {
      actions.classList.add('hidden');
    }
  }

  chatEl.appendChild(wrap);
  chatEl.scrollTop = chatEl.scrollHeight;
  if (actions) {
    wrap.appendChild(actions);
  }
  return { wrap, bubble, actions };
}

function renderContentIntoBubble(bubble, role, text, { streaming = false } = {}) {
  if (streaming && (!text || text.trim().length === 0)) {
    bubble.classList.add('streaming');
    bubble.innerHTML = typingIndicatorHTML;
    return;
  }

  bubble.classList.remove('streaming');

  if (role === 'assistant' && typeof marked !== 'undefined') {
    try {
      bubble.innerHTML = marked.parse(text || '');
      highlightCode(bubble);
    } catch (e) {
      console.error('Markdown 解析错误:', e);
      bubble.textContent = text || '';
    }
  } else {
    bubble.textContent = text || '';
  }
}

function appendMessage(role, text, files = [], options = {}) {
  const { chatId = currentChatId, messageIndex = null } = options;
  return createMessageElement(role, text, files, { chatId, messageIndex });
}

function setFocused(focused) {
  if (!inputInnerEl) return;
  if (focused) {
    inputInnerEl.classList.add('focused');
  } else {
    inputInnerEl.classList.remove('focused');
  }
}

msgEl.addEventListener('focus', () => setFocused(true));
msgEl.addEventListener('blur', () => setFocused(false));

function autoResizeTextarea() {
  if (!msgEl) return;
  msgEl.style.height = 'auto';
  const newHeight = Math.min(msgEl.scrollHeight, TEXTAREA_MAX_HEIGHT);
  msgEl.style.height = `${newHeight}px`;
}

msgEl.addEventListener('input', () => {
  autoResizeTextarea();
  updateTokenEstimate();
});

async function send() {
  const text = msgEl.value.trim();
  if (!text) return;
  if (!currentModel) {
    alert('请先选择可用的模型');
    return;
  }

  const historyPayload = historyEnabled ? buildHistoryPayload() : [];
  const filesToSend = pendingFiles.slice();
  const normalizedFiles = normalizeFiles(filesToSend);
  appendMessage('user', text, normalizedFiles, { chatId: currentChatId, messageIndex: chats.find(c => c.id === currentChatId)?.messages?.length || 0 });
  saveMessage('user', text, normalizedFiles);

  sendBtn.disabled = true;
  updateTokenUsageDisplay(null);
  setStatus(`正在请求 ${currentProvider || '默认'} / ${currentModel} ...`, true);

  const form = new FormData();
  form.append('message', text);
  if (currentProvider) form.append('provider', currentProvider);
  if (currentModel) form.append('model', currentModel);
  form.append('temperature', currentTemperature);
  form.append('max_tokens', currentMaxTokens);
  form.append('history', JSON.stringify(historyPayload));
  (filesToSend || []).forEach(f => form.append('files', f));

  const { bubble: assistantBubble, actions: assistantActions } = createMessageElement('assistant', '', [], { streaming: true, chatId: currentChatId });
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullText = '';
  let finished = false;
  activeStreamController = new AbortController();

  const renderStreamText = (content) => {
    renderContentIntoBubble(assistantBubble, 'assistant', content, { streaming: true });
    chatEl.scrollTop = chatEl.scrollHeight;
  };

  const handleEvent = (payload) => {
    if (!payload || !payload.event) return;
    if (payload.event === 'token') {
      fullText += payload.text || '';
      setStatus('正在生成回复...', true);
      renderStreamText(fullText);
    } else if (payload.event === 'done') {
      finished = true;
      fullText = payload.text || fullText || '（模型未返回文本内容）';
      renderContentIntoBubble(assistantBubble, 'assistant', fullText);
      const idx = saveMessage('assistant', fullText);
      attachMessageActions(assistantActions, fullText, { chatId: currentChatId, messageIndex: idx, bubble: assistantBubble });
      if (payload.usage) {
        updateTokenUsageDisplay(payload.usage);
      }
      setStatus('');
    } else if (payload.event === 'error') {
      finished = true;
      const errText = payload.text || '后端异常';
      renderContentIntoBubble(assistantBubble, 'assistant', errText);
      const idx = saveMessage('assistant', errText);
      attachMessageActions(assistantActions, errText, { chatId: currentChatId, messageIndex: idx, bubble: assistantBubble });
      setStatus(errText, false);
    }
  };

  try {
    const resp = await fetch('/api/chat', {
      method: 'POST',
      body: form,
      signal: activeStreamController.signal,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    if (!resp.body) {
      throw new Error('响应体为空');
    }
    const reader = resp.body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const segments = buffer.split('\n\n');
      buffer = segments.pop() || '';
      for (const seg of segments) {
        const dataStr = seg.replace(/^data:\s?/, '');
        if (!dataStr.trim()) continue;
        try {
          const payload = JSON.parse(dataStr);
          handleEvent(payload);
        } catch (err) {
          console.error('解析 SSE 数据失败:', err, dataStr);
        }
      }
    }

    if (!finished) {
      // 处理可能残留的事件
      const remaining = buffer.trim();
      if (remaining.startsWith('data:')) {
        try {
          const payload = JSON.parse(remaining.replace(/^data:\s?/, ''));
          handleEvent(payload);
        } catch (err) {
          console.error('解析残留数据失败:', err);
        }
      }
      if (!finished) {
        fullText = fullText || '（模型未完成响应）';
        renderContentIntoBubble(assistantBubble, 'assistant', fullText);
        const idx = saveMessage('assistant', fullText);
        attachMessageActions(assistantActions, fullText, { chatId: currentChatId, messageIndex: idx, bubble: assistantBubble });
        setStatus('');
      }
    }
  } catch (e) {
    console.error(e);
    const errorMsg = '请求失败：' + e.message;
    renderContentIntoBubble(assistantBubble, 'assistant', errorMsg);
    const idx = saveMessage('assistant', errorMsg);
    attachMessageActions(assistantActions, errorMsg, { chatId: currentChatId, messageIndex: idx, bubble: assistantBubble });
    setStatus(errorMsg, false);
  } finally {
    sendBtn.disabled = false;
    msgEl.value = '';
    autoResizeTextarea();
    updateTokenEstimate();
    resetPendingFiles();
    activeStreamController = null;
  }
}

sendBtn.addEventListener('click', send);
msgEl.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    send();
  }
});

// 粘贴文件/图片
msgEl.addEventListener('paste', (e) => {
  const files = e.clipboardData && e.clipboardData.files;
  if (files && files.length) {
    addPendingFiles(files);
  }
});

// 拖拽上传
['dragenter', 'dragover'].forEach(evt => {
  inputInnerEl.addEventListener(evt, (e) => {
    e.preventDefault();
    inputInnerEl.classList.add('drag-over');
  });
});

['dragleave', 'dragend', 'drop'].forEach(evt => {
  inputInnerEl.addEventListener(evt, (e) => {
    e.preventDefault();
    inputInnerEl.classList.remove('drag-over');
    if (evt === 'drop') {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        addPendingFiles(files);
      }
    }
  });
});

// 防止文件拖拽到页面其他区域时打开
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => {
  if (!inputInnerEl.contains(e.target)) {
    e.preventDefault();
  }
});
