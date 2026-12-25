"""Validate Watch Face Format source and match it to the packaged definitions."""

import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import sys
from xml.etree import ElementTree
from zipfile import ZipFile


WATCHFACE = Path("android-wrapper/watchface/src/main")
ANDROID = "{http://schemas.android.com/apk/res/android}"
FORMAT_PROPERTY = "com.google.wear.watchface.format.version"
FACE_INFO = "xml/watch_face_info.xml"
PREVIEW = "watch_face_preview"


def validate_face_info(resources):
    # Wear OS discovers the face through this compiled resource before it reads the raw WFF.
    info = resources / FACE_INFO
    if not info.is_file():
        raise SystemExit(f"Missing Wear OS metadata: {info}")
    root = ElementTree.parse(info).getroot()
    previews = root.findall("Preview")
    if root.tag != "WatchFaceInfo" or len(previews) != 1 or previews[0].get("value") != f"@drawable/{PREVIEW}":
        raise SystemExit(f"Invalid Wear OS metadata or preview in {info}")
    preview = resources / "drawable-nodpi" / f"{PREVIEW}.png"
    if not preview.is_file() or not preview.read_bytes().startswith(b"\x89PNG\r\n\x1a\n"):
        raise SystemExit(f"Missing or invalid watch face preview: {preview}")


def is_definition(path):
    return (path.parent.name == "raw" or path.parent.name.startswith("raw-")) and path.suffix == ".xml"


def require_bundle_resource(bundle, *names):
    entries = [entry for entry in bundle.infolist() if entry.filename in names]
    if len(entries) != 1 or not entries[0].file_size:
        raise SystemExit(f"Expected one non-empty packaged resource: {names[0]}")


def source_definitions(schema_root):
    import xmlschema

    manifest = ElementTree.parse(WATCHFACE / "AndroidManifest.xml")
    versions = [
        prop.get(ANDROID + "value", "")
        for prop in manifest.findall("./application/property")
        if prop.get(ANDROID + "name") == FORMAT_PROPERTY
    ]
    if len(versions) != 1 or not versions[0].isdigit():
        raise SystemExit("Expected one numeric Watch Face Format version in AndroidManifest.xml")

    schema = xmlschema.XMLSchema11(schema_root / versions[0] / "watchface.xsd")
    definitions = {}
    resources = WATCHFACE / "res"
    for path in sorted(resources.glob("raw*/*.xml")):
        if is_definition(path):
            raw_xml = path.read_bytes()
            try:
                schema.validate(raw_xml)
            except xmlschema.XMLSchemaValidationError as error:
                raise SystemExit(f"{path}: {error.path}: {error.reason}") from error
            definitions[path.relative_to(resources).as_posix()] = hashlib.sha256(raw_xml).hexdigest()

    if "raw/watchface.xml" not in definitions:
        raise SystemExit("Missing required Watch Face Format definition res/raw/watchface.xml")
    validate_face_info(resources)
    print(f"Validated {len(definitions)} Watch Face Format v{versions[0]} definition(s)", file=sys.stderr)
    print(json.dumps(definitions))


def match_bundle(path):
    expected = json.loads(os.environ["VALIDATED_WATCHFACE_DEFINITIONS"])
    with ZipFile(path) as bundle:
        # AAPT compiles res/xml and can qualify nodpi as nodpi-v4. Only raw XML stays byte-identical.
        require_bundle_resource(bundle, f"base/res/{FACE_INFO}")
        require_bundle_resource(bundle, f"base/res/drawable-nodpi/{PREVIEW}.png",
                                f"base/res/drawable-nodpi-v4/{PREVIEW}.png")
        definitions = {}
        for entry in bundle.infolist():
            definition = PurePosixPath(entry.filename)
            if definition.parts[:2] != ("base", "res") or not is_definition(definition):
                continue
            name = definition.relative_to("base/res").as_posix()
            if name in definitions:
                raise SystemExit(f"Duplicate Watch Face Format definition in bundle: {name}")
            definitions[name] = hashlib.sha256(bundle.read(entry)).hexdigest()

    if not expected or definitions != expected:
        raise SystemExit("Packaged Watch Face Format definitions differ from the validated XML")
    print(f"All {len(definitions)} packaged Watch Face Format definitions match validated XML")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    operation = parser.add_mutually_exclusive_group(required=True)
    operation.add_argument("--schema-root", type=Path)
    operation.add_argument("--bundle", type=Path)
    args = parser.parse_args()
    if args.schema_root:
        source_definitions(args.schema_root)
    else:
        match_bundle(args.bundle)
