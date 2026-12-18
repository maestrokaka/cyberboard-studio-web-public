"""Exercise automatic repair with synthetic streaming model replies."""
import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server/modules/studio/python"))
from kimi_ai import AIError, generate
from lighting_recipe import compile_recipe


SYNTHETIC_KEY = "synthetic-studio-repair-key"
REQUEST = {"requestId": "repair-fixture", "ai": {"provider": "minimax", "apiKey": SYNTHETIC_KEY},
           "brief": "青色光带左右扫动。", "frameCount": 80, "speedMs": 50}
INITIAL_STAGES = ["ai_request", "ai_receiving", "ai_compile", "ai_quality"]
REPAIR_STAGES = ["ai_repair", "ai_repair_request", "ai_repair_receiving",
                 "ai_repair_compile", "ai_repair_quality"]


class FixtureStream:
    def __init__(self, *recipes):
        self.recipes = iter(recipes)
        self.requests = []
        self.urls = []

    def open(self, request, timeout):
        self.urls.append(request.full_url)
        self.requests.append(json.loads(request.data))
        events = [
            {"choices": [{"delta": {"reasoning_content": "fixture draft"}, "finish_reason": None}]},
            {"choices": [{"delta": {"content": json.dumps(next(self.recipes))}, "finish_reason": "stop"}]},
            {"choices": [], "usage": {"prompt_tokens": 20, "completion_tokens": 10, "total_tokens": 30}},
        ]
        response = io.BytesIO("".join(f"data: {json.dumps(event)}\n\n" for event in events).encode())
        response.headers = {"Content-Type": "text/event-stream"}
        return response


def recipe(moving):
    layer = {"kind": "solid", "color": "#00FFFF"}
    if moving:
        layer.update(kind="scan", axis="x", width=0.2, position={"from": 0, "to": 1})
    return {"version": 1, "name": "合成测试", "description": "青色扫光", "frame_count": 80,
            "speed_ms": 50, "palette": ["#00FFFF"], "scenes": [
                {"name": "扫光", "start": 0, "end": 80, "top": [layer],
                 "keys": [{"kind": "solid", "color": "#00FFFF"}]}]}


class RepairProgressTests(unittest.TestCase):
    def setUp(self):
        self.stages = []

    def progress(self, stage, message):
        self.stages.append(stage)

    def test_first_success_uses_the_initial_stages(self):
        opener = FixtureStream(recipe(True))
        result = generate(REQUEST, progress=self.progress, opener=opener)
        self.assertFalse(result["repaired"])
        self.assertEqual(self.stages, INITIAL_STAGES)
        payload, = opener.requests
        self.assertEqual(opener.urls, ["https://api.minimax.cn/v1/chat/completions"])
        self.assertEqual(payload["model"], "DeepSeek-Flash")
        self.assertEqual(result["provider"], "minimax")
        self.assertEqual(result["design"]["ai"]["model"], payload["model"])
        self.assertEqual(payload["reasoning_effort"], "low")
        self.assertNotIn("reasoning_split", payload)
        self.assertTrue(payload["stream_options"]["include_usage"])
        self.assertEqual(payload["max_completion_tokens"], 24000)
        self.assertNotIn("thinking", payload)

    def test_subscription_reference_image_uses_minimax_format(self):
        from PIL import Image
        from ai_images import normalize

        raw = io.BytesIO()
        Image.new("RGB", (32, 32), "cyan").save(raw, format="PNG")
        opener = FixtureStream(recipe(True))
        generate({**REQUEST, "images": [normalize(raw.getvalue())]}, opener=opener)
        payload, = opener.requests
        self.assertEqual(payload["model"], "DeepSeek-Flash")
        image, = [part["image_url"] for message in payload["messages"]
                  if isinstance(message["content"], list) for part in message["content"]
                  if part["type"] == "image_url"]
        self.assertEqual(image["detail"], "default")
        self.assertTrue(image["url"].startswith("data:image/jpeg;base64,"))

    def test_quality_retry_keeps_every_step_in_repair_phase(self):
        opener = FixtureStream(recipe(False), recipe(True))
        result = generate(REQUEST, progress=self.progress, opener=opener)
        self.assertTrue(result["repaired"])
        self.assertEqual(self.stages, INITIAL_STAGES + REPAIR_STAGES)
        self.assertEqual([r["model"] for r in opener.requests], ["DeepSeek-Flash"] * 2)
        self.assertEqual(opener.urls, ["https://api.minimax.cn/v1/chat/completions"] * 2)

    def test_second_quality_failure_stops_after_repair(self):
        opener = FixtureStream(recipe(False), recipe(False))
        with self.assertRaises(AIError) as failure:
            generate(REQUEST, progress=self.progress, opener=opener)
        self.assertEqual(failure.exception.code, "ai_quality_failed")
        self.assertEqual(self.stages, INITIAL_STAGES + REPAIR_STAGES)
        self.assertEqual(len(opener.requests), 2)

    def test_repair_detail_redacts_the_key_before_clipping(self):
        opener = FixtureStream(recipe(True), recipe(True))
        with patch("lighting_recipe.compile_recipe", side_effect=[
                ValueError("x" * 895 + SYNTHETIC_KEY), compile_recipe(recipe(True))]):
            result = generate(REQUEST, opener=opener)
        self.assertTrue(result["repaired"])
        repair = opener.requests[1]["messages"][-1]["content"]
        detail = repair.split("\n校验原因：", 1)[1].split("\n上一版输出", 1)[0]
        self.assertEqual(detail, "x" * 895 + "[reda")
        self.assertNotIn(SYNTHETIC_KEY[:5], detail)


if __name__ == "__main__":
    unittest.main()
