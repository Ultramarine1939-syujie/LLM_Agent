# LLM_Agent

基于 Flask 与 OpenAI 兼容 API 的轻量聊天与文件上传演示。前端使用原生 HTML/CSS/JS（含 SSE 流式展示），后端提供对话与配置接口，便于快速验证不同大模型或在本地跑一个简易的对话工具。

## 功能概览
- 多模型/多厂商切换：读取 `config.json` 中的 providers 列表自动渲染下拉框。
- SSE 流式输出：逐 token 展示并返回 usage（若模型不返回则估算）。
- 支持文件上传：图片（转 data URL）与文档（md/txt/pdf/doc/docx）内容提取。
- 对话管理：本地存储会话、筛选、标签、导入/导出 JSON/Markdown。
- 提示模板：内置常用 prompt，可自定义保存到浏览器。

## 目录结构
- `flask_app.py`：后端入口，提供 `/api/config` 与 `/api/chat` 接口。
- `config.json`：运行时配置，包含默认模型与历史记忆策略。
- `static/`：前端页面与资源，`index.html` + `js/app.js` + `css/styles.css`。
- `docs/providers.md`：Provider 配置说明，配合 `docs/providers.example.json` 使用。
- `.env.example`：环境变量示例（请复制为 `.env` 或自行 export）。

## 快速开始
1) 安装依赖
```bash
cd /home/ubuntu/repos/LLM_Agent
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
```

2) 配置环境变量  
复制 `env.example` 为 `.env`（或手动 export），填入实际的 API Key。

3) 配置模型  
- 默认配置已在 `config.json` 中包含 `doubao/deepseek/qwen` 示例。
- 若新增/修改第三方 API，请参考 `docs/providers.md` 与 `docs/providers.example.json`，并在 `config.json` 的 `providers` 下添加配置，同时确保对应的 `api_key_env` 有值。

4) 启动服务
```bash
python flask_app.py  # 监听 0.0.0.0:8000
```
浏览器访问 `http://localhost:8000/` 即可使用前端页面。

## 环境变量
参考 `env.example`。常用项：
- `ARK_API_KEY`：火山方舟（含 DeepSeek/Doubao 兼容接口）。
- `DASHSCOPE_API_KEY`：阿里 DashScope（通义千问）。

## 提交到 GitHub 的注意事项
- 不要提交真实的 API Key；仅提交 `.env.example` 与配置示例文件。
- 若调整 `config.json` 中的 provider 名称或字段，请同步更新 `docs/providers.md`。
- 可在仓库主页默认展示本 README，便于他人快速理解与运行。

## 常见问题
- 访问前端看不到模型选项？确保环境变量与 `config.json` 的 `providers` 已正确填写且后端可读取。
- SSE 未返回 usage？部分模型不回传 usage，后端会使用字符数近似估算。
- 无法解析上传的文档？当前仅支持 md/txt/pdf/doc/docx，超长文本会被截断到约 6000 字符。

