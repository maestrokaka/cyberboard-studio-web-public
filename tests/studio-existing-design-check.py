"""Exercise new and existing-work generation against synthetic model responses."""
import copy
import io
import json
import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server/modules/studio/python"))
from ai_quality import inspect_design_quality
from kimi_ai import AIError, creative_messages, generate
from lighting_recipe import RESERVED_LEDS, RecipeError, compile_recipe


class FixtureOpener:
    def __init__(self, *results):
        self.results = iter(results)
        self.requests = []

    def open(self, request, timeout):
        self.requests.append(json.loads(request.data))
        result = {"choices": [{"message": {"content": json.dumps(next(self.results))}, "finish_reason": "stop"}]}
        response = io.BytesIO(json.dumps(result).encode("utf-8"))
        response.headers = {"Content-Type": "application/json"}
        return response


def recipe(count, speed, *, top="#DD2040", keys="#22CCEE"):
    return {"version": 1, "name": "新灯效", "description": "合成测试灯效", "frame_count": count,
            "speed_ms": speed, "palette": ["#DD2040", "#22CCEE"], "scenes": [
                {"name": "定格", "start": 0, "end": count,
                 "top": [{"kind": "solid", "color": top}] if top else [],
                 "keys": [{"kind": "solid", "color": keys}] if keys else []}]}


def source(top=5, keys=3, speed=140):
    return {"id": "fixture-original", "name": "原有作品", "description": "原作配色与轮廓",
            "speed_ms": speed, "frame_count": top, "preview_brightness": 78,
            "frames": [["#f200a1"] * 200 for _ in range(top)],
            "keyframes": [["#000000" if i in RESERVED_LEDS else "#a110f0" for i in range(90)]
                          for _ in range(keys)],
            "stages": [{"name": "原始阶段", "end": top}], "extra": "unrelated-client-metadata"}


def request(base, scope, **options):
    return {"requestId": "existing-fixture", "ai": {"provider": "minimax", "apiKey": "synthetic-studio-demo-key"},
            "brief": "保持静态纯色主题，改配色", "scope": scope, "baseDesign": base, **options}


def scan(color):
    return {"kind": "scan", "axis": "x", "color": color, "width": 0.32,
            "position": {"from": 0, "to": 1}}


def key_pulse(color, glow):
    return [{"kind": "solid", "color": color},
            {"kind": "wave", "color": glow, "opacity": 0.3, "phase": {"from": 0, "to": 1}}]


def light_center(frame):
    columns = [index % 40 for index, color in enumerate(frame) if color != "#000000"]
    return sum(columns) / len(columns)


class FlashLightingTests(unittest.TestCase):
    def test_flash_uses_real_frame_interval_and_separates_meteors_from_rain(self):
        for ms, pose, blink in ((50, 12, 3), (30, 20, 5)):
            data = request(None, "both", brief="像素眼眨眼", frameCount=100, speedMs=ms)
            system = creative_messages(data)[0]["content"]
            self.assertIn(f"至少{pose}帧", system)
            self.assertIn(f"闭合约{blink}帧", system)
        data["brief"] = "流星雨"
        system = creative_messages(data)[0]["content"]
        self.assertIn("亮核", system)
        self.assertNotIn("雨景：", system)
        self.assertIn("wave.phase单位是周期", system)
        self.assertNotIn("眼睑", system)
        data["ai"]["model"] = "MiniMax-M4"
        self.assertNotIn("wave.phase单位是周期", creative_messages(data)[0]["content"])

    def test_missing_motion_repaired_per_track(self):
        good = recipe(100, 40)
        good["scenes"][0].update(top=[scan("#00FFFF")], keys=[scan("#FF8000")])
        for brief, field, layers, label in (
                ("单色扫光", "top", [{"kind": "solid", "color": "#00FFFF"}], "顶屏"),
                ("像素眼眨眼", "top", [{"kind": "bitmap", "rows": ["111"]}], "顶屏"),
                ("蓝色流星，轴灯同步", "keys", [], "轴灯"),
                ("蓝色流星轴灯跟随", "keys", [{"kind": "solid", "color": "#FF8000"}], "轴灯")):
            with self.subTest(brief=brief):
                bad = copy.deepcopy(good)
                bad["scenes"][0][field] = layers
                opener = FixtureOpener(bad, good)
                result = generate(request(None, "both", brief=brief, frameCount=100, speedMs=40), opener=opener)
                self.assertTrue(result["repaired"])
                self.assertEqual(result["design"]["ai"]["promptVersion"], 11)
                self.assertIn(label + "整段没有可见变化", opener.requests[1]["messages"][-1]["content"])

    def test_explicit_static_off_and_negation_do_not_force_motion(self):
        for brief in ("顶屏静态，轴灯扫光", "不要眨眼，轴灯扫光", "保留固定画面，轴灯扫光"):
            response = recipe(100, 40)
            response["scenes"][0]["keys"] = [scan("#FF8000")]
            result = generate(request(None, "both", brief=brief, frameCount=100, speedMs=40),
                              opener=FixtureOpener(response))
            self.assertFalse(result["repaired"])
        response = recipe(100, 40, keys=None)
        response["scenes"][0]["top"] = [scan("#00FFFF")]
        for brief in ("扫光，轴灯不要跟随", "蓝色流星，关闭轴灯", "只要顶屏扫光"):
            self.assertFalse(generate(request(None, "both", brief=brief, frameCount=100, speedMs=40),
                                      opener=FixtureOpener(response))["repaired"])

    def test_scoped_patch_keeps_static_top_and_original_timing(self):
        original = recipe(100, 40)
        base = compile_recipe(original)
        patch = {"version": 1, "changes": [{"scene": 0, "target": "keys", "layers": [scan("#FFAA00")]}]}
        opener = FixtureOpener(patch)
        revised = generate(request(base, "keys", baseRecipe=original, brief="只把轴灯改成金色扫光"),
                           opener=opener)["design"]
        system = opener.requests[0]["messages"][0]["content"]
        self.assertIn("补丁JSON Schema", system)
        self.assertNotIn("配方JSON Schema", system)
        self.assertIn("仍需保留的层", system)
        self.assertEqual(revised["frames"], base["frames"])
        self.assertNotEqual(revised["keyframes"], base["keyframes"])
        self.assertEqual(revised["speed_ms"], base["speed_ms"])

    def test_requested_seamless_motion_cannot_teleport_back_across_the_board(self):
        original = recipe(100, 40)
        original["scenes"][0]["top"] = [scan("#00FFFF")]
        looping = copy.deepcopy(original)
        looping["scenes"][0]["top"] = [{"kind": "wave", "color": "#00FFFF", "frequency": 1,
                                         "power": 6, "phase": {"from": 0, "to": 1}}]
        opener = FixtureOpener(original, looping)
        result = generate(request(None, "both", brief="无缝向右扫光", frameCount=100, speedMs=40), opener=opener)
        self.assertTrue(result["repaired"])
        self.assertEqual(result["design"]["frames"][0], result["design"]["frames"][-1])

    def test_failed_motion_repair_stops_after_two_calls(self):
        unlit = recipe(100, 40, keys=None)
        unlit["scenes"][0]["top"] = [scan("#00FFFF")]
        opener = FixtureOpener(unlit, unlit)
        data = request(None, "both", brief="青色扫光，轴灯跟随", frameCount=100, speedMs=40)
        with self.assertRaises(AIError) as error:
            generate(data, opener=opener)
        self.assertEqual(error.exception.code, "ai_quality_failed")
        self.assertEqual(len(opener.requests), 2)
        data["ai"]["model"] = "MiniMax-M4"
        self.assertFalse(generate(data, opener=FixtureOpener(unlit))["repaired"])


class NewCompositionTests(unittest.TestCase):
    def compile_prompt(self, brief, response):
        opener = FixtureOpener(response)
        result = generate(request(None, "both", brief=brief, timing="auto"), opener=opener)
        self.assertFalse(result["repaired"])
        self.assertEqual(len(opener.requests), 1)
        message = json.loads(opener.requests[0]["messages"][1]["content"])
        self.assertEqual(message["创作描述"], brief)
        self.assertNotIn("选定作品像素摘要", message)
        self.assertNotIn("选定基础配方", message)
        design = result["design"]
        self.assertTrue(design["ai"]["quality"]["passed"])
        self.assertEqual(set(design["ai"]["quality"]["metrics"]["regions"]), {"top", "keys"})
        self.assertTrue(all(frame[i] == "#000000" for frame in design["keyframes"] for i in RESERVED_LEDS))
        return design

    def test_horizontal_scan_honors_requested_duration(self):
        response = recipe(75, 40)
        response["scenes"][0].update(top=[scan("#00FFFF")], keys=[scan("#00FFFF")])
        design = self.compile_prompt("青色光带从左扫到右，轴灯跟着走，3秒循环。", response)
        self.assertEqual(len(design["frames"]) * design["speed_ms"], 3000)
        self.assertLess(light_center(design["frames"][18]), light_center(design["frames"][56]))
        self.assertNotEqual(design["keyframes"][18], design["keyframes"][56])

    def test_wordmark_scrolls_left_with_warm_keys(self):
        response = recipe(100, 40, keys="#FF8000")
        response["scenes"][0]["top"] = [{"kind": "text", "text": "MIAMI", "color": "#FF8000",
                                          "x": {"from": 0.8, "to": 0.2}}]
        design = self.compile_prompt("黑底上橙色字样 MIAMI 向左滚动，轴灯用暖橙。", response)
        self.assertGreater(light_center(design["frames"][25]), light_center(design["frames"][75]))
        self.assertEqual(set(design["keyframes"][50]), {"#000000", "#FF8000"})

    def test_blink_has_visible_open_closed_and_return_poses(self):
        response = recipe(100, 60)
        open_pose = ["0011100", "0111110", "1102011", "0111110", "0011100"]
        shut_pose = ["0000000", "0000000", "1111111", "0000000", "0000000"]
        response["scenes"] = [{"name": name, "start": start, "end": end,
                               "top": [{"kind": "bitmap", "rows": pixels, "palette": ["#902BFF", "#CC88FF"]}],
                               "keys": key_pulse(key_color, "#32204C")}
                              for name, start, end, pixels, key_color in [
                                  ("睁开", 0, 40, open_pose, "#902BFF"),
                                  ("闭合", 40, 44, shut_pose, "#CC55FF"),
                                  ("回到睁开", 44, 100, open_pose, "#902BFF")]]
        design = self.compile_prompt("紫色像素眼眨眼，轴灯跟着亮起。", response)
        self.assertEqual(design["speed_ms"], 60)
        self.assertEqual(design["frames"][0], design["frames"][-1])
        self.assertNotEqual(design["frames"][0], design["frames"][42])
        self.assertNotEqual(design["keyframes"][0], design["keyframes"][42])

    def test_short_named_character_gets_bitmap_guidance_and_normalizes_model_rows(self):
        brief = "帮我设计一款皮卡丘的灯效"
        response = recipe(100, 60)
        palette = ["#FFFF00", "#000000", "#FF0000"]
        open_pose = ["020000020", "011000110", "011111110", "113212311", "011111110"]
        closed_pose = ["020000020", "011000110", "011111110", "113111311", "011111110"]
        response["palette"] = palette
        response["scenes"] = [
            {"name": name, "start": start, "end": end,
             "top": [{"kind": "bitmap", "rows": pixels, "palette": palette, "blend": "replace"}],
             "keys": key_pulse(key_color, "#322400")}
            for name, start, end, pixels, key_color in [
                ("保持", 0, 62, open_pose, "#DDB000"),
                ("眨眼", 62, 66, closed_pose, "#FFFF00"),
                ("恢复", 66, 100, open_pose, "#DDB000"),
            ]
        ]
        uneven = copy.deepcopy(response)
        uneven["scenes"][0]["top"][0]["rows"][0] = "02000002"
        wide = copy.deepcopy(response)
        wide["scenes"][0]["top"][0]["rows"] = ["0" * 17 + row + "0" * 17 for row in open_pose]
        lit_overflow = copy.deepcopy(response)
        lit_overflow["scenes"][0]["top"][0]["rows"] = ["1" + "0" * 39 + "1"] * 5
        for input_recipe in (uneven, wide, lit_overflow):
            with self.assertRaises(RecipeError):
                compile_recipe(input_recipe)
        expected = compile_recipe(response)
        for case, replies in (("equal-width", (response,)), ("uneven", (uneven,)),
                              ("transparent-overflow", (wide,)), ("lit-overflow", (lit_overflow, response))):
            with self.subTest(case=case):
                opener = FixtureOpener(*replies)
                result = generate(request(None, "both", brief=brief, timing="auto"), opener=opener)
                self.assertIs(result["repaired"], case == "lit-overflow")
                self.assertEqual(len(opener.requests), len(replies))
                system, user = opener.requests[0]["messages"]
                self.assertEqual(json.loads(user["content"])["创作描述"], brief)
                self.assertIn("五行等宽的紧凑 bitmap", system["content"])
                self.assertIn("0透明", system["content"])
                if case == "lit-overflow":
                    self.assertIn("40", opener.requests[1]["messages"][-1]["content"])
                design = result["design"]
                self.assertEqual((len(design["frames"]), len(design["keyframes"]), design["speed_ms"]), (100, 100, 60))
                self.assertTrue(design["ai"]["quality"]["passed"])
                if case == "transparent-overflow":
                    self.assertEqual(Counter(design["frames"][0]), Counter(expected["frames"][0]))
                    rows = design["ai"]["recipe"]["scenes"][0]["top"][0]["rows"]
                    self.assertEqual([row.strip("0") for row in rows], [row.strip("0") for row in open_pose])
                else:
                    self.assertEqual(design["frames"], expected["frames"])
                self.assertEqual(design["keyframes"], expected["keyframes"])
                self.assertNotEqual(design["frames"][0], design["frames"][63])
                self.assertNotEqual(design["keyframes"][0], design["keyframes"][63])
                self.assertNotEqual(design["keyframes"][0], design["keyframes"][30])
                self.assertTrue(all(frame[i] == "#000000" for frame in design["keyframes"] for i in RESERVED_LEDS))

    def test_short_prompts_get_relevant_theme_guidance_without_reusing_a_prescribed_animation(self):
        cases = {
            "霓虹雨夜": "雨景：",
            "蓝鲸游过": "水中主体：",
            "金色闪电": "电光：",
            "MIAMI 左移": "字样：",
        }
        for brief, expected in cases.items():
            with self.subTest(brief=brief):
                system, user = creative_messages(request(None, "both", brief=brief, timing="auto"))
                guidance, schema = system["content"].split("配方JSON Schema：\n")
                self.assertEqual(json.loads(user["content"])["创作描述"], brief)
                self.assertEqual(json.loads(schema)["type"], "object")
                self.assertIn(expected, guidance)
                for other in set(cases.values()) - {expected}:
                    self.assertNotIn(other, guidance)
                self.assertNotIn('"scenes":', guidance)


class FreshCompositionTimelineTests(unittest.TestCase):
    def quality(self, top, keys=None, *, brief="做一个橙色灯效", fresh=True):
        keys = top if keys is None else keys
        design = {"speed_ms": 60, "frames": [[color] * 200 for color in top],
                  "keyframes": [["#000000" if i in RESERVED_LEDS else color for i in range(90)] for color in keys]}
        return inspect_design_quality(design, brief=brief, fresh=fresh)

    def test_one_small_event_in_a_long_wrapped_hold_is_blocked(self):
        colors = ["#DD6600"] * 75 + ["#FFCC00"] * 10 + ["#DD6600"] * 15
        report = self.quality(colors)
        self.assertFalse(report["passed"])
        self.assertIn("long_identical_hold", {issue["code"] for issue in report["issues"]})
        timeline = report["metrics"]["timeline"]
        self.assertEqual(timeline["changed_transitions"], 2)
        self.assertEqual(timeline["longest_visible_hold_ms"], 5400)
        self.assertEqual(timeline["longest_visible_hold_fraction"], 0.9)
        self.assertTrue(self.quality(colors, brief="长时间定格展示主画面，眨眼一次后恢复。")["passed"])
        self.assertTrue(self.quality(colors, fresh=False)["passed"])

    def test_quantized_short_pauses_and_a_static_secondary_track_are_valid(self):
        colors = [f"#FF{index * 4 + 20:02X}00" for index in range(20) for _ in range(5)]
        report = self.quality(colors, ["#FF4000"] * len(colors), brief="橙色灯带连续变化，轴灯保持同色。")
        self.assertTrue(report["passed"])
        self.assertEqual(report["metrics"]["timeline"]["longest_visible_hold_ms"], 300)

    def test_single_key_jitter_does_not_hide_stationary_animation(self):
        design = source(top=100, keys=100, speed=60)
        for index, frame in enumerate(design["keyframes"]):
            frame[0] = f"#A110{238 + index % 2:02X}"
        brief = "青色光带横向扫动，顶屏与轴灯联动。"
        report = inspect_design_quality(design, brief=brief)
        self.assertFalse(report["passed"])
        self.assertIn("long_identical_hold", {issue["code"] for issue in report["issues"]})
        timeline = report["metrics"]["timeline"]
        self.assertEqual(timeline["raw_changed_transitions"], 100)
        self.assertEqual(timeline["changed_transitions"], 0)
        self.assertEqual(timeline["longest_visible_hold_ms"], 6000)
        self.assertTrue(inspect_design_quality(design, brief="保留定格画面，轴灯柔光。")["passed"])
        self.assertTrue(inspect_design_quality(design, brief=brief, fresh=False)["passed"])

        design["speed_ms"] = 20
        shorter = inspect_design_quality(design, brief=brief)
        self.assertFalse(shorter["passed"])
        self.assertIn("static_output", {issue["code"] for issue in shorter["issues"]})

    def test_small_steps_accumulate_across_rotated_breathing_cycles(self):
        levels = [32, 33, 34, 35, 36, 35, 34, 33] * 12
        for offset in (0, 2, 4, 6):
            with self.subTest(offset=offset):
                colors = [f"#FF{level:02X}00" for level in levels[offset:] + levels[:offset]]
                report = self.quality(colors, ["#FF4000"] * len(colors), brief="顶屏慢慢呼吸，轴灯保持同色。")
                self.assertTrue(report["passed"])
                timeline = report["metrics"]["timeline"]
                self.assertEqual(timeline["raw_changed_transitions"], len(levels))
                self.assertEqual(timeline["changed_transitions"], len(levels) // 4)
                self.assertEqual(timeline["longest_visible_hold_ms"], 240)

    def test_single_lit_pixel_sweep_counts_as_visible_motion(self):
        design = source(top=100, keys=100, speed=60)
        for index, frame in enumerate(design["frames"]):
            frame[:] = ["#000000"] * len(frame)
            frame[80 + index // 5] = "#FF6600"
        report = inspect_design_quality(design, brief="一颗灯珠沿顶屏横向扫过，轴灯保持同色。")
        self.assertTrue(report["passed"])
        timeline = report["metrics"]["timeline"]
        self.assertEqual(timeline["changed_transitions"], 20)
        self.assertEqual(timeline["longest_visible_hold_ms"], 300)

    def test_wrapped_dark_gap_requires_intent_or_an_active_second_track(self):
        dark = ["#000000"] * 20
        movement = [f"#FF{index + 40:02X}00" for index in range(60)]
        colors = dark + movement + dark
        report = self.quality(colors)
        self.assertFalse(report["passed"])
        self.assertIn("long_combined_dark_gap", {issue["code"] for issue in report["issues"]})
        timeline = report["metrics"]["timeline"]
        self.assertEqual(timeline["visible_frame_count"], 60)
        self.assertEqual(timeline["longest_dark_loop_ms"], 2400)
        self.assertTrue(self.quality(colors, brief="橙色光带入场和离场，首尾有暗场。")["passed"])
        self.assertTrue(self.quality(colors, ["#FF5500"] * len(colors))["passed"])

    def test_bounded_dark_check_respects_only_enabled_track_at_low_brightness(self):
        colors = [f"#0000{value:02X}" for value in (4, 6, 8, 6)] * 25
        report = self.quality(["#000000"] * len(colors), colors,
                              brief="关闭顶屏，轴灯亮度低一点，慢慢呼吸。")
        self.assertTrue(report["passed"])
        self.assertEqual(report["metrics"]["timeline"]["visible_frame_count"], 0)


class ExistingCompositionTests(unittest.TestCase):
    def test_keys_preserve_exact_top_and_out_of_range_compiler_speed(self):
        base = source()
        before = copy.deepcopy(base)
        opener = FixtureOpener(recipe(3, 100, top=None))
        design = generate(request(base, "keys"), opener=opener)["design"]
        self.assertEqual(base, before)
        self.assertEqual(design["frames"], base["frames"])
        self.assertEqual(design["stages"], base["stages"])
        self.assertEqual(len(design["keyframes"]), 3)
        self.assertEqual(design["keyframes"][0][0], "#22CCEE")
        self.assertTrue(all(frame[i] == "#000000" for frame in design["keyframes"] for i in RESERVED_LEDS))
        self.assertEqual(design["speed_ms"], 140)
        self.assertEqual(design["preview_brightness"], 78)
        self.assertEqual(design["ai"]["timing"]["loop_seconds"], 2.1)
        self.assertNotIn("recipe", design["ai"])

    def test_top_preserves_original_keys_and_can_be_revised_again(self):
        base = source(speed=2)
        opener = FixtureOpener(recipe(5, 10, keys=None), recipe(3, 10, top=None, keys="#FFCC22"))
        revised = generate(request(base, "top"), opener=opener)["design"]
        self.assertEqual(revised["keyframes"], base["keyframes"])
        self.assertEqual(revised["speed_ms"], 2)
        self.assertEqual(revised["frames"][0][0], "#DD2040")
        self.assertEqual(revised["stages"], ["定格"] * 5)
        self.assertNotIn("recipe", revised["ai"])
        second = generate(request(revised, "keys"), opener=opener)["design"]
        self.assertEqual(second["frames"], revised["frames"])
        self.assertEqual(second["keyframes"][0][0], "#FFCC22")
        self.assertEqual(second["speed_ms"], 2)

    def test_both_uses_actual_rgb_reference_and_independent_track_counts(self):
        base = source(3, 255, 40)
        opener = FixtureOpener(recipe(255, 40))
        design = generate(request(base, "both"), opener=opener)["design"]
        self.assertEqual((len(design["frames"]), len(design["keyframes"])), (3, 255))
        self.assertEqual(design["frame_count"], 3)
        self.assertEqual(design["stages"], ["定格"] * 3)
        self.assertNotIn("recipe", design["ai"])
        message = opener.requests[0]["messages"][1]["content"]
        reference = json.loads(message)["选定作品像素摘要"]
        self.assertEqual(reference["top"]["samples"][0]["rgb_rows_rle"][0], "40*F200A1")
        self.assertEqual([frame["index"] for frame in reference["keys"]["samples"]], [0, 127, 254])
        self.assertEqual(reference["keys"]["frame_count"], 255)
        self.assertNotIn("unrelated-client-metadata", message)
        self.assertNotIn(base["id"], message)

    def test_canonical_full_result_supports_existing_strict_patch(self):
        base = source(3, 3, 40)
        patch = {"version": 1, "changes": [
            {"target": "keys", "scene": 0, "layers": [{"kind": "solid", "color": "#FFCC22"}]}]}
        opener = FixtureOpener(recipe(3, 40), patch)
        current = generate(request(base, "both"), opener=opener)["design"]
        exact_recipe = current["ai"]["recipe"]
        canonical = compile_recipe(exact_recipe)
        self.assertEqual(current["frames"], canonical["frames"])
        self.assertEqual(current["keyframes"], canonical["keyframes"])
        revised = generate(request(current, "keys", baseRecipe=exact_recipe), opener=opener)["design"]
        self.assertEqual(revised["frames"], current["frames"])
        self.assertIn("recipe", revised["ai"])
        self.assertEqual(revised["keyframes"][0][0], "#FFCC22")

    def test_canonical_top_recolor_preserves_motion_mask_and_keys(self):
        original_recipe = recipe(75, 40)
        original_recipe["scenes"][0].update(top=[scan("#00FFFF")], keys=[scan("#00FFFF")])
        base = compile_recipe(original_recipe)
        original = copy.deepcopy(base)
        patch = {"version": 1, "changes": [{"target": "top", "scene": 0, "layers": [scan("#FF00FF")]}]}
        opener = FixtureOpener(patch)
        revised = generate(request(base, "top", baseRecipe=original_recipe, timing="auto",
                                   brief="保留扫光方向和节奏，把顶屏青色换成洋红，轴灯保持原样。"), opener=opener)["design"]
        self.assertEqual(base, original)
        self.assertEqual(revised["keyframes"], original["keyframes"])
        self.assertEqual(revised["speed_ms"], original["speed_ms"])
        self.assertNotEqual(revised["frames"], original["frames"])
        self.assertEqual(revised["frames"], [["#" + color[3:5] + "00" + color[5:] for color in frame]
                                              for frame in original["frames"]])

    def test_refuse_invalid_base_before_model_request(self):
        opener = FixtureOpener()
        base = source()
        base["keyframes"][1][57] = "#A110F0"
        with self.assertRaises(AIError) as caught:
            generate(request(base, "keys"), opener=opener)
        self.assertEqual(caught.exception.code, "ai_base_invalid")
        with self.assertRaises(AIError) as caught:
            generate(request(source(3, 3, 40), "top", baseRecipe=recipe(3, 40)), opener=opener)
        self.assertEqual(caught.exception.code, "ai_base_invalid")
        self.assertFalse(opener.requests)

    def test_identical_raw_pixels_do_not_count_as_a_revision(self):
        base = source()
        unchanged = recipe(3, 100, top=None, keys="#A110F0")
        opener = FixtureOpener(unchanged, unchanged)
        with self.assertRaises(AIError) as caught:
            generate(request(base, "keys"), opener=opener)
        self.assertEqual(caught.exception.code, "ai_recipe_invalid")
        self.assertEqual(len(opener.requests), 2)


if __name__ == "__main__":
    unittest.main()
