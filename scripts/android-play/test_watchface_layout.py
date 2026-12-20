"""Offline structural regression for the single Wear OS 4 watch face."""
from pathlib import Path
from xml.etree import ElementTree as ET
from itertools import combinations
from struct import unpack
import json
import re

ROOT = Path(__file__).resolve().parents[2]
FACE = ROOT / "android-wrapper/watchface/src/main"
RES = FACE / "res"
DRAW = RES / "drawable-nodpi"
ANDROID = "{http://schemas.android.com/apk/res/android}"
policy = json.loads((ROOT / "scripts/android-play/release-policy.json").read_text())
artifact = policy["artifacts"]["watchface"]
assert artifact["package"] == "com.crewcheck.watch.app"
assert artifact["versionCode"] > policy["knownMaxVersionCode"][artifact["package"]] >= 144127
assert artifact["minSdk"] == 33 and artifact["targetSdk"] == 36
manifest = ET.parse(FACE / "AndroidManifest.xml")
assert not any(n.tag.startswith("uses-permission") for n in manifest.getroot())
app = manifest.find("application")
assert app.get(ANDROID+"hasCode") == "false"
assert all(n.tag in ("property", "meta-data") for n in app)
props = {n.get(ANDROID+"name"): n.get(ANDROID+"value") for n in app}
assert props["com.google.wear.watchface.format.version"] == "1"
assert props["com.google.android.wearable.standalone"] == "true"
assert [p.name for p in RES.glob("raw*/*.xml")] == ["watchface.xml"]
xml = (RES / "raw/watchface.xml").read_text()
assert not re.search(r"pulsoqa|\.qa\b|DEMO|TOQUE PARA ABRIR|WE DO CARE ABOUT US", xml, re.I)
assert '#FF6E7C8F' not in xml and 'size="13" weight="NORMAL"' not in xml
face = ET.fromstring(xml)
assert face.tag == "WatchFace" and face.get("width") == face.get("height") == "450"
scene, = face.findall("Scene")
assert scene.get("backgroundColor") == "#FF000000"
labels = {n.get("name"): n.text for n in ET.parse(RES / "values/strings.xml").getroot()}
assert all(labels.get(n.get("displayName")) for n in face.iter() if "displayName" in n.attrib)
assert "CrewCheck" in labels["watch_face_name"] and "QA" not in labels["watch_face_name"]
info = ET.parse(RES / "xml/watch_face_info.xml")
for field, value in {"Preview": "@drawable/watch_face_preview", "Editable": "true",
                     "MultipleInstancesAllowed": "true"}.items():
    assert info.find(field) is not None and info.find(field).get("value") == value, field
assert unpack(">II", (DRAW/"watch_face_preview.png").read_bytes()[16:24]) == (450, 450)
resources = {n.get("resource") for n in face.iter() if n.get("resource")}
assert resources | {"watch_face_preview"} == {p.stem for p in DRAW.glob("*.png")}
assert {c.get("name") for c in face.findall(".//Character")} == set("0123456789:")
configs = {c.get("id"): c for c in face.find("UserConfigurations")}
assert set(configs) == {"layout", "palette", "hands", "seasonal"}
assert configs["layout"].get("defaultValue") == "cabine"
assert configs["palette"].get("defaultValue") == "crew"
for key, options in (("layout", {"cabine", "pulso"}), ("palette", {"crew", "ice", "mint", "amber"})):
    assert {o.get("id") for o in configs[key]} == options
    for cfg in scene.findall(f".//ListConfiguration[@id='{key}']"):
        assert len(cfg) == len(options) and {o.get("id") for o in cfg} == options
for key in ("hands", "seasonal"):
    assert configs[key].get("defaultValue") == "TRUE"
    assert scene.find(f".//BooleanConfiguration[@id='{key}']") is not None

def hidden_in_ambient(element):
    return element.find("./Variant[@mode='AMBIENT'][@target='alpha'][@value='0']") is not None

# Each top-level visual is either an active-only layout, a slot, or the shared low-power clock.
layers = scene.find("ListConfiguration[@id='layout']")
assert len(layers) == 2
cab = layers.find("ListOption[@id='cabine']/Group")
pulse = layers.find("ListOption[@id='pulso']/Group")
assert hidden_in_ambient(cab) and hidden_in_ambient(pulse)
hands = cab.find("BooleanConfiguration[@id='hands']")
assert hands.find("BooleanOption[@id='TRUE']//HourHand") is not None
assert hands.find("BooleanOption[@id='TRUE']//MinuteHand") is not None
assert hands.find("BooleanOption[@id='FALSE']//AnalogClock") is None
assert pulse.find(".//AnalogClock") is None and not face.findall(".//SecondHand")
assert len(pulse.findall(".//Line")) == 36 and pulse.find(".//Ellipse") is not None
assert cab.find(".//TimeText/BitmapFont").get("family") == "Cabine"
assert int(pulse.find(".//TimeText/Font").get("size")) >= 88
assert all(t.get("hourFormat") == "SYNC_TO_DEVICE" for t in face.iter("TimeText"))
assert 'timeZone="UTC"' in xml and "[HOUR_0_23_Z]" in xml and "[MINUTE_Z]" in xml
for key in ("[DAY_OF_WEEK_S]", "[DAY_Z]", "[MONTH_Z]"):
    assert key in xml
assert not any(k in xml for k in ("[SECOND]", "COMPLICATION.IMAGE", "[HEART_RATE]"))
for background in cab.findall(".//ListConfiguration[@id='palette']/ListOption"):
    assert background.find("PartImage/Image").get("resource") == "cabine_" + background.get("id")
assert len(cab.findall(".//Compare")) >= 9
season = cab.find("BooleanConfiguration[@id='seasonal']")
assert season.find("BooleanOption[@id='FALSE']//ListConfiguration[@id='palette']") is not None
assert season.find("BooleanOption[@id='TRUE']//Default//ListConfiguration[@id='palette']") is not None
for condition in face.iter("Condition"):
    names = {e.get("name") for e in condition.findall("Expressions/Expression")}
    assert names == {c.get("expression") for c in condition.findall("Compare")}
assert len(scene.findall("Group")) == 2
for group in scene.findall("Group"):
    if hidden_in_ambient(group):
        continue
    assert group.get("alpha") == "0" and group.find("Variant[@mode='AMBIENT'][@value='255']") is not None
    assert group.find("DigitalClock/TimeText") is not None and group.find("PartText") is not None
    assert group.find(".//PartImage") is None and "COMPLICATION" not in ET.tostring(group, encoding="unicode")
assert len(scene.findall("Group[@alpha='0']")) == 1
assert len(scene.findall("ListConfiguration")) == 1
assert all(c.tag in ("ListConfiguration", "Group", "ComplicationSlot") for c in scene)
slots = scene.findall("ComplicationSlot")
assert len(slots) == len(face.findall(".//ComplicationSlot")) == 6
# Slot 5 used to be user-selectable. Its saved source could be unrelated to battery.
battery, = [s for s in slots if s.find("DefaultProviderPolicy").get("defaultSystemProvider") == "WATCH_BATTERY"]
assert battery.get("slotId") == "8" and battery.get("isCustomizable") == "FALSE", "Do not relabel legacy slot 5"
assert {s.get("slotId") for s in slots} == set("123468")
for attribute in ("primaryProvider", "secondaryProvider"):
    assert not face.findall(f".//DefaultProviderPolicy[@{attribute}]")
rects = []
for slot in slots:
    i = slot.get("slotId")
    assert hidden_in_ambient(slot)
    x, y, w, h = [int(slot.get(k)) for k in ("x","y","width","height")]
    assert max((a-225)**2 + (b-225)**2 for a in (x,x+w) for b in (y,y+h)) < 225**2
    rects.append((x, y, x+w, y+h))
    bounds = slot.find("BoundingRoundBox")
    assert bounds.get("width") == str(w) and bounds.get("height") == str(h)
    policy_node, = slot.findall("DefaultProviderPolicy")
    assert policy_node.get("defaultSystemProvider") == ("WATCH_BATTERY" if i == "8" else "EMPTY")
    assert policy_node.get("defaultSystemProviderType") == ("SHORT_TEXT" if i == "8" else "EMPTY")
    types = {"SHORT_TEXT", "EMPTY"} | ({"LONG_TEXT"} if i == "1" else set())
    assert set(slot.get("supportedTypes").split()) == {c.get("type") for c in slot.findall("Complication")} == types
    if i == "1":
        assert w >= 250 and h >= 56 and slot.find(".//Image[@resource='cabine_status']") is not None
    assert "[COMPLICATION.TEXT]" in ET.tostring(slot, encoding="unicode")
for (x,y,a,b),(u,v,c,d) in combinations(rects,2):
    assert a <= u or b <= v or c <= x or d <= y, "overlapping touch regions"
print("PASS WFF 1, Cabine/Pulso, hands, themes, six slots, battery source, ambient and resources")
