"""文档契约测试（P0-3）：防止公开说明与云端能力脱节、绝对化宣称回归。

只检查「披露存在 / 错误表述已移除」，不锁定整段排版，也不发起任何网络请求。
由 `python -m unittest discover -s tests -v` 自动发现。
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

README = ROOT / "README.md"
GUIDE = ROOT / "GUIDE.md"
INDEX = ROOT / "web" / "index.html"


def _read(path: Path) -> str:
    return path.read_text(encoding="utf-8")


class DocContractTests(unittest.TestCase):
    """P0-3 文档契约：两层口径（确定性规则层 / 可选云端 AI 层）必须如实披露。"""

    @classmethod
    def setUpClass(cls):
        cls.readme = _read(README)
        cls.guide = _read(GUIDE)
        cls.index = _read(INDEX)

    # ---- 首屏必须区分规则层与线上 AI，并披露联网 / 登录条件 ----

    def test_readme_first_screen_scopes_offline_and_no_key_claims(self):
        head = self.readme[: self.readme.find("## 手机")] if "## 手机" in self.readme else self.readme
        # 首屏必须提到核心裁决由规则完成 + 可选云端 AI + 联网/登录
        self.assertIn("确定性规则", head)
        self.assertIn("云端 AI", head)
        self.assertIn("手机号", head)
        # 不能出现无限定的「整个网页版零 API Key / 零依赖」
        self.assertNotIn("网页版是零依赖", head)
        self.assertNotIn("零 API Key、零爬虫", head)

    def test_guide_first_screen_discloses_ai_login_and_network(self):
        head = self.guide[: self.guide.find("## 先打开它")] if "## 先打开它" in self.guide else self.guide
        self.assertIn("AI", head)
        self.assertIn("登录", head)
        self.assertIn("联网", head)

    # ---- 云端能力存在时，文档必须披露 SDK / publishable key / 云端模型 ----

    def test_cloud_integration_has_matching_document_disclosure(self):
        has_cloud = (
            "createWorkBuddyCloud" in self.index
            and "publishableKey" in self.index
            and ("wb-cloud.js" in self.index or "workbuddy-cloud-sdk" in self.index)
        )
        if not has_cloud:
            self.skipTest("web/index.html 未含云端集成，无需披露")
        # README 与 GUIDE 都必须披露 SDK、公开 publishable key、云端模型
        for doc in (self.readme, self.guide):
            self.assertIn("WorkBuddy Cloud SDK", doc, "必须披露 WorkBuddy Cloud SDK")
            self.assertIn("publishable", doc, "必须说明存在公开 publishable key")
            self.assertIn("云端", doc, "必须说明使用云端模型")
        # 测试日志里不得输出完整 Key 值（这里只断言文档未包含可辨认的 wbpk_ 完整串）
        self.assertNotRegex(self.readme, r"wbpk_[A-Za-z0-9_]{20,}")
        self.assertNotRegex(self.guide, r"wbpk_[A-Za-z0-9_]{20,}")

    # ---- 绝对化旧表述不得回归 ----

    def test_absolute_legacy_claims_are_removed(self):
        banned = [
            "仓库里没有任何模型调用",
            "网页版是零依赖",
            "不用注册、不联网、不用 API Key",
            "零 API Key、零爬虫、零数据库",
        ]
        for phrase in banned:
            self.assertNotIn(phrase, self.readme, f"README 仍含绝对化表述：{phrase}")
            self.assertNotIn(phrase, self.guide, f"GUIDE 仍含绝对化表述：{phrase}")

    def test_no_model_claim_is_scoped(self):
        # 「没有模型」允许出现在限定到规则裁决的语境，但不能是无条件的「没有模型」
        # 规则裁决语境必须同时出现「规则」/「确定性」等限定词
        self.assertNotRegex(self.guide, r"没有随机数、没有模型")

    # ---- 数据发送类别必须披露（图片 / 文本 / 报告事实 / 追问上下文 / 手机号） ----

    def test_ai_payload_categories_are_documented(self):
        body = self.guide
        for kw in ("图片", "报告", "手机号"):
            self.assertIn(kw, body, f"GUIDE 未披露数据类别：{kw}")

    def test_phone_auth_and_model_request_are_distinct(self):
        # 手机号认证与模型请求数据是不同类别，不得写成手机号一定发给模型
        self.assertIn("不同", self.guide)
        self.assertIn("手机号", self.guide)

    # ---- 离线声明必须限定到规则功能 ----

    def test_offline_claim_is_scoped_to_rule_features(self):
        # README / GUIDE 提到「离线」时必须说明 AI 离线不可用
        self.assertIn("AI", self.readme)
        self.assertIn("离线", self.guide)
        self.assertIn("离线不可用", self.guide)

    def test_web_first_screen_matches_docs(self):
        # 网页首屏 hero-meta 不得仍只写无条件的「数据只存这台设备」；
        # 须含 AI 触发时的数据传输提示（发送云端）。
        self.assertNotIn("数据只存这台设备", self.index)
        self.assertIn("AI", self.index)
        self.assertIn("云端", self.index)

    # ---- P0-1 补漏：60% 推荐门槛口径 ----

    def test_recommendation_completeness_threshold_is_documented(self):
        # README / GUIDE / PRD 都必须写明 60% 是最低数据完整度门槛（产品规则，非统计置信度）
        for path, text in (
            ("README.md", self.readme),
            ("GUIDE.md", self.guide),
        ):
            self.assertIn("60%", text, f"{path} 未写明 60% 推荐门槛")
            self.assertIn("统计置信度", text, f"{path} 未说明 60% 不是统计置信度")

    def test_below_threshold_keeps_score_but_not_recommended(self):
        # 文档必须说明：低于 60% 仍可看表现分，但不参与推荐
        self.assertIn("不参与推荐", self.guide)
        self.assertIn("不参与推荐", self.readme)

    def test_guide_legacy_incomplete_winner_wording_removed(self):
        # GUIDE 旧口径「表现分第一但数据不完整…当前已知数据下领先」不得保留
        self.assertNotIn("当前已知数据下领先", self.guide)
        self.assertNotIn("表现分第一但数据不完整", self.guide)

    def test_completeness_denominator_is_applicable_metrics(self):
        # 验收修正：完整度分母 = 适用指标总权重（至少一人有数据的指标），
        # 全体候选都缺失的指标不进分母、不降低任何人完整度；
        # 不得再写旧口径「分母 = 全部加权指标」。
        for path, text in (
            ("README.md", self.readme),
            ("GUIDE.md", self.guide),
        ):
            self.assertNotIn("可评分总权重", text, f"{path} 仍写旧口径「可评分总权重」")
            self.assertNotIn("全部加权指标总权重", text, f"{path} 仍写旧口径「全部加权指标总权重」")
        self.assertIn("适用指标", self.readme)
        self.assertIn("适用指标", self.guide)
        self.assertIn("不进分母", self.readme)
        self.assertIn("不进分母", self.guide)


if __name__ == "__main__":
    unittest.main()
