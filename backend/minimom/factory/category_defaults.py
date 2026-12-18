"""Seed and legacy matching rules shared by revision 0010 and new factories."""

from uuid import uuid4

PRESETS = (
    ("轴类零件", ("阶梯轴", "传动轴", "丝杠")),
    ("盘套类零件", ("法兰", "轴套", "端盖")),
    ("箱体类零件", ("液压阀块", "泵体", "壳体")),
    ("板类零件", ("模具板", "连接板")),
    ("支架与座体", ("轴承座", "支架")),
    ("齿轮与传动件", ()),
    ("异形零件", ()),
)
ALIASES = {
    "轴类": "轴类零件",
    "轴类产品": "轴类零件",
    "盘类": "盘套类零件",
    "盘套类": "盘套类零件",
    "套类": "盘套类零件",
    "箱体类": "箱体类零件",
    "阀块": "液压阀块",
    "板类": "板类零件",
    "模具底板": "模具板",
    "座体类零件": "支架与座体",
    "齿轮类": "齿轮与传动件",
}
LEGACY_TAGS = {"试制件", "试制", "小批量", "重复订单", "返单", "样件", "量产件", "标准件"}
LAB = {
    ("SIM-P-01", "液压阀块（模拟）", "LAB-SIM-01"): "液压阀块",
    ("SIM-P-02", "模具底板（模拟）", "LAB-SIM-02"): "模具板",
    ("SIM-P-03", "传动轴（模拟）", "LAB-SIM-03"): "传动轴",
}


def seed_categories(shop: str):
    for position, (name, children) in enumerate(PRESETS):
        parent = uuid4().hex
        yield dict(id=parent, workshop_id=shop, name=name, parent_id=None, position=position)
        for index, child in enumerate(children):
            yield dict(id=uuid4().hex, workshop_id=shop, name=child, parent_id=parent, position=index)


def legacy_label(label: str, code: str, name: str, drawing: str, customer: str):
    """No name guessing for user data. Only the exact lab examples have a known structural class."""
    text = label.strip()
    if text in LEGACY_TAGS:
        category = LAB.get((code, name, drawing)) if customer == "模拟客户" and text == "试制件" else None
        return category, text
    return ALIASES.get(text, text), None
