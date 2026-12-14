"""Ephemeral official-model worker. Input and credentials use stdin only."""
from __future__ import annotations

import json
import sys

from ai_images import ImageError, from_payload
from kimi_ai import AIClient, AIError, configuration, generate

MAX_REQUEST = 8 * 1024 * 1024
MAX_OUTPUT = 4 * 1024 * 1024


def strict_json(raw):
    def pairs(items):
        result = {}
        for key, value in items:
            if key in result:
                raise ValueError("duplicate field")
            result[key] = value
        return result
    return json.loads(raw, object_pairs_hook=pairs,
                      parse_constant=lambda _: (_ for _ in ()).throw(ValueError("non-finite value")))


def redact(value, secret):
    if isinstance(value, dict):
        return {key: redact(item, secret) for key, item in value.items()
                if key.lower() not in ("apikey", "api_key", "canceltoken")}
    if isinstance(value, list):
        return [redact(item, secret) for item in value]
    return value.replace(secret, "[redacted]") if isinstance(value, str) and secret else value


def main():
    secret = ""
    request_id = None

    def send(value):
        record = json.dumps(redact(value, secret), ensure_ascii=False,
                            separators=(",", ":"), allow_nan=False).encode("utf-8")
        if len(record) > MAX_OUTPUT:
            raise AIError("web_response_large", "生成结果超过网页读取上限。")
        sys.stdout.buffer.write(record + b"\n")
        sys.stdout.buffer.flush()

    try:
        raw = sys.stdin.buffer.read(MAX_REQUEST + 1)
        if len(raw) > MAX_REQUEST:
            raise AIError("web_request_large", "创作请求过大，请减少参考图。")
        payload = strict_json(raw)
        del raw
        if not isinstance(payload, dict):
            raise ValueError("invalid request")
        request_id = payload.get("requestId")
        secret = payload.get("ai", {}).get("apiKey", "")

        def progress(stage, message):
            send({"event": "progress", "stage": stage, "message": message,
                  "requestId": request_id})

        operation = sys.argv[1] if len(sys.argv) == 2 else ""
        if operation == "generate":
            result = generate(payload, progress=progress)
        elif operation == "test":
            result = AIClient(configuration(payload.get("ai")), timeout=45).test_connection()
        elif operation == "images":
            result = {"images": from_payload(payload.get("images"))}
        else:
            raise ValueError("invalid action")
        send({"result": result})
        return 0
    except AIError as error:
        send({"error": {"code": error.code, "message": error.message}})
    except ImageError as error:
        send({"error": {"code": "ai_image_invalid", "message": str(error)}})
    except (ValueError, TypeError, KeyError, RecursionError, UnicodeDecodeError):
        send({"error": {"code": "web_invalid_request", "message": "创作请求无效，请调整后重试。"}})
    except Exception:
        send({"error": {"code": "web_ai_failed", "message": "创作服务未能完成请求，请稍后再试。"}})
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
