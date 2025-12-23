import base64
import io
import json
import math
import os
from typing import Dict, List, Optional, Any

from flask import Flask, Response, jsonify, request, send_from_directory, stream_with_context
from openai import OpenAI

try:
    from pypdf import PdfReader  # 轻量 PDF 解析
except Exception:
    PdfReader = None

try:
    from docx import Document  # 解析 .docx
except Exception:
    Document = None


def load_config() -> Dict:
    """从配置文件加载配置数据，但不立即校验所有环境变量。"""
    config_path = os.path.join(os.path.dirname(__file__), "config.json")
    if not os.path.exists(config_path):
        raise RuntimeError(f"配置文件 {config_path} 不存在，请先创建配置文件。")
    with open(config_path, "r", encoding="utf-8") as f:
        data = json.load(f)

    providers = data.get("providers") or {}
    if not providers:
        raise RuntimeError("配置文件缺少 providers 配置。")

    default_provider = data.get("ai_provider") or next(iter(providers.keys()))
    if default_provider not in providers:
        raise RuntimeError(f"默认提供商 '{default_provider}' 未在 providers 中定义。")
    data["ai_provider"] = default_provider

    history_cfg = data.get("history") or {}
    data["history"] = {
        "enabled": bool(history_cfg.get("enabled", True)),
        "max_messages": int(history_cfg.get("max_messages", 12)),
    }
    return data


def _get_provider_config(provider_name: str) -> Dict:
    providers = CONFIG.get("providers", {})
    if provider_name not in providers:
        raise RuntimeError(f"未找到提供商 '{provider_name}' 的配置。")
    return providers[provider_name]


def _get_models(provider_config: Dict) -> List[str]:
    models = provider_config.get("models")
    if isinstance(models, list) and models:
        return [str(m) for m in models if m]
    model = provider_config.get("model")
    return [model] if model else []


def _get_client(provider_name: str) -> OpenAI:
    provider_cfg = _get_provider_config(provider_name)
    api_key_env = provider_cfg.get("api_key_env")
    if not api_key_env:
        raise RuntimeError(f"提供商 '{provider_name}' 的配置缺少 'api_key_env'。")
    api_key = os.environ.get(api_key_env)
    if not api_key:
        raise RuntimeError(f"请先在环境变量 {api_key_env} 中配置 API Key，才能使用 '{provider_name}'。")

    cache_key = f"{provider_name}:{api_key}"
    if cache_key not in CLIENT_CACHE:
        CLIENT_CACHE[cache_key] = OpenAI(
            base_url=provider_cfg.get("base_url"),
            api_key=api_key,
        )
    return CLIENT_CACHE[cache_key]


def _estimate_tokens_from_text(text: str) -> int:
    """
    简易 token 估算：以字符数 / 2 近似，避免额外依赖。
    """
    if not text:
        return 0
    return max(1, math.ceil(len(text) / 2))


def _build_usage(prompt_text: str, completion_text: str, usage_from_api=None) -> Dict:
    """
    返回 token 使用信息；优先使用模型返回的 usage，没有则基于文本估算。
    """
    if usage_from_api:
        prompt_tokens = getattr(usage_from_api, "prompt_tokens", None)
        completion_tokens = getattr(usage_from_api, "completion_tokens", None)
        total_tokens = getattr(usage_from_api, "total_tokens", None)

        if isinstance(usage_from_api, dict):
            prompt_tokens = usage_from_api.get("prompt_tokens", prompt_tokens)
            completion_tokens = usage_from_api.get("completion_tokens", completion_tokens)
            total_tokens = usage_from_api.get("total_tokens", total_tokens)

        return {
            "prompt_tokens": prompt_tokens,
            "completion_tokens": completion_tokens,
            "total_tokens": total_tokens,
            "estimated": False,
        }

    prompt_tokens = _estimate_tokens_from_text(prompt_text)
    completion_tokens = _estimate_tokens_from_text(completion_text)
    return {
        "prompt_tokens": prompt_tokens,
        "completion_tokens": completion_tokens,
        "total_tokens": prompt_tokens + completion_tokens,
        "estimated": True,
    }


def _parse_history(raw: Optional[str]) -> List[Dict[str, Any]]:
    """
    解析前端传入的 history（JSON 数组），仅保留 role/text 字段。
    """
    if not raw:
        return []
    try:
        data = json.loads(raw)
        if not isinstance(data, list):
            return []
        messages: List[Dict[str, Any]] = []
        for item in data:
            role = (item or {}).get("role")
            text = (item or {}).get("text")
            if role in ("user", "assistant") and isinstance(text, str):
                messages.append({"role": role, "content": text})
        return messages
    except Exception:
        return []


# 加载配置
CONFIG = load_config()
DEFAULT_PROVIDER = CONFIG.get("ai_provider")
# 客户端缓存（按 provider + api key）
CLIENT_CACHE: Dict[str, OpenAI] = {}
DEFAULT_TEMPERATURE = 0.7
DEFAULT_MAX_TOKENS = 1024
DEFAULT_HISTORY_ENABLED = CONFIG.get("history", {}).get("enabled", True)
DEFAULT_HISTORY_LIMIT = CONFIG.get("history", {}).get("max_messages", 12)

# 确保默认提供商可用
_get_client(DEFAULT_PROVIDER)


BASE_DIR = os.path.dirname(__file__)
STATIC_DIR = os.path.join(BASE_DIR, "static")

app = Flask(__name__, static_folder=STATIC_DIR, static_url_path="/static")

# 支持的文件类型
IMAGE_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".gif")
TEXT_EXTS = (".md", ".txt")
DOC_EXTS = (".pdf", ".doc", ".docx")
# 限制传给模型的文档字符数，避免过长
MAX_FILE_CHARS = 6000


def _safe_truncate(text: str, limit: int = MAX_FILE_CHARS) -> str:
    if len(text) <= limit:
        return text
    return text[:limit] + "\n\n（内容已截断，仅取前面部分）"


def _extract_text_from_pdf(data: bytes) -> Optional[str]:
    if not PdfReader:
        return None
    try:
        reader = PdfReader(io.BytesIO(data))
        pieces: List[str] = []
        for page in reader.pages:
            text = page.extract_text() or ""
            if text:
                pieces.append(text)
            if sum(len(p) for p in pieces) >= MAX_FILE_CHARS:
                break
        return _safe_truncate("\n".join(pieces))
    except Exception as exc:
        print(f"[warn] 解析 PDF 失败: {exc}")
        return None


def _extract_text_from_docx(data: bytes) -> Optional[str]:
    if not Document:
        return None
    try:
        doc = Document(io.BytesIO(data))
        texts = [p.text for p in doc.paragraphs if p.text]
        return _safe_truncate("\n".join(texts))
    except Exception as exc:
        print(f"[warn] 解析 DOCX 失败: {exc}")
        return None


def _extract_text_from_doc(data: bytes) -> Optional[str]:
    """
    简单解析旧版 .doc：尝试以 utf-8/gbk 解码，失败则返回 None。
    """
    for encoding in ("utf-8", "gbk", "latin1"):
        try:
            text = data.decode(encoding, errors="ignore")
            if text.strip():
                return _safe_truncate(text)
        except Exception:
            continue
    return None


def _extract_text_from_file(filename: str, data: bytes) -> Optional[str]:
    name = (filename or "").lower()
    if name.endswith(TEXT_EXTS):
        try:
            text = data.decode("utf-8", errors="ignore")
            return _safe_truncate(text)
        except Exception as exc:
            print(f"[warn] 读取文本失败: {exc}")
            return None
    if name.endswith(".pdf"):
        return _extract_text_from_pdf(data)
    if name.endswith(".docx"):
        return _extract_text_from_docx(data)
    if name.endswith(".doc"):
        return _extract_text_from_doc(data)
    return None


@app.route("/", methods=["GET"])
def index():
    """返回前端页面，使用 static 目录下的 index.html。"""
    return send_from_directory(STATIC_DIR, "index.html")


@app.route("/api/config", methods=["GET"])
def api_config():
    """向前端暴露可选模型与默认参数，基于 config.json 生成。"""
    providers_resp = []
    providers = CONFIG.get("providers", {})
    for name, cfg in providers.items():
        models = _get_models(cfg)
        providers_resp.append(
            {
                "provider": name,
                "models": models,
                "default_model": cfg.get("model") or (models[0] if models else None),
                "has_api_key": bool(os.environ.get(cfg.get("api_key_env") or "")),
            }
        )

    default_provider_cfg = _get_provider_config(DEFAULT_PROVIDER)
    default_models = _get_models(default_provider_cfg)
    default_model = default_provider_cfg.get("model") or (default_models[0] if default_models else None)

    return jsonify(
        {
            "default_provider": DEFAULT_PROVIDER,
            "default_model": default_model,
            "providers": providers_resp,
            "defaults": {
                "temperature": DEFAULT_TEMPERATURE,
                "max_tokens": DEFAULT_MAX_TOKENS,
                "history_enabled": DEFAULT_HISTORY_ENABLED,
                "history_limit": DEFAULT_HISTORY_LIMIT,
            },
        }
    )


@app.route("/api/chat", methods=["POST"])
def chat():
    """
    SSE 流式对话接口：
    - 表单字段：message（必填）
    - 文件字段：files（可选，多文件）
    - 可选：provider, model, temperature, max_tokens
    - 返回 text/event-stream，事件格式：{"event": "token" | "done" | "error", "text": "..."}
    """
    message: Optional[str] = request.form.get("message")
    if not message:
        return jsonify({"error": "message 字段不能为空"}), 400

    # 前置历史消息（仅文本，避免重复文件）
    history_enabled_raw = request.form.get("history_enabled")
    history_limit_raw = request.form.get("history_limit")
    history_enabled = DEFAULT_HISTORY_ENABLED if history_enabled_raw is None else (history_enabled_raw.lower() != "false")
    try:
        history_limit = int(history_limit_raw) if history_limit_raw is not None else DEFAULT_HISTORY_LIMIT
    except ValueError:
        history_limit = DEFAULT_HISTORY_LIMIT

    history_raw = request.form.get("history")
    history_messages = _parse_history(history_raw) if history_enabled else []
    if history_enabled and history_limit > 0 and len(history_messages) > history_limit:
        history_messages = history_messages[-history_limit:]

    provider_name = request.form.get("provider") or DEFAULT_PROVIDER
    try:
        provider_cfg = _get_provider_config(provider_name)
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 400

    model_name = request.form.get("model") or provider_cfg.get("model")
    if not model_name:
        return jsonify({"error": f"提供商 '{provider_name}' 未配置可用模型。"}), 400

    temperature_raw = request.form.get("temperature")
    max_tokens_raw = request.form.get("max_tokens")
    try:
        temperature = float(temperature_raw) if temperature_raw is not None else DEFAULT_TEMPERATURE
    except ValueError:
        temperature = DEFAULT_TEMPERATURE
    try:
        max_tokens = int(max_tokens_raw) if max_tokens_raw is not None else DEFAULT_MAX_TOKENS
    except ValueError:
        max_tokens = DEFAULT_MAX_TOKENS

    temperature = max(0.0, min(2.0, temperature))
    max_tokens = max(16, min(8192, max_tokens))

    contents: List[dict] = []
    contents.append({"type": "text", "text": message})

    uploaded_files = request.files.getlist("files")
    for f in uploaded_files:
        filename = (f.filename or "").lower()
        if filename.endswith(IMAGE_EXTS):
            try:
                # 将用户上传图片转成 data URL 传给模型，避免使用固定示例图导致结果相同
                data = f.read()
                mime = f.mimetype or "image/png"
                b64 = base64.b64encode(data).decode("utf-8")
                data_url = f"data:{mime};base64,{b64}"
                contents.insert(
                    0,
                    {
                        "type": "image_url",
                        "image_url": {"url": data_url},
                    },
                )
            except Exception as exc:  # 读图失败则忽略，不影响文本
                print(f"[warn] 读取图片失败: {exc}")
            break  # 只取第一张图，防止重复
        elif filename.endswith(TEXT_EXTS + DOC_EXTS):
            try:
                data = f.read()
                text = _extract_text_from_file(filename, data)
                if text:
                    contents.append(
                        {
                            "type": "text",
                            "text": f"以下是用户上传文件 {f.filename} 的内容：\n{text}",
                        }
                    )
                else:
                    contents.append(
                        {
                            "type": "text",
                            "text": f"用户上传了文件 {f.filename}（内容未能解析，已略过）",
                        }
                    )
            except Exception as exc:
                print(f"[warn] 读取文档失败: {exc}")

    try:
        client = _get_client(provider_name)
    except RuntimeError as exc:
        return jsonify({"error": str(exc)}), 400

    def event_stream():
        accumulated_parts: List[str] = []
        usage_from_model = None
        try:
            stream = client.chat.completions.create(
                model=model_name,
                messages=history_messages
                + [
                    {
                        "role": "user",
                        "content": contents,
                    }
                ],
                stream=True,
                temperature=temperature,
                max_tokens=max_tokens,
            )
            for chunk in stream:
                choice = chunk.choices[0]
                delta_content = getattr(choice.delta, "content", None)
                if isinstance(delta_content, str):
                    text_piece = delta_content
                elif isinstance(delta_content, list):
                    text_piece = ""
                    for part in delta_content:
                        if isinstance(part, dict) and part.get("type") == "text":
                            text_piece += part.get("text", "")
                else:
                    text_piece = ""

                if text_piece:
                    accumulated_parts.append(text_piece)
                    payload = {"event": "token", "text": text_piece}
                    yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"

                # 流式响应的最后一个 chunk 可能带 usage
                usage = getattr(chunk, "usage", None)
                if usage:
                    usage_from_model = usage

            full_text = "".join(accumulated_parts).strip() or "（模型未返回文本内容）"
            usage_payload = _build_usage(message, full_text, usage_from_model)
            done_payload = {
                "event": "done",
                "text": full_text,
                "usage": usage_payload,
                "model": model_name,
                "provider": provider_name,
                "temperature": temperature,
                "max_tokens": max_tokens,
            }
            yield f"data: {json.dumps(done_payload, ensure_ascii=False)}\n\n"
        except Exception as exc:
            error_payload = {"event": "error", "text": f"后端异常：{exc}"}
            yield f"data: {json.dumps(error_payload, ensure_ascii=False)}\n\n"

    headers = {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
        "Connection": "keep-alive",
    }
    return Response(stream_with_context(event_stream()), headers=headers)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=8000, debug=True)


