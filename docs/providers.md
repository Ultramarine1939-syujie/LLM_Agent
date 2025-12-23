## Providers 配置指南

> 将此文档与 `providers.example.json` 一起使用，新增或调整第三方 API 时，按步骤操作即可。

### 目录
- 快速上手
- 字段说明
- 示例配置（可复制到 `config.json` 的 `providers` 中）
- 常见问题

### 快速上手
1. 打开 `providers.example.json`，复制需要的 provider 段落到 `config.json` 的 `providers` 下。
2. 填写 `base_url`、`api_key_env`、`model`（或 `models`），并在环境变量中写入对应的 Key。
3. 如果想调整上下文策略，在 `config.json` 顶层设置 `history.enabled` / `history.max_messages`。
4. 重启/刷新前端，新的 provider 会自动出现在下拉框里。

### 字段说明
- `base_url`：兼容 OpenAI 风格的根路径，如 `https://ark.cn-beijing.volces.com/api/v3`。  
- `api_key_env`：环境变量名。后端从该环境变量读取 Key。  
- `model`：默认模型名称（字符串）。  
- `models`：可选，模型列表（数组）。如果提供 `models`，前端会全部展示；否则使用 `model`。  
- `extra_headers`（可选）：对象。为特殊 API 追加请求头，如 `{"X-Custom": "xxx"}`。  
- `extra_query`（可选）：对象。为特殊 API 追加查询参数。  

### 示例配置片段（复制到 `config.json` -> `providers`）
```json
"example-provider": {
  "base_url": "https://api.example.com/v1",
  "api_key_env": "EXAMPLE_API_KEY",
  "model": "example-model-1",
  "models": ["example-model-1", "example-model-2"],
  "extra_headers": {
    "X-Org": "your-org"
  },
  "extra_query": {
    "lang": "zh"
  }
}
```

### 常见问题
- 新增 provider 没出现在前端？
  - 确认已写入 `config.json` 的 `providers`，并刷新前端。缺少 API Key 时会被禁用显示。
- 多模型切换怎么展示？
  - 提供 `models` 数组即可；若只有一个默认模型，保留 `model` 即可。  
- 历史记忆条数在哪调？
  - `config.json` 顶层的 `history.max_messages`。关闭记忆可设 `history.enabled: false`。 

