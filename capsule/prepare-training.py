"""Materialize the Korean training examples for the capsule ID in capsule.bxb."""
from base64 import b64encode
from pathlib import Path
import re
import struct
import zlib

ROOT = Path(__file__).resolve().parent
TRAINING = ROOT / "resources/bixby-mobile-ko-KR/training"
EXAMPLES = [
    ("RecordFeed", "분유 (100)[v:FeedAmount]밀리 기록해 줘", True),
    ("RecordFeed", "분유 (120)[v:FeedAmount]밀리리터 먹였다고 기록해 줘", True),
    ("RecordFeed", "지금 분유 (80)[v:FeedAmount] 밀리 먹였어", True),
    ("RecordFeed", "분유 먹인 거 기록해 줘", False),
    ("StartNap", "지금 낮잠 시작 기록해 줘", False),
    ("StartNap", "아기가 지금 낮잠 자", False),
    ("StartNap", "낮잠 시작했어", False),
    ("EndNap", "방금 낮잠에서 깼다고 기록해 줘", False),
    ("EndNap", "낮잠 종료 기록해 줘", False),
    ("EndNap", "아기가 낮잠에서 일어났어", False),
    ("FeedAmount", "(100)[v:FeedAmount]밀리리터", True),
    ("FeedAmount", "(80)[v:FeedAmount] 밀리", True),
]


def short(value):
    return struct.pack(">H", value)


def write_plan(capsule, goal, includes_amount):
    # The two forms are a direct action goal and a direct goal with a typed value.
    # The Studio training editor can regenerate them from the annotated utterance.
    if goal == "FeedAmount" or (goal == "RecordFeed" and not includes_amount):
        return None
    concepts = ["RecordReply", goal] + (["FeedAmount"] if includes_amount else [])
    fields = (
        [2, 1, 2, 0, 1, 1, 0, 0, 2, 1, 2, 0]
        if includes_amount else [1, 1, 0, 1, 0, 1, 1, 0]
    )
    names = [f"{capsule}.{concept}".encode() for concept in concepts]
    raw = short(len(names)) + b"".join(short(len(name)) + name for name in names)
    raw += b"".join(short(field) for field in fields)
    compressor = zlib.compressobj(wbits=-15)
    return b64encode(compressor.compress(raw) + compressor.flush()).decode()


def main():
    match = re.search(r"\bid\s*\(([\w.]+)\)", (ROOT / "capsule.bxb").read_text())
    if not match:
        raise SystemExit("Set the capsule ID in capsule.bxb first.")
    TRAINING.mkdir(exist_ok=True)
    entries = []
    for index, (goal, utterance, includes_amount) in enumerate(EXAMPLES, 1):
        key = f"t-by1t6r2x5u9v0k0a6d4l3h{index:02d}"
        plan = write_plan(match[1], goal, includes_amount)
        text = f'train ({key}) {{\n  utterance ("[g:{goal}] {utterance}")\n'
        if plan:
            text += f"  plan ({plan})\n"
        text += "  last-modified (1780000000000)\n}\n"
        entries.append(text)
    (TRAINING / "t-b.training.bxb").write_text("\n".join(entries), encoding="utf-8")


if __name__ == "__main__":
    main()
