"""Overlay the approved local referral code on the two independently pinned deployed archives."""
from pathlib import Path
from hashlib import sha256
from zipfile import ZipFile, ZIP_DEFLATED
import json
import sys

prior, output = map(Path, sys.argv[1:])
src = Path("cloudfunctions/referralApi")
digest = lambda data: sha256(data).hexdigest()
business = ["index.js", "package.json", *sorted(p.name for p in src.glob("team-*.js"))]
shared = [str(p.relative_to(src)).replace("\\", "/") for p in (src / "_shared").glob("*.js")]
manifest = {}
for base, expected, prefix, name in [
    ("prod-before.zip", "1e1bbe5896bd973ed76055c061f7b02d0799542788e8fbda5733c17363288088", "formal/", "prod-dual-review"),
    ("test-after.zip", "2634a235197f8cf9631a9503add7fecc9e0f579d7343047709067d7bc29054f7", "", "test-referral")]:
    original = prior/base
    assert digest(original.read_bytes()) == expected
    target = output/(name+".zip")
    with ZipFile(original) as old, ZipFile(target, "w", compression=ZIP_DEFLATED) as new:
        assert len(set(old.namelist())) == len(old.namelist())
        overlay = {prefix+path:(src/path).read_bytes() for path in business}
        for path in shared:
            key = prefix+path
            if key not in old.namelist():
                overlay[key] = (src/path).read_bytes()
            else:
                assert old.read(key).replace(b"\r\n",b"\n") == (src/path).read_bytes().replace(b"\r\n",b"\n"), key
        for entry in old.infolist():
            new.writestr(entry, overlay.pop(entry.filename,old.read(entry)))
        for key, data in overlay.items():
            new.writestr(key,data)
    with ZipFile(original) as old, ZipFile(target) as new:
        assert set(old.namelist()) <= set(new.namelist())
        modified = sorted(k for k in new.namelist() if k not in old.namelist() or old.read(k)!=new.read(k))
        assert all(k in {prefix+p for p in business+shared} for k in modified)
        if prefix:
            assert new.read("index.js")==old.read("index.js")
            assert b"zhenyanClientVersion" in new.read("index.js")
        manifest[name]={"base":expected,"sha256":digest(target.read_bytes()),"modified":modified,"entries":len(new.namelist())}
(output/"manifest.json").write_text(json.dumps(manifest,indent=2)+"\n",encoding="utf8")
print(json.dumps({name:val["sha256"] for name,val in manifest.items()}))

