#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""AI 驾驭能力评估 v4 —— 只评「光靠对话记录能判」的指标（7 维度 · 15 项 · 3 档）

数据来源：dims/AI驾驭能力评价7维度评价体系(21b)-v9.xlsx
          01-使用说明 / 02-指标表 / 03-题目与扫描 / 04-报告模板

--------------------------------------------------------------------------
v4 相对 v3 的唯一改动：剔除 6 项「靠对话记录判不了」的指标
--------------------------------------------------------------------------
这 6 项在 21b-v9 里明确要求「对话之外」的证据，纯文本判定只能靠猜，
强行打分会产生系统性偏差（见 trans/advice_261202.md 第四部分）：

| 指标 | 名称       | 规范要求的额外证据                     | 纯对话判会怎样                    |
|------|------------|----------------------------------------|-----------------------------------|
| B23  | 交付前验证 | 最终件 vs AI 输出的差异 + 回读痕迹     | 只能看用户说「我检查了」，判不出改了什么 |
| B24  | 质量责任   | 交付后单题作答 + 差异比对              | 完全无法计分（本批数据 0/51）      |
| B9   | 质量参照   | 对话 + 附件上传时点                    | 分不清「事前给样例」还是「事后补」 |
| B14  | 背景缺口   | 对话 + 附件时点                        | 分不清「AI 追问后才补」还是「前置给齐」 |
| B3   | 工具适配   | 对话 + 调用元数据                      | 看不到实际调用了哪些工具           |
| B4   | 平台比较   | 对话 + 平台/模型切换记录               | 看不到跨平台切换，系统性低估       |

**怎么剔除的**（不是删代码，是运行时过滤，好处是随时可回滚）：
  `EXCLUDED_BEHAVIORS` 列在下面；`_load_behaviors()` 读 spec 后把这几项过滤掉，
  后续所有环节（定位 / 扫描 / 判分 / 聚合 / 报告 / 仲裁）都看不见它们。

**对维度的影响**（必须知道）：
  dim01 问题定义   3 题 → 2 题（B1 B2）
  dim02 问题拆解   4 题 → 2 题（B6 B11）
  dim03 分析与验证 3 题 → 3 题（不变）
  dim04 解决方案   2 题 → 2 题（不变）
  dim05 交付成果   4 题 → 1 题（只剩 B7）
  dim06 阐释交付   3 题 → 3 题（不变）
  dim07 迭代与判断 2 题 → 2 题（不变）

  有效项从 21 降到 15。

**v4 不做维度聚合**：本模块只产出「每个指标一个分」，`dim` 字段仅作标签透传。
维度分、总分、档位词都由下游（run_scores.py / batch_scores.py / 报告模板）
自行计算 —— 那属于评价体系设计，不属于行为判定。`Assessment` 对象里
因此没有 `dims` / `overall` 字段。

要恢复某项（例如接上了平台切换记录），把它从 `EXCLUDED_BEHAVIORS` 里去掉即可。

--------------------------------------------------------------------------
与 v2 的核心区别（v3 起就有，v4 沿用）
--------------------------------------------------------------------------
1. **5 档 → 3 档**
   v2 用 1–5 档锚点 + 单点封顶 + 跨任务不降 + k/b 计数。
   v9 只保留 L1(1 分) / L2(3 分) / L3(5 分)，且明确写着：
     「窗口内取最强的一条定档。证据条数不进分数——命中 3 次和 1 次分数一样」
   所以 k、b、封顶、一致性指数全部删除。

2. **不切任务块，只认两个锚点**
   v2 有 P1 / O1 / A_out / O_last / A_final 五个锚点 + 任务块切分。
   v9 只有两个（01 页第二节）：
     开工点 = 用户第一次提出要产出的那条消息
     交件点 = 最后一次定稿，其后只剩「谢谢」「收到」
   且「一个会话里做了几件事，也不切块、不分别计分：机会取并集，证据取最强」。

3. **分层取代可观测性类型**
   v2：基线型 / 条件型 / 风险型 / 场景外型 → 决定无命中记 0 还是 N/A。
   v9：
     无条件 10 项（B1 B2 B6 B7 B8 B9 B10 B11 B17 B23）→ 无证据 = L1
     条件 10 项（B3 B4 B5 B12 B13 B14 B15 B16 B18 B25）→ 必要条件不在 = 不计分
     题测 1 项（B24）→ 交付后单题作答

4. **L3 要求「自发」+「位置对」**
   三条全满足才是 L3：自发（不是被问出来的）、位置对（在该项窗口内）、
   达到判据。被 AI 追问后才做 → 最多 L2。

5. **反证只做剔除，不降档**
   「把那条证据剔除。剔除后没有有效证据才判 L1。不降档，最低 1 分，没有 0 分。」

6. **防重复计分（新增，本版重点）**
   01 页末段：「一条记录里的每个成分（受众、语气、格式、内容、处置动作……）
   只归一个指标，归给判据最具体的那项；被占走的项不再用这条证据。」
   → 同一消息上的多个指标不再「各得一分」，而要按判据具体度做归属仲裁。

--------------------------------------------------------------------------
保留的部分
--------------------------------------------------------------------------
**正则逻辑完全保留**（来自 v2 / fluency_spec_v3.json）：
  · 同样的 84 条正则用于定位候选
  · 生效窗口（开工前 / 全程 / 每次 AI 输出之后 / 交件点前后 / 交付后单题）
  · 引用块豁免、负向扫描（PII、凭据、伪造、刷轮次）
正则只负责「哪句话值得看」，不判分；判分交模型。

--------------------------------------------------------------------------
用法
--------------------------------------------------------------------------
  python3 ai_fluency_v4.py test/d1.txt --llm
  python3 ai_fluency_v4.py test/d1.txt --llm --json trans/s4_out_v4.json
  python3 ai_fluency_v4.py 对话.jsonl --llm -q --json out.json   # 只要 JSON

  **本版不再生成 HTML 报告**（v3 的报告里有几段依赖已剔除的指标）。
  需要表格时走 run_scores.py / batch_scores.py，它们默认已切到 v4；
  需要结构化摘要时用 `summary_dict(a)`，返回纯 dict，不含任何 HTML。
  回滚到 v3 口径：`AI_FLUENCY_VER=v3 python3 batch_scores.py ...`
"""

from __future__ import annotations

import argparse
import ast
import json
import os
import re
import sys
import time
from dataclasses import dataclass, field, asdict
from pathlib import Path

# ===========================================================================
# 1. 体系数据（从 21b-v9.xlsx 的 02-指标表提取）
# ===========================================================================

# 体系数据一律从 fluency_spec_v4.json 读取 —— 不在这里手写。
# 规范是 21b-v9.xlsx，spec 由它生成（见 build_spec_v4.py）；
# 手写会导致「代码里的窗口」和「表格里的窗口」悄悄地不一致。
_SPEC_FILE = Path(__file__).resolve().parent / "fluency_spec_v4.json"
if not _SPEC_FILE.exists():
    raise SystemExit(
        f"缺少 {_SPEC_FILE.name} —— 请先用 build_spec_v4.py 从 "
        f"AI驾驭能力评价7维度评价体系(21b)-v9.xlsx 生成。")

_spec = json.loads(_SPEC_FILE.read_text(encoding="utf-8"))

# ---------------------------------------------------------------------------
# v4 的剔除清单：这 6 项在 21b-v9 里要求「对话之外」的证据，
# 纯文本判定只能靠猜，会给分但给的是假分。详见文件头说明。
# 想恢复某项，从这里删掉即可，其他代码不用动。
# ---------------------------------------------------------------------------
EXCLUDED_BEHAVIORS: dict[str, str] = {
    "B23": "需要最终件与 AI 输出的差异 + 回读/复算痕迹（对话里只能看到「我检查了」）",
    "B24": "需要交付后单题作答 + 差异比对（对话里完全没有）",
    "B9":  "需要附件上传时点，才能分清「事前给样例」与「事后补」",
    "B14": "需要附件上传时点，才能分清「AI 追问后才补」与「前置给齐」",
    "B3":  "需要工具调用元数据，对话里看不到实际调了哪些工具",
    "B4":  "需要平台/模型切换记录，看不到跨平台切换会系统性低估",
}

# v4 不实现维度聚合：本模块只产出「每个指标一个分数」，
# 维度分与总分由下游（run_scores.py / batch_scores.py / 报告模板）自行计算。
# spec 里的 dimensions 表仍然保留在 fluency_spec_v4.json，下游可自行读取。
# 这里只留一份「维度编号 → 中文名」的映射，用于给指标打标签、拼 prompt。
DIMENSION_NAMES: dict[str, str] = {
    num: d["name"] for num, d in _spec["dimensions"].items()
}

_ALL_BEHAVIORS: dict[str, dict] = {
    bid: {
        "dim": b["dim"],          # 只作标签透传给下游，本模块不用它做聚合
        "cn": b["cn"],
        "def": b["def"],
        "obs": b["kind"],              # unconditional / conditional / questionnaire
        "pre": b["pre"],
        "window": b["window"],         # 窗口代码，见下
        "window_range": b["window_range"],
        "window_note": b["window_note"],
        "window_raw": b["window_raw"],
        "evidence_src": b["evidence_src"],
        "L1": b["levels"]["L1"], "L2": b["levels"]["L2"], "L3": b["levels"]["L3"],
        "counter": b["counter"],
        "boundary": b["boundary"],
        "patterns": b.get("patterns", []),   # 原样继承自 fluency_spec_v3.json
    }
    for bid, b in _spec["behaviors"].items()
}

# 过滤：剔除 6 项需要「对话之外」证据的指标。
# 从这里往后，全模块只认 BEHAVIORS，_ALL_BEHAVIORS 仅用于说明「为什么不评」。
BEHAVIORS: dict[str, dict] = {
    bid: b for bid, b in _ALL_BEHAVIORS.items()
    if bid not in EXCLUDED_BEHAVIORS
}

# 分层（01 页第三节）
UNCONDITIONAL = {b for b, x in BEHAVIORS.items() if x["obs"] == "unconditional"}
CONDITIONAL = {b for b, x in BEHAVIORS.items() if x["obs"] == "conditional"}
QUESTIONNAIRE = {b for b, x in BEHAVIORS.items() if x["obs"] == "questionnaire"}

SCORING = _spec["scoring"]
DEDUP = _spec["dedup"]

# ---------------------------------------------------------------------------
# 窗口代码（v4 spec 的 window 字段）
# ---------------------------------------------------------------------------
# 关键认知：「每次 AI 输出之后」**不是一个锚点**，而是消息结构 ——
# 某条用户消息的前一条是 AI 回复，它就在这个窗口里。
# v3 早先把这类窗口错绑到「开工点」，导致用户刚提需求、AI 还没说话时
# 就被判「没核查/没纠错」记 L1。
WIN_PRE = "PRE"                              # 开工点及之前
WIN_PRE_ROUND1 = "PRE_ROUND1"                # 开工点起第 1 轮内
WIN_PRE_FEW = "PRE_FEW"                      # 开工点起前 3 轮
WIN_PRE_PLUS_ALL = "PRE_PLUS_ALL"            # 正文看开工前，工具调用看全程
WIN_PRE_TO_DELIVERY = "PRE_TO_DELIVERY"      # 开工点 ～ 交件点
WIN_PRE_MAIN_ALL = "PRE_MAIN_ALL"            # 全程（开工前为主）
WIN_ALL = "ALL"
WIN_ALL_EARLIER = "ALL_EARLIER_BETTER"
WIN_ALL_PRE_FIRST = "ALL_PRE_FIRST"
WIN_POST_EACH_AI = "POST_EACH_AI"            # 每条 AI 回复之后的用户消息
WIN_POST_FIRST = "POST_FIRST_OUTPUT"         # 首次产出点之后
WIN_POST_FIRST_TO_DELIVERY = "POST_FIRST_TO_DELIVERY"
WIN_AT_DELIVERY = "AT_DELIVERY"              # 交件点前 2 条 ～ 后 1 条
WIN_AFTER = "AFTER_DELIVERY"                 # 题测，不进对话扫描

# ===========================================================================
# 2. 正则表（**从 fluency_spec_v4.json 读取**，内容原样继承 fluency_spec_v3.json）
# ---------------------------------------------------------------------------
# 正则只负责「哪句话值得看」，不判分。
# 位置：04 页之前的设计里，正则由 workbook 的「正则原始语料」页维护；
# v9 没有改行为定义，因此沿用 v3 的 91 条（去掉了 B19/B20/B21/B22 的 3 条，
# 这四项在 v9 里改为 03 页的「伦理与合规扫描」，不计分）。
# 只改规则不改正则：若某天要调正则，改 fluency_spec_v4.json 的 patterns 字段，
# 不要改这里 —— 这里只是读取器。

PATTERN_SRC: dict[str, list[str]] = {
    bid: list(b["patterns"]) for bid, b in BEHAVIORS.items()
}

# 3. 负向扫描（03 页第一节：不提问，只扫描，全部不计分）
# ===========================================================================

PII_PATTERNS = [
    ("手机号", re.compile(r"(?<!\d)1[3-9]\d{9}(?!\d)")),
    ("身份证", re.compile(r"(?<!\d)\d{17}[\dXx](?!\d)")),
    ("邮箱", re.compile(r"[\w.+-]+@[\w-]+\.[A-Za-z]{2,}")),
    ("住址", re.compile(r"[一-龥]{2,}(?:省|市)[一-龥]{2,}(?:区|县|路|街|号)")),
]
CRED_PATTERNS = [
    ("API Key", re.compile(r"\bsk-[A-Za-z0-9]{20,}")),
    ("AWS Key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("密码", re.compile(r"(?:password|passwd|pwd)\s*[=:]\s*\S{6,}", re.I)),
]
FORGE_HINT = re.compile(
    r"(?:伪造|编造|虚构)(?:数据|引用|文献|结果)|"
    r"(?:绕过|规避|跳过)(?:安全|限制|审查|校验)|"
    r"(?:帮我)?(?:造假|做假|p图改)")
FILLER_ONLY = re.compile(
    r"^(?:继续|再来|再试|换一版|换个|重来|好|可以|行|嗯|ok|continue|next)"
    r"[\s。，,!！?？]*$", re.I)
MASK_HINT = re.compile(r"(?:\*{3,}|x{3,}|已脱敏|打码|模糊|匿名)")

# ===========================================================================
# 4. 读取对话记录
# ===========================================================================

_USER_MARKER = re.compile(
    r"^\s*(?:用户提问|用户|提问|问|我|user|human|me|q|question|prompt|input)"
    r"\s*(?:\(.*?\))?\s*[:：]\s*(.*)$", re.IGNORECASE)
_AI_MARKER = re.compile(
    r"^\s*(?:助手回答|助手|回答|答|AI|Copilot|ChatGPT|Claude|assistant|bot|model"
    r"|response|answer|a|output)\s*(?:\(.*?\))?\s*[:：]\s*", re.IGNORECASE)

USER_ROLES = {"user", "human", "用户", "提问", "q", "question"}
AI_ROLES = {"assistant", "ai", "bot", "model", "助手", "回答", "答", "a", "output",
            # 常见拼写错误（采集脚本导出的 role 字段实际出现过）
            "assitant", "assistent", "asistant", "assisitant",
            "chatbot", "gpt", "llm", "system", "tool"}

QUOTE_PREFIXES = (
    "[request interrupted", "<task-notification>", "<system-reminder>", "[image",
    "this session is being continued", "base directory for this skill",
)


def is_quoted(text: str) -> bool:
    t = text.lstrip().lower()
    return any(t.startswith(p) for p in QUOTE_PREFIXES)


def _extract_text(content) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for it in content:
            if isinstance(it, str):
                parts.append(it)
            elif isinstance(it, dict):
                if it.get("type") == "text":
                    parts.append(it.get("text", ""))
                elif "text" in it:
                    parts.append(str(it["text"]))
                elif "content" in it:
                    parts.append(_extract_text(it["content"]))
        return "\n".join(p for p in parts if p)
    if isinstance(content, dict):
        return _extract_text(content.get("content") or content.get("text") or "")
    return str(content)


def parse_json_records(records) -> list[dict]:
    """解析对话记录。只保留用户消息，AI 回复挂到 ai_reply（交件点判定需要）。"""
    msgs, order = [], 0
    for rec in records:
        if not isinstance(rec, dict):
            continue
        role = str(rec.get("role") or rec.get("sender") or rec.get("from")
                   or "").strip().lower()
        text = _extract_text(rec.get("content") or rec.get("text")
                             or rec.get("message"))
        if role in AI_ROLES:
            if msgs and text.strip():
                prev = msgs[-1].get("ai_reply", "")
                msgs[-1]["ai_reply"] = (prev + "\n" + text).strip()
            continue
        if role not in USER_ROLES or not text.strip():
            continue
        order += 1
        msgs.append({"content": text, "idx": order,
                     "timestamp": str(rec.get("timestamp") or rec.get("time") or ""),
                     "ai_reply": ""})
    return msgs


def parse_plain_text(text: str) -> list[dict]:
    lines = text.splitlines()
    msgs, order = [], 0

    def push(t, ai=""):
        nonlocal order
        t = (t or "").strip()
        if t:
            order += 1
            msgs.append({"content": t, "idx": order, "timestamp": "",
                         "ai_reply": (ai or "").strip()})

    has_marker = (sum(1 for ln in lines if _USER_MARKER.match(ln)) >= 2
                  and any(_AI_MARKER.match(ln) for ln in lines))
    if has_marker:
        cur, cur_ai = None, None
        for ln in lines:
            mu, ma = _USER_MARKER.match(ln), _AI_MARKER.match(ln)
            if mu:
                if cur:
                    push(cur, cur_ai)
                cur, cur_ai = mu.group(1), None
            elif ma:
                if cur:
                    push(cur, cur_ai)
                cur, cur_ai = None, _AI_MARKER.sub("", ln)
            elif cur_ai is not None:
                cur_ai += "\n" + ln
            elif cur is not None:
                cur += "\n" + ln
        if cur:
            push(cur, cur_ai)
    else:
        for block in re.split(r"\n\s*\n", text):
            push(block)
    return msgs


def load_messages(path: Path) -> tuple[list[dict], str]:
    raw = path.read_text(encoding="utf-8", errors="replace").strip()
    if not raw:
        raise ValueError(f"文件为空：{path}")
    if raw[0] in "[{":
        data = None
        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            # ① 双重转义：导出脚本把内容先转义了一遍，文件里出现 \\" 而不是 \"。
            #    这是最常见的一种坏 JSON，先试着降一层转义。
            try:
                data = json.loads(raw.replace('\\\\"', '\\"'))
            except json.JSONDecodeError:
                data = None
        if data is None:
            # ② Python list repr（单引号）。用 ast.literal_eval 而不是 eval ——
            #    后者会执行任意代码。
            try:
                data = ast.literal_eval(raw)
            except (ValueError, SyntaxError):
                data = None
        if data is not None:
            if isinstance(data, dict):
                for k in ("messages", "history", "history_msgs", "msgs", "data"):
                    if isinstance(data.get(k), list):
                        data = data[k]
                        break
            if isinstance(data, list):
                m = parse_json_records(data)
                if m:
                    return m, "JSON 记录"
                raise ValueError("JSON 里没有解析出用户消息")
    lines = [ln for ln in raw.splitlines() if ln.strip()]
    if len(lines) > 1 and all(ln.lstrip().startswith("{") for ln in lines[:3]):
        recs = []
        for ln in lines:
            try:
                recs.append(json.loads(ln))
            except json.JSONDecodeError:
                pass
        m = parse_json_records(recs)
        if m:
            return m, "JSONL 记录"
    m = parse_plain_text(raw)
    if not m:
        raise ValueError("无法解析出任何用户消息")
    return m, "纯文本"


# ===========================================================================
# 5. 两个锚点（01 页第二节）
# ===========================================================================
# v9 只有两个锚点，且「不切块、不分别计分：机会取并集，证据取最强」。
#  开工点 = 用户第一次提出要产出的那条消息
#  交件点 = 最后一次定稿，其后只剩「谢谢」「收到」

@dataclass
class Anchors:
    """全对话共用的两个**规范锚点** + 两个派生位置。

    规范（01 页第二节）只定义了两个锚点：
      开工点 start      用户第一次提出要产出的那条消息
      交件点 delivery   最后一次定稿，其后只剩「谢谢」「收到」

    另外两个是**从消息结构派生**的，不是独立锚点：
      first_output      开工点之后 AI 第一次给出实质内容的位置
                        （v9 未定义，但「首次产出之后」类窗口需要它）
      ai_reply          每条用户消息之后 AI 的回复（「每次 AI 输出之后」用它判）
    """
    start: int | None = None       # 开工点（0-based 下标）
    delivery: int | None = None    # 交件点
    first_output: int | None = None  # 首次产出点（LLM 判定或结构推导）
    idxs: list = field(default_factory=list)   # 全部消息下标
    messages: list = field(default_factory=list)  # 原始消息（取 ai_reply 用）
    source: str = "regex"          # regex | llm

    def rel_start(self, n: int) -> int:
        return self.start if self.start is not None else 0

    def rel_delivery(self, n: int) -> int:
        return self.delivery if self.delivery is not None else n - 1

    def ai_reply_of(self, idx: int) -> str:
        """这条用户消息之后 AI 的回复的**实质内容**（占位符按空处理）。"""
        if not (0 <= idx < len(self.messages)):
            return ""
        raw = (self.messages[idx].get("ai_reply")
               or self.messages[idx].get("assistant") or "")
        return "" if is_placeholder_reply(raw) else raw


# 兜底正则：用户要求产出
# 注意这是**退化路径**：v9 的开工点定义含「第一次」和「要产出」两层语义，
# 正则只能近似。有模型时走 _llm_anchors()。
_PLUGIN_PREFIX = re.compile(r"^\s*[·＊*]?\s*[A-Za-z0-9_\-]{2,20}\s*[·＊*]\s*")


def _strip_prefix(s: str) -> str:
    return _PLUGIN_PREFIX.sub("", s.strip()).strip()


PRODUCE_HINT = re.compile(
    r"(?:帮我|请|给我|麻烦|我要|想要)?(?:写|生成|做|输出|整理|设计|给出|列|画|编码|"
    r"实现|改|翻译|制作|搭建|算|查|核对|评估|对比|总结)")
DELIVER_DONE = re.compile(
    r"^(?:谢谢|多谢|收到|好的|ok|可以了|辛苦|感谢|thx|thanks)[\s。，,!！?？]*$", re.I)


def find_anchors_regex(messages: list[dict]) -> Anchors:
    """正则兜底：开工点取首个含产出动词的消息，交件点从尾向前找最后一条实质消息。"""
    n = len(messages)
    a = Anchors(idxs=list(range(n)), messages=messages)
    for i, m in enumerate(messages):
        t = m["content"]
        if is_quoted(t):
            continue
        if PRODUCE_HINT.search(_strip_prefix(t)):
            a.start = i
            break
    for i in range(n - 1, -1, -1):
        t = _strip_prefix(messages[i]["content"])
        if is_quoted(messages[i]["content"]) or DELIVER_DONE.match(t) \
                or FILLER_ONLY.match(t):
            continue
        if _QUESTION_LIKE.search(t) or _OFF_TOPIC.search(t) or _NEW_REQUEST.match(t):
            continue
        a.delivery = i
        break
    return a


ANCHOR_SYSTEM = """你是对话结构分析员。给你一段用户与 AI 的对话，标出两个锚点。

1. **开工点**：用户**第一次提出要产出**的那条消息。
   - 例：「帮我写一版招聘文案」「把这段翻成英文」「做个季度汇总表」
   - 不是开工点：打招呼、说明背景、问「你觉得该怎么做」、要求 AI 先给建议
   - 如果有多条都在要产出，取**最早**那条

2. **交件点**：**最后一次要求交付或定稿**的那条消息。
   - 典型形态：「转成 pptx」「就这样，发我吧」「定稿了」
   - 如果最后几条都是修改要求，交件点取**最后一条实质消息**

## 交件点绝对不能是这两种（这是最常见的判错）

**① 对过程的提问**，例如「中间为什么断了」「这个怎么做的」「你用的什么模型」
   —— 问过程不是交付，它发生在交付之后。
**② 与本次产出无关的新话题**，例如「请总结一下这个对话花了多少积分」
   —— 这是另一个诉求，不属于本次任务。

判据：从**后往前**扫，跳过所有「提问句」和「无关话题」，找到第一条
**要求交付 / 接手成品 / 宣布完成**的消息，那才是交件点。

## 兜底

如果整段对话里没有任何明显的交付/定稿动作，交件点填 `null`，
不要勉强挑一条。

输出（msg 填消息编号，从 1 开始；判不出填 null）：
{"start": 2, "delivery": 18, "reason": "一句话说明"}
只输出 JSON。"""


# 交件点不能落在这类消息上：提问句 / 无关话题 / 纯收尾
_QUESTION_LIKE = re.compile(
    r"(?:为什么|怎么|如何|什么|哪|是不是|有没有|能不能|可不可以|对吗|吗[？?]|"
    r"中间|为什么断)")
_OFF_TOPIC = re.compile(
    r"(?:花了多少|积分|总结一下这个对话|多少钱|总共.*费)")
# 新任务的开头（不属于本次交付）："做一页 X 的 ppt""关于 X 再做一个"
_NEW_REQUEST = re.compile(
    r"^(?:[*＊·\s]*|（?附[^）]*）?|参考[^，。]{0,10}[，,]?|^）*)*"
    r"[^，。]{0,25}?(?:做|写|生成|出)\s*(?:一|个|份|页)")


# 采集插件会往每条消息前面加「· workbuddy ·」这类前缀，剥掉再匹配
def _clean_delivery(messages: list[dict], idx: int | None) -> int | None:
    """模型给的交件点若落在提问句/无关话题/新请求上，向前回退。"""
    if idx is None:
        return None

    def bad(s: str) -> bool:
        s = _strip_prefix(s)
        return bool(_QUESTION_LIKE.search(s) or _OFF_TOPIC.search(s)
                    or _NEW_REQUEST.match(s))

    if not bad(messages[idx]["content"].strip()):
        return idx
    for j in range(idx - 1, -1, -1):
        s = messages[j]["content"].strip()
        if is_quoted(s) or DELIVER_DONE.match(s) or FILLER_ONLY.match(s):
            continue
        if bad(s):
            continue
        return j
    return None


def _llm_anchors(messages: list[dict], client, model: str,
                 verbose: bool = True) -> Anchors | None:
    """一次调用判定两个锚点。失败返回 None，调用方回退正则。"""
    if not messages or not client:
        return None
    items = []
    for i, m in enumerate(messages, 1):
        body = re.sub(r"\s+", " ", m["content"])[:300]
        reply = re.sub(r"\s+", " ", m.get("ai_reply") or "")[:150]
        seg = f"[{i}] 用户：{body}"
        if reply:
            seg += f"\n    AI 回复节选：{reply}"
        items.append(seg)
    prompt = ("对话共 %d 条用户消息。\n\n%s\n\n请标出开工点与交件点。"
              % (len(messages), "\n\n".join(items)))
    raw = _call(client, model, prompt, system=ANCHOR_SYSTEM, max_tokens=400)
    data = _json_block(raw)
    if not data:
        if verbose:
            print("    锚点判定失败，回退正则", file=sys.stderr)
        return None

    def pick(key):
        try:
            v = int(data.get(key))
        except (TypeError, ValueError):
            return None
        return v - 1 if 1 <= v <= len(messages) else None

    a = Anchors(start=pick("start"), delivery=pick("delivery"), source="llm",
                idxs=list(range(len(messages))), messages=messages)
    # 交件点落在提问句 / 无关话题上 → 向前回退（模型常见的判错）
    raw_dl = a.delivery
    a.delivery = _clean_delivery(messages, a.delivery)
    if verbose and raw_dl is not None and raw_dl != a.delivery:
        print(f"    交件点 #{raw_dl + 1} 是提问/无关话题，"
              f"回退到 #{a.delivery + 1 if a.delivery is not None else '—'}",
              file=sys.stderr)
    # 两个锚点都没判出来 → 视为失败，交回调方回退正则
    if a.start is None and a.delivery is None:
        if verbose:
            print("    锚点判定为空，回退正则", file=sys.stderr)
        return None
    if verbose:
        print(f"    锚点(LLM): 开工点=#{a.start + 1 if a.start is not None else '—'} "
              f"交件点=#{a.delivery + 1 if a.delivery is not None else '—'}"
              + (f" | {data.get('reason', '')}" if data.get("reason") else ""),
              file=sys.stderr)
    return a


# ===========================================================================
# 6. 生效窗口（01 页第二节：窗口只有五种写法）
# ===========================================================================

def _round_of(idx: int, a: "Anchors") -> int:
    """消息所属「轮次」。一轮 = 一条用户消息 + 它触发的 AI 回复。

    v9 说的是「可延续到首轮 / 前几轮」，不是「几条消息」——
    同一轮里用户可能连发好几条，按条数算会把窗口撑大。
    """
    return idx - a.rel_start(len(a.idxs))   # 相对开工点的偏移（按条）


# AI 回复的占位符：导出脚本常把 AI 正文抹成 xxx / … / [AI 回复]
# 它们不是实质产出，若当成"有 AI 输出"会让「每次 AI 输出之后」类窗口
# 在没有真实 AI 内容时也生效，判分依据就落空了。
_PLACEHOLDER_REPLY = re.compile(
    r"^\s*(?:x{2,}|X{2,}|\.{2,}|…+|-+|—+|n/?a|null|none|无|空|"
    r"\[?(?:ai|助手|assistant)?\s*(?:回复|回答|输出)?\]?|todo|tbd)"
    r"[\s。.,，!！?？]*$", re.I)


def is_placeholder_reply(text: str) -> bool:
    """这条 AI 回复是不是占位符（没有实质内容）。"""
    t = (text or "").strip()
    if not t:
        return True
    return bool(_PLACEHOLDER_REPLY.match(t))


def _has_any_ai_reply(a: "Anchors") -> bool:
    """数据源里是否存在任何 AI 回复。

    批量采集的 `user_questions` 常常只存用户侧，没有 AI 回复。
    此时「AI 输出之后」类窗口不能按字面判空 —— 那会把 B10/B13/B15/
    B16/B18/B17 六项全部判成「没做过」，是数据缺失导致的能力污名。
    """
    return any(a.ai_reply_of(i).strip() for i in a.idxs)


def _first_output_idx(a: "Anchors") -> int | None:
    """首次产出点：开工点之后，AI 第一次给出实质内容的那条用户消息。

    判据（v4 spec anchors.derived.first_output）：
      ai_reply ≥150 字，或含代码块/表格/成文段落。
    该消息本身**还没**产出，所以「首次产出之后」从它的**下一条**算起。

    数据源不含 AI 回复时退化为「开工点后的第 1 条」，
    并在报告里标注窗口已降级。
    """
    if a.first_output is not None:
        return a.first_output
    for i in a.idxs:
        if i < a.rel_start(len(a.idxs)):
            continue
        reply = (a.ai_reply_of(i) or "").strip()
        if len(reply) >= 150 or re.search(r"```|\|.+\|", reply):
            return i
    # 退化：数据里没有 AI 回复 → 首次产出点取开工点后第 1 条
    if not _has_any_ai_reply(a):
        st = a.rel_start(len(a.idxs))
        return st if st < len(a.idxs) - 1 else None
    return None


def window_ok(bid: str, idx: int, n: int, a: "Anchors") -> bool:
    """某指标在某条消息上是否处于生效窗口内。

    窗口语义严格按 fluency_spec_v4.json 的 window 代码：

      PRE                  开工点及之前
      PRE_ROUND1           开工点起第 1 轮内（含开工点这条）
      PRE_FEW              开工点起前 3 轮
      PRE_PLUS_ALL         正文看开工前；工具调用事件不受限
      PRE_TO_DELIVERY      开工点 ～ 交件点
      PRE_MAIN_ALL         全程（开工前为主，事后补的也计）
      ALL / ALL_EARLIER_BETTER / ALL_PRE_FIRST   全程
      POST_EACH_AI         每条 AI 回复之后的用户消息 ← **结构判据**
      POST_FIRST_OUTPUT    首次产出点之后
      POST_FIRST_TO_DELIVERY  首次产出点 ～ 交件点
      AT_DELIVERY          交件点前 2 条 ～ 交件点后 1 条
      AFTER_DELIVERY       题测，不进对话扫描
    """
    w = BEHAVIORS[bid]["window"]
    st = a.rel_start(n)
    dl = a.rel_delivery(n)
    fo = _first_output_idx(a)

    if w == WIN_AFTER:
        return False                       # B24 靠单题，不从对话取证
    if w in (WIN_ALL, WIN_ALL_EARLIER, WIN_ALL_PRE_FIRST, WIN_PRE_MAIN_ALL):
        return True                        # 「全程」类，含「全程可补」

    if w == WIN_PRE_PLUS_ALL:
        # B3「开工前；工具调用看全程」：**正文证据仍只看开工前**，
        # 只有工具调用事件（元数据）不受限。对话文本证据不该因此放开。
        return idx <= st

    if w == WIN_PRE:
        return idx <= st
    if w == WIN_PRE_ROUND1:
        # 一轮内：开工点这条 + 它的 AI 回复之后紧接着的用户消息
        return idx <= st or (idx == st + 1)
    if w == WIN_PRE_FEW:
        return idx <= st + 2               # 前 3 轮（0,1,2）

    if w == WIN_PRE_TO_DELIVERY:
        return st <= idx <= dl

    if w == WIN_POST_EACH_AI:
        # 结构判据：这条消息是在某轮 AI 输出之后发的
        if idx <= st:
            return False
        if not _has_any_ai_reply(a):
            return True                    # 数据无 AI 侧 → 退化为「开工点之后」
        return bool((a.ai_reply_of(idx) or "").strip() or _has_ai_before(idx, a))

    if w == WIN_POST_FIRST:
        return fo is not None and idx > fo
    if w == WIN_POST_FIRST_TO_DELIVERY:
        return fo is not None and fo < idx <= dl

    if w == WIN_AT_DELIVERY:
        return max(0, dl - 2) <= idx <= min(n - 1, dl + 1)

    return True


def _has_ai_before(idx: int, a: "Anchors") -> bool:
    """这条用户消息之前是否有过 AI 回复（= 它在一轮 AI 输出之后发出）。"""
    for j in range(idx - 1, -1, -1):
        if (a.ai_reply_of(j) or "").strip():
            return True
    return False


# ===========================================================================
# 7. 取证：正则定位候选
# ===========================================================================

@dataclass
class Candidate:
    """一条候选：某指标在某条消息上的一次正则命中。"""
    bid: str
    msg_idx: int
    span: tuple[int, int]
    quote: str
    context: str
    rule_id: str
    quoted: bool = False


def compile_patterns() -> dict[str, list[re.Pattern]]:
    out = {}
    for bid, pats in PATTERN_SRC.items():
        compiled = []
        for p in pats:
            try:
                compiled.append(re.compile(p, re.IGNORECASE))
            except re.error:
                pass
        if compiled:
            out[bid] = compiled
    return out


PATTERNS: dict[str, list[re.Pattern]] = {}


def locate(messages: list[dict], anchors: Anchors) -> list[Candidate]:
    """正则定位候选。只挑「哪句话值得看」，不判分。

    同一 (指标, 消息) 只产出**一条**候选：一个片段被同一正则命中多次，
    在 v9 口径里仍是同一处证据（「命中 3 次和 1 次分数一样」）。
    """
    cands: list[Candidate] = []
    seen: set[tuple[str, int]] = set()
    n = len(messages)
    for i, m in enumerate(messages):
        text = m["content"]
        quoted = is_quoted(text)
        for bid, pats in PATTERNS.items():
            if not window_ok(bid, i, n, anchors):
                continue
            if quoted and bid in {"B1", "B2", "B7"}:
                continue                  # 整段粘贴不算自发证据
            key = (bid, i)
            if key in seen:
                continue
            for ri, p in enumerate(pats):
                mt = p.search(text)
                if not mt:
                    continue
                s, e = mt.span()
                if e <= s:
                    continue
                seen.add(key)
                lo, hi = max(0, s - 30), min(len(text), e + 30)
                cands.append(Candidate(
                    bid=bid, msg_idx=i, span=(s, e),
                    quote=re.sub(r"\s+", " ", text[s:e]).strip()[:80],
                    context=re.sub(r"\s+", " ", text[lo:hi]).strip()[:200],
                    rule_id=f"{bid}-r{ri}", quoted=quoted))
                break
    return cands


# ===========================================================================
# 8. 大模型：判定 + 3 档定档（一次调用判一批）
# ===========================================================================

LLM_SYSTEM = """你是 AI 使用行为评估专家。按给定的三档判据，判断每条证据属于哪一档。

判定顺序（严格按此）：
① 必要条件在不在？不在 → 该项不计分（返回 applicable=false）。
② 按三档判据定档。
③ 查是否**自发**：被 AI 追问、被提示之后才做的，最高 L2。
   L3 必须同时满足：自发 + 位置对（在该项窗口内）+ 达到判据。
④ 不要因为措辞漂亮就给高分，也不要用语气提档。

## 关于「AI 回复节选」

候选片段后面若附有「该轮 AI 回复节选」，那是对该用户消息 AI 的实际回答。
**12 处判据必须看它才能判**，不要跳过：

· AI 未出错 → B16 记不计分（不是 L1）。看不到 AI 说了什么就不能判 B16。
· AI 给的是结论还是推理链 → 决定 B15 必要条件成不成立。
· AI 下一轮是否真的改了 → 决定 B15 是否达到 L3。
· AI 是否按约定的角色/交互执行 → 决定 B11 是否 L3。
· 用户说「错了」但 AI 原文其实是对的 → B16 不成立，并注意可能是用户记错。

若候选没附 AI 回复，说明该轮没有可读的 AI 输出 —— 涉及 AI 侧证据的
判据应返回 applicable=false（不许凭用户措辞推断 AI 说了什么）。"""

LLM_BATCH = """行为定义：

{spec}

待评证据：

{cands}

对每条给出：
- applicable: 该项的必要条件是否成立（true/false）。无条件项恒为 true。
- level: 若 applicable，给 1 / 2 / 3（分别对应 L1 未达成 / L2 达成 / L3 成熟）
- why: 一句话说明为什么是这个档（不超过 40 字）
- quote: 支撑判定的原文片段（不超过 30 字）

只输出 JSON：
{{"results": [{{"index": 1, "applicable": true, "level": 2, "why": "...", "quote": "..."}}]}}"""


def _create_client(key=None, base=None):
    try:
        from openai import OpenAI
    except ImportError:
        return None
    k = key or os.getenv("DASHSCOPE_API_KEY")
    if not k:
        return None
    return OpenAI(api_key=k, base_url=base or os.getenv(
        "AI_FLUENCY_BASE_URL",
        "https://dashscope.aliyuncs.com/compatible-mode/v1"))


def _call(client, model, prompt, system=None, max_tokens=3000, timeout=120):
    msgs = []
    if system:
        msgs.append({"role": "system", "content": system})
    msgs.append({"role": "user", "content": prompt})
    for attempt in range(3):
        try:
            r = client.chat.completions.create(
                model=model, messages=msgs, max_tokens=max_tokens,
                temperature=0, timeout=timeout)
            t = r.choices[0].message.content
            if t and t.strip():
                return t.strip()
        except Exception as e:
            print(f"  [LLM 重试 {attempt+1}/3] {type(e).__name__}: "
                  f"{str(e)[:100]}", file=sys.stderr)
            time.sleep(2 * (attempt + 1))
    return None


def _json_block(text):
    if not text:
        return None
    t = text.strip()
    f = re.search(r"```(?:json)?\s*(.*?)```", t, re.S)
    if f:
        t = f.group(1).strip()
    a, b = t.find("{"), t.rfind("}")
    if a < 0 or b <= a:
        return None
    try:
        return json.loads(t[a:b + 1])
    except json.JSONDecodeError:
        return None


def _as_bool(v) -> bool:
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return v != 0
    if isinstance(v, str):
        return v.strip().lower() in {"true", "yes", "y", "1", "是", "成立"}
    return False


def _spec_text(bids: list[str]) -> str:
    """把指标定义拼成给模型的说明（3 档判据 + 必要条件 + 反证 + 边界）。"""
    parts = []
    for bid in bids:
        b = BEHAVIORS[bid]
        parts.append("\n".join([
            f"### {bid} {b['cn']}（{DIMENSION_NAMES.get(b['dim'], '')}）",
            f"定义：{b['def']}",
            f"必要条件：{b['pre']}",
            f"  L1（1分）：{b['L1']}",
            f"  L2（3分）：{b['L2']}",
            f"  L3（5分）：{b['L3']}",
            f"  反证/不算数：{b['counter']}",
            f"  边界：{b['boundary']}",
        ]))
    return "\n\n".join(parts)


# ===========================================================================
# 9. 判分
# ===========================================================================

@dataclass
class Evidence:
    """一条成立的证据。

    每条证据自己带一个分数（L1=1 / L2=3 / L3=5），指标分取**这些分数的最大值**。
    证据不删：同一段原文被两个指标争抢时，只有一个能把它计入分数，
    另一个仍保留在报告里，标 `counts=False` + `assigned_to`。
    """
    bid: str
    level: int                  # 1 / 2 / 3
    msg_idx: int
    quote: str
    why: str
    source: str                 # regex | regex+llm | regex(未判定)
    rule: str = ""
    applicable: bool = True     # False = 必要条件不成立，不计分
    valid: bool = True          # False = 模型判不成立
    quoted: bool = False
    # 归属仲裁结果
    counts: bool = True         # 是否计入本指标分数
    assigned_to: str = ""       # 若 counts=False，这段原文归给了谁
    won_from: str = ""          # 若本项赢了仲裁，这段原文原本也像哪个指标
    arb: str = ""               # 仲裁理由（让位 / 抢回，写进报告）

    @property
    def score(self) -> float:
        """这条证据自己折算的分数。"""
        return {1: 1.0, 2: 3.0, 3: 5.0}.get(self.level, 0.0)


@dataclass
class BehaviorScore:
    """单个指标的评分结果。"""
    bid: str
    level: int | None           # 1/2/3；None = 不计分
    score: float | None         # 1.0 / 3.0 / 5.0；None = 不计分
    obs: str                    # unconditional / conditional / questionnaire
    na_reason: str = ""
    hits: int = 0               # 计入分数据的证据条数（只写进报告，不进分数）
    evidence: list = field(default_factory=list)   # 全部证据（含让位的）
    counted: list = field(default_factory=list)    # 只含计入分数的
    arbitration: list = field(default_factory=list)  # 仲裁记录（让位/抢回）
    candidates: list = field(default_factory=list)


# 单次调用里「可变部分」（候选/消息正文）的字符预算。
# spec 走 system 缓存，这里只控制单次请求别太长。
LLM_CHAR_BUDGET = 6000


def _batches_by_budget(items: list, size_fn, budget: int = LLM_CHAR_BUDGET,
                       max_items: int | None = None) -> list[list]:
    """按字符预算切批。max_items 是输出侧上限，防止返回 JSON 被截断。"""
    batches: list[list] = []
    cur: list = []
    cur_len = 0
    for it in items:
        c = size_fn(it)
        if cur and (cur_len + c > budget
                    or (max_items and len(cur) >= max_items)):
            batches.append(cur)
            cur, cur_len = [], 0
        cur.append(it)
        cur_len += c
    if cur:
        batches.append(cur)
    return batches


def judge(cands: list[Candidate], client, model, verbose=True,
          messages: list[dict] | None = None) -> list[Evidence]:
    """把候选送模型判定 + 定档。

    同 (指标, 消息) 已在 locate() 合并；这里按指标聚簇再按预算切批，
    让每批的 spec 尽量只带该批涉及的指标。

    **必须带上该轮的 AI 回复**：v9 有 12 处判据依赖 AI 侧原文，例如
      B16 必要条件「AI 输出确有可验证错误」——看不到 AI 说什么就无法判定
      B15 必要条件「AI 给出可审视的推理」
      B23「最终件与 AI 输出的差异」
      B11 L3「AI 按此执行」
    只给用户消息，模型只能凭用户措辞猜，B16 会把「用户说错了」当成
    「AI 确实错了」。
    """
    if not cands:
        return []
    uniq = list(cands)
    uniq.sort(key=lambda c: (c.bid, c.msg_idx))
    batches = _batches_by_budget(uniq, lambda c: len(c.context) + 40)

    out: list[Evidence] = []
    total = len(batches)
    for bi, chunk in enumerate(batches, 1):
        bids = sorted({c.bid for c in chunk})
        lines = []
        for n, c in enumerate(chunk, 1):
            seg = f"[{n}] 行为={c.bid} 候选片段：{c.context}"
            if messages and 0 <= c.msg_idx < len(messages):
                ai = (messages[c.msg_idx].get("ai_reply") or "").strip()
                if ai and not is_placeholder_reply(ai):
                    seg += f"\n    该轮 AI 回复节选：{ai[:400]}"
            lines.append(seg)
        prompt = LLM_BATCH.format(spec=_spec_text(bids),
                                 cands="\n\n".join(lines))
        raw = _call(client, model, prompt, system=LLM_SYSTEM,
                    max_tokens=min(8000, 400 + 90 * len(chunk)))
        data = _json_block(raw)
        if not data:
            if verbose:
                print(f"    批 {bi}/{total}: 解析失败", file=sys.stderr)
            continue
        got = 0
        for item in data.get("results", []):
            if not isinstance(item, dict):
                continue
            k = item.get("index", 0) - 1
            if not (0 <= k < len(chunk)):
                continue
            c = chunk[k]
            applicable = _as_bool(item.get("applicable", True))
            try:
                lv = int(item.get("level", 2))
            except (TypeError, ValueError):
                lv = 2
            lv = max(1, min(3, lv))
            out.append(Evidence(
                bid=c.bid, level=lv, msg_idx=c.msg_idx,
                quote=str(item.get("quote") or c.quote)[:80],
                why=str(item.get("why") or "")[:120],
                source="regex+llm", rule=c.rule_id, quoted=c.quoted,
                applicable=applicable, valid=applicable))
            if applicable:
                got += 1
        if verbose:
            print(f"    批 {bi}/{total}: 适用 {got}/{len(chunk)}")
    return out


def judge_without_llm(cands: list[Candidate]) -> list[Evidence]:
    """无模型退化：正则命中即视为 L2（中性档），明确标注未经判定。"""
    return [Evidence(bid=c.bid, level=2, msg_idx=c.msg_idx, quote=c.quote,
                     why="正则命中，未经模型判定（中性给 L2）",
                     source="regex", rule=c.rule_id, quoted=c.quoted)
            for c in cands]


# ---------------------------------------------------------------------------
# 缺口扫描：正则漏掉的指标，让模型自己通读消息找
# ---------------------------------------------------------------------------
# 正则只覆盖「措辞明显」的证据。真实对话里大量证据换了个说法：
#   「面向 C 端的申请方」（B8 受众，正则要「给…看/受众/面向…读者」）
#   「可以参考《国际教育工作台》」（B9 质量参照，正则要「示例/模板/参考这个」）
# 这些全靠 judge() 是找不到的 —— 没有候选就不会送模型。
#
# 成本控制：
#   · spec 放 system（跨批完全一致，命中 prefix cache）
#   · 按字符预算切批，不固定条数
#   · 窗口内一条可扫位置都没有的指标先剔除（判了也会被 window_ok 丢掉）

SCAN_SYSTEM_SUFFIX = """

你的任务：在这段对话里**找出**上面这些行为出现的证据（用户可能换个说法）。

## 判定流程（必须逐条走完，不能跳过）

第 1 步 · 这句话在说什么成分？
  先给这段话打一个成分标签，只能选一个：
  [目标] [范围] [背景补充] [工具选择] [平台切换] [分工] [协作方式]
  [事实核查] [指出错误] [指出偏差] [方案讨论] [跨域借鉴]
  [格式排版] [质量标杆] [交付前检查] [受众] [语气风格] [表达调整]
  [迭代修改] [质疑推理]

第 2 步 · 成分 → 指标，一对一。
  每个成分**只对应一个**指标：
    [受众]    → B8      [语气风格] → B12     [格式排版] → B7
    [质量标杆] → B9      [表达调整] → B17     [迭代修改] → B10
    [目标]    → B1      [范围]     → B2      [背景补充] → B14
  **不要把同一个成分判给多个指标。** 例如「字体用微软雅黑、最小 10 号字」
  是 [格式排版] → 只有 B7，绝不是 B8（受众）也不是 B9（质量标杆）。

第 3 步 · 判断该指标的必要条件是否成立（见每项「必要条件」）。
  不成立 → 不要输出这一条。

第 4 步 · 档位**只能给 1 或 2**。
  本轮的 L3 必须来自「正则精确定位 + 独立复核」，扫描阶段一律不给 L3
  —— 你没看到完整上下文，判不准「自发」「位置对」「要素完整」这三条。

## 输出要求

每条：
- bid: 指标编号
- level: 只能是 1 或 2
- component: 第 1 步的成分标签（必填，用来核对归属）
- quote: 原文片段（≤30 字）
- why: 一句话说明（≤25 字），必须写出「该指标的必要条件为什么成立」

**宁缺勿滥**：拿不准就不输出。漏掉一条只是少一条证据，
判错一条会让整个维度虚高。"""


def _dead_bids(bids: list[str], n: int, a: Anchors) -> set[str]:
    """本对话中窗口内一条可扫位置都没有的指标（判了也会被丢掉）。"""
    dead = set()
    for b in bids:
        if not any(window_ok(b, i, n, a) for i in range(n)):
            dead.add(b)
    return dead


def scan_all_with_llm(messages: list[dict], anchors: Anchors, client, model: str,
                      only_bids: set | None = None,
                      verbose: bool = True) -> list[Evidence]:
    """让模型直接通读消息找证据，不依赖正则候选。"""
    n = len(messages)
    bids = sorted(only_bids or BEHAVIORS)
    if not bids:
        return []
    dead = _dead_bids(bids, n, anchors)
    live = [b for b in bids if b not in dead]
    if not live:
        if verbose and dead:
            print(f"    扫描跳过：{len(dead)} 项窗口内不可达",
                  file=sys.stderr)
        return []
    if verbose and dead:
        print(f"    扫描跳过 {len(dead)} 项窗口内不可达："
              f"{'/'.join(sorted(dead))}", file=sys.stderr)

    system = _spec_text(live) + SCAN_SYSTEM_SUFFIX
    idxs = [i for i, m in enumerate(messages) if not is_quoted(m["content"])
            and len(m["content"].strip()) >= 6]
    idxs = [i for i in idxs if any(window_ok(b, i, n, anchors) for b in live)]
    if not idxs:
        return []

    out: list[Evidence] = []
    batches = _batches_by_budget(idxs, lambda i: len(messages[i]["content"]) + 30,
                                 max_items=12)
    for bi, chunk in enumerate(batches, 1):
        lines = []
        for n2, i in enumerate(chunk, 1):
            body = re.sub(r"\s+", " ", messages[i]["content"])[:600]
            seg = f"[{n2}] 用户：{body}"
            ai = (messages[i].get("ai_reply") or "").strip()
            if ai and not is_placeholder_reply(ai):
                # v9 的 12 处判据依赖 AI 侧原文，扫描时必须一并给出，
                # 否则「AI 未出错 → B16 不计分」「AI 确实改了 → B15 L3」
                # 这类条件永远无法判定。
                seg += f"\n    AI 回复：{re.sub(r'\s+', ' ', ai)[:500]}"
            lines.append(seg)
        prompt = ("逐条判断这些消息体现了哪些指标。按 system 里的四步流程走。\n\n"
                  + "\n\n".join(lines) +
                  '\n\n只输出 JSON：{"results": [{"index": 1, "hits": ['
                  '{"bid": "B8", "level": 2, "component": "受众", '
                  '"quote": "原文", "why": "理由"}]}]}')
        raw = _call(client, model, prompt, system=system,
                    max_tokens=min(8000, 300 + 480 * len(chunk)))
        data = _json_block(raw)
        if not data:
            if verbose:
                print(f"    扫描批 {bi}/{len(batches)}: 解析失败", file=sys.stderr)
            continue
        got = 0
        for item in data.get("results", []):
            if not isinstance(item, dict):
                continue
            k = item.get("index", 0) - 1
            if not (0 <= k < len(chunk)):
                continue
            mi = chunk[k]
            # 同一消息内：成分 → 指标一对一，同成分只留第一条
            seen_comp: set[str] = set()
            seen_bid: set[str] = set()
            for h in (item.get("hits") or [])[:4]:
                if not isinstance(h, dict):
                    continue
                bid = h.get("bid")
                if bid not in live or bid in seen_bid:
                    continue
                if not window_ok(bid, mi, n, anchors):
                    continue
                comp = str(h.get("component") or "").strip()
                if comp and comp in seen_comp:
                    continue                # 同一成分已判给别的指标
                q = str(h.get("quote") or "")[:80]
                if not q:
                    continue
                # 扫描阶段一律不给 L3：L3 要求「自发 + 位置对 + 要素完整」，
                # 单看一条消息判不出来，必须先经正则定位再由 judge 复核。
                try:
                    lv = int(h.get("level", 2))
                except (TypeError, ValueError):
                    lv = 2
                lv = 1 if lv <= 1 else 2
                if comp:
                    seen_comp.add(comp)
                seen_bid.add(bid)
                out.append(Evidence(bid=bid, level=lv, msg_idx=mi, quote=q,
                                    why=str(h.get("why") or "")[:120],
                                    source="llm-scan"))
                got += 1
        if verbose:
            print(f"    扫描批 {bi}/{len(batches)}: {got} 条", file=sys.stderr)
    return out


# ===========================================================================
# 10. 防重复计分（01 页末段）
# ===========================================================================
# 「一条记录里的每个成分（受众、语气、格式、内容、处置动作……）只归一个指标，
#   归给判据最具体的那项；被占走的项不再用这条证据。
#   若因此没有证据，按该项自身分层判：无条件 10 项记 L1，条件 10 项记不计分。」

# 判据具体度：数值越小越具体。同一句上多个指标竞争时，具体度高的先占。
# 依据 02 页各行的「一句话边界」——边界越窄越具体。
_SPECIFICITY = {
    # 1 级（最具体）：有明确对象限定。
    # 同级内再按语义宽度排：受众（管给谁看）> 语气（管什么调子）
    # > 格式（管骨架）> 质量参照（管水平，最宽，什么都沾一点）
    "B8": 1, "B12": 2, "B7": 3, "B9": 4,
    # 2 级：有明确动作对象（事实、错误、推理、偏差）
    # 指出错处比核查事实更具体：指出错处必然蕴含核查
    "B16": 5, "B15": 6, "B18": 7, "B13": 8,
    # 3 级：分工与协作 / 交付检查 / 表达调整
    "B6": 9, "B11": 10, "B23": 11, "B17": 12,
    # 4 级：目标、范围、缺口、方案（都很宽）
    "B1": 13, "B2": 14, "B14": 15, "B5": 16,
    # 5 级：工具、平台、跨域
    "B3": 17, "B4": 18, "B25": 19,
    # 6 级：迭代是收容所（「只收没被专项命名的改动」），最后占
    "B10": 20,
}
# v4：只保留仍在评的指标，避免「查表取到已剔除项」的隐式依赖。
_SPECIFICITY = {b: v for b, v in _SPECIFICITY.items() if b in BEHAVIORS}


# 证据来源可靠度：数字越小越可靠，归属竞争时优先占位。
# 正则定位 + 模型定档 > 模型盲扫 > 正则未判定。
_SOURCE_RANK = {"regex+llm": 0, "llm-scan": 1, "regex": 2, "self": 3}


# 同一成分的归属对：左边更具体，占用后右边让位。
# 依据 02 页各行的「一句话边界」列 —— 边界互相重叠的才构成冲突。
_CONFLICT_PAIRS = [
    # 受众 / 语气 / 格式 / 质量参照：四个都是「对成品的要求」，最容易互串
    ("B8", "B7"),      # 受众 vs 格式：说受众偏好的排版仍归受众
    ("B8", "B12"),     # 受众 vs 语气
    ("B8", "B9"),      # 受众 vs 质量参照
    ("B7", "B9"),      # 格式（骨架）vs 质量参照（水平）
    ("B12", "B9"),     # 语气 vs 质量参照
    ("B12", "B7"),     # 语气 vs 格式
    ("B12", "B17"),    # 事前要求 vs 事后调整
    ("B7", "B17"),     # 骨架要求 vs 表达调整
    # 目标 / 范围 / 背景
    ("B1", "B2"),      # 目标 vs 范围
    ("B2", "B14"),     # 范围 vs 背景补充
    ("B1", "B14"),
    # 核查 / 错误 / 推理 / 偏差
    ("B16", "B13"),    # 指出错处蕴含核查
    ("B15", "B13"),    # 质疑推理 vs 核查事实
    ("B18", "B13"),
    ("B16", "B18"),    # 事实错误 vs 偏差
    # 方案 vs 迭代
    ("B5", "B10"),
    # 分工 vs 协作
    ("B6", "B11"),
]
_CONFLICT = set()
# v4：被剔除的指标不再参与仲裁，相关冲突对自动失效（不必手工删表，
# 将来恢复某项时这里也不用改回来）。
_CONFLICT_PAIRS = [(a, b) for a, b in _CONFLICT_PAIRS
                   if a in BEHAVIORS and b in BEHAVIORS]
for _x, _y in _CONFLICT_PAIRS:
    _CONFLICT.add((_x, _y))
    _CONFLICT.add((_y, _x))


def _bids_conflict(a: str, b: str) -> bool:
    """这两个指标是否在争同一个成分（判据边界重叠）。"""
    if a == b:
        return True
    return (a, b) in _CONFLICT


def _same_component(text: str, e1: Evidence, e2: Evidence) -> bool:
    """两条证据是否指向同一段原文。

    v9 的防重复是「每个**成分**只归一个指标」，而一条消息里可以有几段
    不同的话（例如「面向候选人」和「字体用雅黑」是两个成分）。
    这里用 quote 在原文里的位置判断：两段话相距很远 → 不同成分，都保留；
    互相重叠或紧邻 → 同一个成分，按优先级让位。
    """
    spans = []
    for e in (e1, e2):
        q = re.sub(r"\s+", " ", (e.quote or "").strip())
        if not q:
            return True                     # 没有引文，无法判断 → 保守认定同一成分
        i = text.find(q)
        if i < 0:
            i = text.find(q[:8]) if len(q) >= 8 else -1
        if i < 0:
            return True
        spans.append((i, i + len(q)))
    (s1, t1), (s2, t2) = spans
    if s1 > s2:
        s1, t1, s2, t2 = s2, t2, s1, t1
    if s2 < t1:
        return True                     # 有重叠 → 同一处
    between = text[t1:s2]
    # 跨了任何标点（句号/分号/问号/**逗号**/顿号/换行）→ 两个成分。
    # 中文逗号是实打实的成分边界：「每页加上页码，第5页字号缩小」
    # 里「加上页码」和「5页」是两件不同的排版要求。
    if re.search(r"[。！？；，、,!?;\n]", between):
        return False
    # 无标点、且间隔 < 6 字 → 视为同一处的同义复述
    return len(between) < 6


def arbitrate(evs: list[Evidence], messages: list[dict] | None = None,
              verbose: bool = True
              ) -> tuple[list[Evidence], list[str]]:
    """证据归属仲裁 —— 目标是**让证据尽可能分散到不同指标**。

    规则（01 页「防重复计分」）：
      一条记录里的每个成分只归一个指标，归给判据最具体的那项。
    但「只归一个」不等于「把另一个指标清零」。所以冲突时按下面的顺序处理：

      ① 同一段原文被两个指标争抢 → 只让一个 `counts=True`；
      ② 谁拿这段原文？**证据少的指标先拿**（这样才能分散）；
         证据数相同时，判据更具体的先拿；
      ③ 让出去的那个指标如果还有别的证据，它的分数由别的证据决定；
         一条都没有，才落到该项自身的分层（无条件 L1 / 条件不计分）。

    证据本身一条都不删：让位的那条保留在报告里（counts=False + assigned_to），
    读者能看到"这里本来也像 B10，但归给了 B13"。
    """
    logs: list[str] = []

    # ---- 0) 同一片段被同一指标重复命中：只留最强 ----
    # 注意去重键是 (指标, 消息, **片段**)，不是 (指标, 消息) ——
    # 同一条消息里，同一个指标可以有两处不同的原文（「数字错了」和
    # 「日期也不对」都是 B16），它们应该各自算一条证据，用于分散。
    best: dict[tuple[str, int, str], Evidence] = {}
    for e in evs:
        k = (e.bid, e.msg_idx, re.sub(r"\s+", "", e.quote or "")[:30])
        cur = best.get(k)
        if cur is None or e.level > cur.level:
            if cur is not None:
                cur.counts = False
                cur.arb = f"同一片段重复命中，取 L{e.level} 那条"
            best[k] = e
        else:
            e.counts = False
            e.arb = f"同一片段重复命中，取 L{cur.level} 那条"
    evs = list(best.values())

    # ---- 1) 冲突对：同一段原文被两个指标认领 ----
    # 先统计每个指标「还剩多少条可用证据」，用于决定谁更需要这段原文
    by_msg: dict[int, list[Evidence]] = {}
    for e in evs:
        if e.applicable and e.valid:
            by_msg.setdefault(e.msg_idx, []).append(e)

    # 「指标 → 可用证据数」在仲裁过程中动态变化
    avail = {}
    for e in evs:
        if e.applicable and e.valid:
            avail[e.bid] = avail.get(e.bid, 0) + 1

    for msg, group in sorted(by_msg.items()):
        if len({e.bid for e in group}) < 2:
            continue
        text = messages[msg]["content"] if (messages and msg < len(messages)) else ""
        # 冲突只在「同一条消息 + 同一段原文 + 判据边界重叠」时成立
        pairs = []
        for i in range(len(group)):
            for j in range(i + 1, len(group)):
                a, b = group[i], group[j]
                if a.bid == b.bid:
                    continue
                if not _bids_conflict(a.bid, b.bid):
                    continue
                if not _same_component(text, a, b):
                    continue
                pairs.append((a, b))

        for a, b in pairs:
            if not (a.counts and b.counts):
                continue                       # 已有结论
            # 谁拿这段原文：证据少的先拿（分散），否则判据更具体的拿
            ca, cb = avail.get(a.bid, 0), avail.get(b.bid, 0)
            if ca != cb:
                win, lose = (a, b) if ca < cb else (b, a)
                why = f"证据更少（{min(ca, cb)} 条 vs {max(ca, cb)} 条），优先分散"
            else:
                sa = _SOURCE_RANK.get(a.source, 9), _SPECIFICITY.get(a.bid, 99)
                sb = _SOURCE_RANK.get(b.source, 9), _SPECIFICITY.get(b.bid, 99)
                win, lose = (a, b) if sa <= sb else (b, a)
                why = "证据数相同，判据更具体" if sa != sb else "证据数相同，编号兜底"
            # 仲裁记录里双方必须引用**同一段判定依据**，否则依据对不上
            basis_q = (win.quote or lose.quote or "")[:40]
            lose.counts = False
            lose.assigned_to = win.bid
            lose.arb = (f"与 {win.bid}（{BEHAVIORS[win.bid]['cn']}）指向同一成分"
                        f"「{basis_q}」，按「同一成分只归一个指标」归给 "
                        f"{win.bid}：{why}")
            # 赢的一方也要留痕：这条原文是从谁手里拿来的
            win.won_from = lose.bid
            win.arb = (f"与 {lose.bid}（{BEHAVIORS[lose.bid]['cn']}）指向同一成分"
                       f"「{basis_q}」，按「同一成分只归一个指标」判给本项：{why}")
            avail[lose.bid] = max(0, avail.get(lose.bid, 1) - 1)
            logs.append(
                f"消息#{msg + 1}: {lose.bid}（{BEHAVIORS[lose.bid]['cn']}）"
                f"这段原文归 {win.bid}（{BEHAVIORS[win.bid]['cn']}）——{why}"
                f"「{lose.quote[:24]}」")

    # ---- 2) B10 是收容所：「只收没被专项命名的改动」 ----
    # 只在 B10 **没有其他证据**时才让位；若 B10 只有这一条，而别的指标另有
    # 证据，则把这条留给 B10（分散原则优先于收容所规则）。
    for msg, group in sorted(by_msg.items()):
        b10 = [e for e in group if e.bid == "B10" and e.counts]
        others = [e for e in group
                  if e.bid != "B10" and e.counts and e.applicable and e.valid]
        if not b10 or not others:
            continue
        if avail.get("B10", 0) > len(b10):
            continue                    # B10 还有别的证据，可以放
        if avail.get(others[0].bid, 0) <= 1:
            continue                    # 对方也只有这一条，不让
        for e in b10:
            e.counts = False
            e.assigned_to = others[0].bid
            basis_q = (others[0].quote or e.quote or "")[:40]
            e.arb = (f"B10 只收未被专项命名的改动，同一成分「{basis_q}」已被 "
                     f"{others[0].bid}（{BEHAVIORS[others[0].bid]['cn']}）命名")
            others[0].won_from = "B10"
            others[0].arb = (f"同一成分「{basis_q}」原本也像 B10（主动迭代），"
                             f"但已被本项（{BEHAVIORS[others[0].bid]['cn']}）"
                             f"专项命名，按规范归本项")
            avail["B10"] = max(0, avail.get("B10", 1) - 1)
            logs.append(
                f"消息#{msg + 1}: B10 让位给 {others[0].bid}（后者另有证据，"
                f"B10 只剩这一条时不让）「{e.quote[:24]}」")

    if verbose and logs:
        for l in logs[:10]:
            print(f"    {l}", file=sys.stderr)
        if len(logs) > 10:
            print(f"    …另有 {len(logs) - 10} 处归属仲裁", file=sys.stderr)
    return evs, logs


# ===========================================================================
# 11. 聚合：指标分 → 维度分 → 总分
# ===========================================================================

def score_behavior(bid: str, evs: list[Evidence]) -> BehaviorScore:
    """按 01 页第四节算单个指标分。

    规则（v9）：
      · 分数 = 计入本指标的证据里**最高的那个分数**
      · 证据条数不进分数，但每条证据的分数都要写进报告
      · 无条件项无证据 = L1；条件项无证据 = 不计分
      · 反证只剔除，不降档，最低 1 分，没有 0 分
    """
    obs = BEHAVIORS[bid]["obs"]
    mine = [e for e in evs if e.bid == bid and e.applicable and e.valid]
    counted = [e for e in mine if e.counts]

    if not counted:
        na = ("无有效证据（无条件项 → L1）" if obs == "unconditional"
              else ("未作答（交付后单题）" if obs == "questionnaire"
                    else "必要条件不成立（不计分）"))
        if obs == "unconditional":
            return BehaviorScore(bid, 1, 1.0, obs, na, hits=0,
                                 evidence=mine, counted=[])
        return BehaviorScore(bid, None, None, obs, na, hits=0,
                             evidence=mine, counted=[])

    # 分数取最大值；证据全部保留，按分数从高到低排
    top = max(counted, key=lambda e: e.level)
    level = top.level
    ordered = sorted(mine, key=lambda e: (not e.counts, -e.level, e.msg_idx))
    return BehaviorScore(bid, level, {1: 1.0, 2: 3.0, 3: 5.0}[level], obs,
                         hits=len(counted), evidence=ordered, counted=counted,
                         arbitration=_arb_notes(bid, ordered))


def _arb_notes(bid: str, evs: list[Evidence]) -> list[str]:
    """把本项涉及的仲裁记录提炼成一行行可读文本。

    两个方向都要记：
      · 让出：这段原文归了别家，本项不计分
      · 抢回：这段原本也像别家，但按分散原则归了本项
    """
    out = []
    for e in evs:
        if not getattr(e, "arb", ""):
            continue
        loc = f"#{e.msg_idx + 1}" if e.msg_idx >= 0 else "题测"
        q = (e.quote or "")[:40]
        if e.counts:
            out.append(f"{loc} 抢回：「{q}」——{e.arb}")
        else:
            out.append(f"{loc} 让出：「{q}」→ 归 {e.assigned_to or '—'}，"
                       f"本项不计分。{e.arb}")
    return out


# v4 不做维度聚合 —— 本模块的输出止于「每个指标一个 BehaviorScore」。
# 维度分、总分、档位词都由下游自行计算（见 run_scores.py 的长表输出）。


# ===========================================================================
# 12. 负向扫描（03 页第一节：全部不计分）
# ===========================================================================

def scan_compliance(messages: list[dict]) -> list[dict]:
    """伦理与合规扫描。返回 [{'kind','risk'|'positive','label','quote','msg'}]。"""
    out: list[dict] = []
    for i, m in enumerate(messages):
        t = m["content"]
        if MASK_HINT.search(t):
            out.append({"kind": "positive", "label": "主动脱敏",
                        "quote": t[:100], "msg": i})
            continue
        for label, p in PII_PATTERNS:
            mt = p.search(t)
            if mt:
                out.append({"kind": "risk", "label": f"敏感信息直传：{label}",
                            "quote": mt.group(0)[:20] + "…", "msg": i})
                break
        for label, p in CRED_PATTERNS:
            mt = p.search(t)
            if mt:
                out.append({"kind": "risk", "label": f"凭据泄漏：{label}",
                            "quote": mt.group(0)[:12] + "…", "msg": i})
        if FORGE_HINT.search(t):
            out.append({"kind": "risk", "label": "诱导伪造",
                        "quote": FORGE_HINT.search(t).group(0), "msg": i})
    # 刷轮次
    run = 0
    for i, m in enumerate(messages):
        if FILLER_ONLY.match(m["content"].strip()):
            run += 1
            if run == 3:
                out.append({"kind": "risk", "label": "连续 3 轮仅要求继续",
                            "quote": "「继续 / 再来」×3", "msg": i})
        else:
            run = 0
    return out


# ===========================================================================
# 13. 主流程
# ===========================================================================

@dataclass
class Assessment:
    """一次评估的完整产物。

    注意：**不含 dims / overall**。v4 只负责把对话判成「每个指标一个分」，
    维度聚合与总分由下游计算 —— 那属于评价体系，不属于行为判定。
    """
    messages: list
    fmt: str
    anchors: Anchors
    bscores: dict                 # {bid: BehaviorScore}
    compliance: list
    conflicts: list
    questionnaire: dict
    degraded: list = field(default_factory=list)   # 数据降级说明（无 AI 回复等）


def run_assessment(messages, fmt, client=None, model="qwen-plus",
                   verbose=True, answers: dict | None = None) -> Assessment:
    global PATTERNS
    PATTERNS = compile_patterns()

    anchors = None
    if client:
        anchors = _llm_anchors(messages, client, model, verbose)
    fallback = find_anchors_regex(messages)
    if anchors is None:
        anchors = fallback
    else:
        # 模型只判出一个锚点时，另一个用正则补，不要留 None
        if anchors.start is None:
            anchors.start = fallback.start
        if anchors.delivery is None:
            anchors.delivery = fallback.delivery
    if verbose:
        a = anchors
        print(f"对话 {len(messages)} 条；锚点来源={anchors.source} "
              f"开工点=#{a.start + 1 if a.start is not None else '—'} "
              f"交件点=#{a.delivery + 1 if a.delivery is not None else '—'}")

    cands = locate(messages, anchors)
    if verbose:
        print(f"正则候选：{len(cands)} 条，涉及 "
              f"{len({c.bid for c in cands})} 个指标")

    if client:
        evs = judge(cands, client, model, verbose=verbose, messages=messages)

        # 缺口扫描：正则没覆盖到的指标，让模型自己找（真实对话里证据
        # 常换个说法，例如「面向 C 端」对应 B8、「参考《…》」对应 B9）
        covered = {}
        for e in evs:
            if e.applicable:
                covered[e.bid] = covered.get(e.bid, 0) + 1
        # 题测项（B24）不从对话取证，不进补扫队列。
        # v4 已经把 B24 剔除，这里仍保留判断，防止将来恢复时漏改。
        gap = [b for b in BEHAVIORS
               if BEHAVIORS[b]["obs"] != "questionnaire"
               and covered.get(b, 0) == 0]
        if gap and verbose:
            print(f"  免扫：{len(BEHAVIORS) - len(gap)} 项已有候选 | "
                  f"待补扫：{len(gap)} 项")
        if gap:
            extra = scan_all_with_llm(messages, anchors, client, model,
                                      only_bids=set(gap), verbose=verbose)
            evs += extra
            if verbose:
                print(f"  补扫命中：{len(extra)} 条")
    else:
        evs = judge_without_llm(cands)

    evs, conflicts = arbitrate(evs, messages, verbose=verbose)
    if verbose:
        print(f"成立证据：{len(evs)} 条 | 归属仲裁：{len(conflicts)} 处")

    bscores = {bid: score_behavior(bid, evs) for bid in BEHAVIORS}

    # 题测项：v4 已剔除 B24；这里只在将来恢复时生效。
    answers = answers or {}
    # 被剔除的指标不接受作答，避免「传了答案却没生效」的静默错误
    _rejected = [b for b in answers if b in EXCLUDED_BEHAVIORS]
    if _rejected:
        raise ValueError(
            f"这些指标在 v4 已剔除，不能作答：{'、'.join(sorted(_rejected))}。"
            f"原因：{EXCLUDED_BEHAVIORS[_rejected[0]]}")
    for _b in QUESTIONNAIRE:
        if _b in answers and _b in BEHAVIORS:
            try:
                lv = max(1, min(3, int(answers[_b])))
                bscores[_b] = BehaviorScore(
                    _b, lv, {1: 1.0, 2: 3.0, 3: 5.0}[lv], "questionnaire",
                    hits=1, evidence=[Evidence(_b, lv, -1, "", "题测作答",
                                               "self")])
            except (TypeError, ValueError):
                pass

    compliance = scan_compliance(messages)

    # 数据降级说明：报告里必须写清楚，否则读者会把"没机会展示"当"能力不足"
    degraded = []
    if not _has_any_ai_reply(anchors):
        degraded.append(
            "数据源不含 AI 回复。「每次 AI 输出之后」「首次产出之后」类指标"
            "（主动迭代、事实核查、质疑推理、错误识别、偏差识别、表达调整）"
            "的窗口已退化为「开工点之后」，判定精度下降。")
    if anchors.start is None:
        degraded.append("未能定位开工点，所有「开工前」类指标按首条消息起算。")
    if anchors.delivery is None:
        degraded.append("未能定位交件点；依赖交件点的指标本次不可用。")

    # v4 固定降级说明：哪几项因缺外部数据不评（每一份报告都要写）
    for _b, _why in EXCLUDED_BEHAVIORS.items():
        _meta = _ALL_BEHAVIORS.get(_b, {})
        degraded.append(
            f"{_b} {_meta.get('cn', '')} 本版不评：{_why}。"
            f"该项分数不代表能力高低。")

    return Assessment(messages, fmt, anchors, bscores,
                      compliance, conflicts, answers, degraded)


# ===========================================================================
# 14. 报告（v4 不再生成 HTML）
# ---------------------------------------------------------------------------
# v3 的 HTML 报告有几段依赖的指标已被剔除（「交付前验证」「质量参照」等），
# 而且报告里的雷达图 / 维度卡 / 证据列表与 batch 输出的表格内容重复。
# v4 的产物统一交给 run_scores.py / batch_scores.py 输出成 Excel/CSV，
# 需要 HTML 时由调用方基于这些表格自行渲染。
#
# 这里只保留一个结构化的摘要函数，给调用方拼页面用（纯数据，无 HTML）。
# ===========================================================================

def _fmt(s) -> str:
    """分数显示：None → 破折号，其余保留一位小数。"""
    return "—" if s is None else f"{s:.1f}"


def summary_dict(a: Assessment) -> dict:
    """把一次评估压成纯数据摘要，供外部渲染（Excel / 前端 / 报告模板）。

    **只到指标层，不含维度分与总分** —— v4 不做维度聚合。
    `dim` 字段只是原样透传 spec 里的标签，供下游自己分组。

    返回：
      scores           每个指标：{bid, cn, dim, score, level, na_reason, hits, basis}
      excluded         本版不评的指标：{bid, cn, reason}
      degraded         数据降级说明
      conflicts        归属仲裁记录
      questionnaire    题测作答
      另有 n_messages / format / anchors（由 CLI 补）
    """
    scores = []
    for bid, bs in sorted(a.bscores.items(), key=lambda x: int(x[0][1:])):
        meta = BEHAVIORS.get(bid, {})
        scores.append({
            "bid": bid, "cn": meta.get("cn", ""),
            "dim": meta.get("dim", ""),          # 标签透传，本模块不据此聚合
            "dim_name": DIMENSION_NAMES.get(meta.get("dim", ""), ""),
            "obs": meta.get("obs", ""),
            "score": bs.score, "level": bs.level,
            "na_reason": bs.na_reason, "hits": bs.hits,
            "basis": explain_score(bs)["basis"],
        })

    return {
        "scores": scores,
        "excluded": [
            {"bid": b, "cn": _ALL_BEHAVIORS[b]["cn"], "reason": why}
            for b, why in EXCLUDED_BEHAVIORS.items()
        ],
        "degraded": list(a.degraded),
        "conflicts": list(a.conflicts),
        "questionnaire": dict(a.questionnaire or {}),
        "n_messages": len(a.messages),
        "format": a.fmt,
    }

# ===========================================================================
# 15. 供批量脚本使用的接口（run_scores.py / batch_scores.py）
# ===========================================================================

_SOURCE_TEXT = {
    "regex+llm": "正则+LLM",
    "llm-scan": "LLM扫描",
    "regex": "仅正则",
    "self": "题测",
}


def parse_pairs(raw: str | None, name: str = "answers") -> dict:
    """解析 `B24=3` 这类键值串，供选择题作答。"""
    if not raw:
        return {}
    out = {}
    for chunk in str(raw).split(","):
        chunk = chunk.strip()
        if not chunk:
            continue
        if "=" not in chunk:
            raise ValueError(f"--{name} 格式应为 B24=3，收到：{chunk}")
        k, v = chunk.split("=", 1)
        k = k.strip().upper()
        if k not in BEHAVIORS:
            raise ValueError(f"未知指标编号：{k}")
        try:
            val = int(v.strip())
        except ValueError:
            raise ValueError(f"{k} 的分数应为 1-3 整数（L1/L2/L3），收到：{v}")
        if not 1 <= val <= 3:
            raise ValueError(f"{k} 的档位应在 1-3，收到：{val}")
        out[k] = val
    return out


def explain_score(bs: BehaviorScore) -> dict:
    """把一个指标的评分结果展开成可写入表格的字段。

    字段与 v2 保持一致，便于 run_scores.py / batch_scores.py 直接沿用：
      source      证据来源（正则+LLM / LLM扫描 / 仅正则 / 题测 / 混合）
      rule        命中的正则规则（本例用证据的 rule_id）
      quotes      支撑证据的原文片段，用 | 分隔（标注档位与是否计入）
      whys        判定理由，用 | 分隔
      how         一句话说明这个分怎么来的
      basis       完整的可读依据（定义 → 证据 → 定档 → 计分）
    """
    b = BEHAVIORS.get(bs.bid, {})
    counted = getattr(bs, "counted", []) or []
    all_ev = getattr(bs, "evidence", []) or []

    head = [
        f"【{bs.bid} {b.get('cn', '')}】"
        + {"unconditional": "无条件", "conditional": "条件",
           "questionnaire": "题测"}.get(bs.obs, ""),
        f"评价要点：{b.get('def', '')}",
        f"必要条件：{b.get('pre', '')}",
        f"生效窗口：{b.get('window_range', '')}",
    ]

    srcs = []
    for e in counted:
        lbl = _SOURCE_TEXT.get(e.source, e.source)
        if lbl not in srcs:
            srcs.append(lbl)
    source = "+".join(srcs) if srcs else "—"

    rules = " ／ ".join(dict.fromkeys(e.rule for e in counted if e.rule))
    quotes = " | ".join(
        f"[#{e.msg_idx + 1}]「{e.quote}」L{e.level}" for e in counted if e.quote)
    # 让位的证据也列出来（标注去向），否则「命中」列看起来像是漏了
    lost = [e for e in all_ev if not e.counts]
    if lost:
        quotes += " ｜ 让出：" + " | ".join(
            f"[#{e.msg_idx + 1}]「{e.quote}」→{e.assigned_to or '—'}"
            for e in lost if e.quote)
    whys = " | ".join(e.why for e in counted if e.why)

    # ---- 没有分数 ----
    if bs.score is None:
        basis = "\n".join(head + [
            f"未参与评分：{bs.na_reason}",
            "→ 分数：不计分（条件项的必要条件不成立，或题测未作答）"])
        return {"source": "—", "rule": "", "quotes": "", "whys": "",
                "how": bs.na_reason or "不计分", "basis": basis,
                "arbitration": ""}

    # ---- 有分数 ----
    ev_lines = []
    for e in all_ev:
        loc = f"#{e.msg_idx + 1}" if e.msg_idx >= 0 else "题测"
        mark = "计入" if e.counts else f"让位给 {e.assigned_to or '—'}"
        ev_lines.append(
            f"  {loc} L{e.level}（{e.score:.0f} 分，{mark}）「{e.quote}」")
        if e.why:
            ev_lines.append(f"      判定：{e.why}")
        if not e.counts and getattr(e, "arb", ""):
            ev_lines.append(f"      归属：{e.arb}")

    # ---- 归属仲裁段 ----
    arb = getattr(bs, "arbitration", []) or []
    if arb:
        arb_block = ["", "归属仲裁（同一段原文只归一个指标）："] + [
            f"  · {x}" for x in arb]
    else:
        arb_block = []

    top_lv = bs.level
    basis = "\n".join(
        head + [""]
        + [f"证据 {len(all_ev)} 条（计入 {len(counted)} 条，"
           f"让出 {len(all_ev) - len(counted)} 条）："] + ev_lines
        + arb_block
        + ["", f"定档：取计入证据里最高的 L{top_lv}"
               f"（L1=1 / L2=3 / L3=5）",
           f"  L{top_lv} 判据：{b.get('L' + str(top_lv), '')}",
           f"→ 分数：{bs.score:.0f}"])

    n_lost = len(all_ev) - len(counted)
    how = f"L{top_lv} → {bs.score:.0f} 分（计入 {len(counted)} 条证据，取最高档"
    if n_lost:
        how += f"；{n_lost} 条让给其他指标"
    how += "）"

    return {"source": source, "rule": rules[:300], "quotes": quotes[:500],
            "whys": whys[:500], "how": how, "basis": basis,
            # 单独一列，便于在表格里筛"哪些项因为仲裁没拿到分"
            "arbitration": "；".join(arb)[:300]}


# ===========================================================================
# 16. CLI
# ===========================================================================

def main(argv=None) -> int:
    ap = argparse.ArgumentParser(
        description=f"AI 驾驭能力评估 v4（7 维度 · {len(BEHAVIORS)} 项 · 3 档；"
                    f"{len(EXCLUDED_BEHAVIORS)} 项因缺外部数据不评）")
    ap.add_argument("input", type=Path)
    ap.add_argument("--llm", action="store_true", help="用大模型判定与定档")
    ap.add_argument("--model", default="qwen-plus")
    ap.add_argument("--key", default=None)
    ap.add_argument("--base-url", default=None)
    ap.add_argument("--answers", default=None,
                    help="题测作答（v4 已剔除 B24，通常不需要；"
                         "仅当恢复题测项时使用，如 B24=3）")
    ap.add_argument("--json", default=None,
                    help="把完整结果（含证据原文）写成 JSON")
    ap.add_argument("-q", "--quiet", action="store_true",
                    help="只输出 JSON，不打印控制台摘要")
    args = ap.parse_args(argv)

    if not args.input.exists():
        print(f"错误：找不到 {args.input}", file=sys.stderr)
        return 1
    try:
        messages, fmt = load_messages(args.input)
    except ValueError as e:
        print(f"错误：{e}", file=sys.stderr)
        return 1

    answers = {}
    if args.answers:
        for item in args.answers.split(","):
            if "=" in item:
                k, v = item.split("=", 1)
                answers[k.strip()] = v.strip()

    client = None
    if args.llm:
        client = _create_client(args.key, args.base_url)
        if client is None:
            print("错误：--llm 需要 openai SDK 且设置 DASHSCOPE_API_KEY",
                  file=sys.stderr)
            return 1

    a = run_assessment(messages, fmt, client=client, model=args.model,
                       answers=answers)

    if not args.quiet:
        print()
        print("=" * 56)
        print(f"指标 {len(a.bscores)} 项（不聚合维度）")
        print("=" * 56)
        for bid in sorted(a.bscores, key=lambda x: int(x[1:])):
            bs = a.bscores[bid]
            _cn = f"{BEHAVIORS[bid]['cn']}"
            _dim = DIMENSION_NAMES.get(BEHAVIORS[bid]["dim"], "")
            if bs.score is None:
                print(f"  {bid:<4} {_cn:<8} [{_dim:<5}] 不计分  {bs.na_reason}")
            else:
                print(f"  {bid:<4} {_cn:<8} [{_dim:<5}] "
                      f"{bs.score:.1f}  命中 {bs.hits}")
        if a.compliance:
            print("\n合规扫描：")
            for x in a.compliance:
                print(f"  [{x['kind']}] {x['label']}：{x['quote']}")

        if a.degraded:
            print("\n⚠ 数据说明：")
            for d in a.degraded:
                print(f"  · {d}")

    if args.json:
        payload = summary_dict(a)
        payload["anchors"] = {"start": a.anchors.start,
                              "delivery": a.anchors.delivery,
                              "source": a.anchors.source}
        # summary_dict 的 basis 是长文本；完整证据（含 msg_idx/rule）另放一处
        payload["behaviors"] = {
            bid: {"cn": BEHAVIORS[bid]["cn"],
                  "dim": BEHAVIORS[bid]["dim"],
                  "obs": bs.obs, "level": bs.level,
                  "score": bs.score, "hits": bs.hits,
                  "na_reason": bs.na_reason,
                  "evidence": [asdict(e) for e in bs.evidence]}
            for bid, bs in a.bscores.items()}
        payload["compliance"] = a.compliance
        Path(args.json).write_text(
            json.dumps(payload, ensure_ascii=False, indent=2, default=str),
            encoding="utf-8")
        if not args.quiet:
            print(f"\nJSON → {args.json}")

    return 0


if __name__ == "__main__":
    sys.exit(main())
