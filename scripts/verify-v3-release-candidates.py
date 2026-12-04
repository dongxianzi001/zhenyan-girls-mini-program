"""Verify a V3 delivery directory or its cloud function source archives offline."""

import argparse
import hashlib
import json
from pathlib import Path, PurePosixPath
import subprocess
from zipfile import BadZipFile, ZipFile


ROOT = Path(__file__).resolve().parents[1] / "cloudfunctions"
TARGET = "cloud1-d0gg4j781065160fc"
FUNCTIONS = {
    "storefront_orders": {"homeConfigApi", "productApi", "userApi", "addressApi", "referralApi", "orderApi", "adminOrderApi", "businessApi"},
    "admin_catalog": {"adminAuthApi", "adminProductApi", "adminAgentApi", "adminUserApi", "adminHomeConfigApi"},
    "economic_workers": {"v3EconomyWorker", "v3WeeklyWorker", "v3MonthlyWorker"},
    "wallet_and_audit": {"walletApi", "adminRewardApi"},
}
OPENAPI_PERMISSIONS = {"referralApi": ["wxacode.getUnlimited"]}
FRONTEND_ARCHIVES = {
    "miniprogram/zhenyan-v3-miniprogram-release-source.zip": "miniProgramFileEntries",
    "admin-web/zhenyan-v3-admin-web-source.zip": "adminWebFileEntries",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def verify_function(directory, item, node):
    name = item["name"]
    require(item["zip"] == f"{name}.zip", f"{name}: incorrect archive name")
    require(item["handler"] == "index.main", f"{name}: invalid handler")
    permissions = OPENAPI_PERMISSIONS.get(name, [])
    require(item["openapiPermissions"] == permissions, f"{name}: invalid OpenAPI permissions")
    source = ROOT / name
    root_files = source.glob("*.js")
    shared_files = (source / "_shared").rglob("*.js")
    required = {"index.js", "package.json", *(p.relative_to(source).as_posix() for p in [*root_files, *shared_files])}
    if (source / "config.json").is_file():
        required.add("config.json")
        config = json.loads((source / "config.json").read_text(encoding="utf-8-sig"))
        require(config == {"permissions": {"openapi": permissions}}, f"{name}: unexpected deployment configuration")
    else:
        require(not permissions, f"{name}: missing OpenAPI configuration")
    package = json.loads((source / "package.json").read_text(encoding="utf-8-sig"))
    require(item["dependencies"] == package.get("dependencies", {}), f"{name}: incorrect dependency manifest")
    require(set(item["files"]) == required, f"{name}: manifest file list does not match deployable source")
    archive_path = directory / item["zip"]
    archive_bytes = archive_path.read_bytes()
    require(len(archive_bytes) == item["bytes"] and digest(archive_bytes) == item["sha256"].lower(), f"{name}: archive hash or size mismatch")
    with ZipFile(archive_path) as archive:
        require(sorted(archive.namelist()) == sorted(required), f"{name}: archive contains missing, duplicate or extra entries")
        require(archive.testzip() is None, f"{name}: corrupt archive entry")
        for relative in sorted(required):
            path = PurePosixPath(relative)
            require(not path.is_absolute() and ".." not in path.parts and "node_modules" not in path.parts, f"{name}: non-deployable path")
            entry = archive.read(relative)
            require(digest(entry) == item["files"][relative].lower() and entry == (source / relative).read_bytes(),
                    f"{name}/{relative}: does not match manifest or worktree")
            if node and path.suffix == ".js":
                check = subprocess.run([node, "--check", str(source / relative)], capture_output=True, timeout=15)
                require(check.returncode == 0, f"{name}/{relative}: Node.js 16.13.0 syntax check failed")
    return len(required)


def verify_delivery(directory):
    manifest = json.loads((directory / "MANIFEST.json").read_text(encoding="utf-8-sig"))
    require(manifest["environment"] == TARGET and manifest["status"] == "CANDIDATE_ONLY",
            "Not a V3 delivery candidate")
    names = {name for batch in FUNCTIONS.values() for name in batch}
    expected = {f"cloudfunctions/{name}.zip" for name in names} | FRONTEND_ARCHIVES.keys() | {
        "cloudfunctions/sha256-and-scope.json", "miniprogram/sha256-and-scope.json",
    }
    require(set(manifest["files"]) == expected, "Unexpected files in the delivery manifest")
    require(manifest["cloudFunctionCount"] == len(names), "Unexpected delivery function count")
    for relative, item in manifest["files"].items():
        data = (directory / relative).read_bytes()
        require(len(data) == item["bytes"] and digest(data) == item["sha256"].lower(),
                f"{relative}: delivery hash or size mismatch")
    for relative, count_field in FRONTEND_ARCHIVES.items():
        with ZipFile(directory / relative) as archive:
            entries = archive.namelist()
            require(len(set(entries)) == len(entries) == manifest[count_field],
                    f"{relative}: unexpected count or duplicate entries")
            require(archive.testzip() is None, f"{relative}: corrupt archive entry")
    print(f"Verified {len(expected)} delivery files and both frontend ZIPs")
    return manifest["cloudFunctionFileEntries"]


def verify(directory, node):
    delivery_count = None
    if (directory / "MANIFEST.json").is_file():
        delivery_count = verify_delivery(directory)
        directory = directory / "cloudfunctions"
    manifest = json.loads((directory / "sha256-and-scope.json").read_text(encoding="utf-8-sig"))
    require(manifest["targetEnvironment"] == TARGET and manifest["status"] == "OFFLINE_SOURCE_CANDIDATE",
            "Not a V3 production source candidate")
    require(manifest["containsInstalledDependencies"] is False, "Expected source archives without installed dependencies")
    expected = {name: batch for batch, names in FUNCTIONS.items() for name in names}
    entries = manifest["functions"]
    require(len(entries) == len(expected) and {item["name"]: item["batch"] for item in entries} == expected,
            "Unexpected functions or release batches")
    if node:
        version = subprocess.check_output([node, "--version"], text=True, timeout=15).strip()
        require(version == "v16.13.0", "Expected Node.js v16.13.0 for the production compatibility check")
    count = sum(verify_function(directory, item, node) for item in entries)
    if delivery_count is not None:
        require(count == delivery_count, "Cloud function file count does not match the delivery manifest")
    print(f"Verified {len(entries)} archives and {count} files against the current worktree for {TARGET}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("candidate_directory", type=Path)
    parser.add_argument("--node16", type=Path, help="also parse the verified JavaScript with Node.js v16.13.0")
    args = parser.parse_args()
    try:
        verify(args.candidate_directory, str(args.node16.resolve()) if args.node16 else None)
    except (BadZipFile, OSError, KeyError, TypeError, ValueError, subprocess.SubprocessError) as error:
        parser.exit(1, f"Verification failed: {error}\n")
