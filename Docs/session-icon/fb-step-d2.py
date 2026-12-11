import os

fn = os.path.join(os.path.dirname(os.path.abspath(__file__)), "fold-badge-demo.html")
t = open(fn, encoding="utf-8").read()

# 修正：panes() 不存在（fold-badge 无此函数）——绑定里的 panes() 调用改为 paneMap 遍历
old_bind = '''  panes().forEach(p => { if (p.mask) { const el = p.mask.querySelector(".st-pm-ico"); if (el) delete el.dataset.stIcoSig; } });'''
assert old_bind in t, "panes call"
new_bind = '''  paneMap.forEach(p => { if (p.mask) { const el = p.mask.querySelector(".st-pm-ico"); if (el) delete el.dataset.stIcoSig; } });'''
assert new_bind != old_bind
t = t.replace(old_bind, new_bind, 1)

open(fn, "w", encoding="utf-8").write(t)
print("panes 调用修正 ✓")
PYEOF
PYEOF_MARKER = None
