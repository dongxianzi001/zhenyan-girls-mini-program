"""Package the formal order API with the verified production receipt implementation."""

import argparse
import hashlib
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZipFile


TRANSACTION_GUARD = '''      const current = await getTransactionOwnedOrder(transaction, openid, orderId);
      const inFlightIds = String(process.env.V3_LEGACY_SHIPPED_ORDER_IDS || "").split(",").map((id) => id.trim());
      if (!inFlightIds.includes(current._id) || current.economicDomain === "V3" || current.isTestData === true
        || ["FORMAL", "TEST_SIMULATION"].includes(current.fundDomain)) {
        throw createBusinessError("HISTORICAL_ORDER_READ_ONLY", "该历史订单仅供查询");
      }
'''


def checked_archive(path, expected_hash):
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != expected_hash.lower():
        raise ValueError(f"SHA-256 mismatch for {path.name}")
    return ZipFile(path)


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise ValueError("Unexpected production receipt source")
    return source.replace(old, new, 1)


def package(args):
    legacy_root_files = {"index.js", "constants.js", "inventory.js"}
    index = Path(__file__).resolve().parents[1] / "cloudfunctions" / "orderApi" / "index.js"
    formal_source = index.read_bytes()
    if b'require("./legacy-order-api/index.js")' not in formal_source:
        raise ValueError("Formal receipt integration missing")

    with checked_archive(args.legacy_zip, args.legacy_sha256) as legacy, checked_archive(args.formal_zip, args.formal_sha256) as formal:
        source = legacy.read("index.js").decode("utf-8-sig").replace("\r\n", "\n")
        source = replace_once(source,
                              '    const params = getParams(event);\n',
                              '    const params = getParams(event);\n'
                              '    if (params.action !== "confirmReceipt") return failure("INVALID_REQUEST", "仅支持旧单收货");\n')
        original = '      const current = await getTransactionOwnedOrder(transaction, openid, orderId);\n'
        source = replace_once(source, original + '      if (current.status !== expectedStatus',
                              TRANSACTION_GUARD + '      if (current.status !== expectedStatus')

        with ZipFile(args.output, "x", compression=ZIP_DEFLATED) as release:
            for item in formal.infolist():
                content = formal_source if item.filename == "index.js" else formal.read(item)
                release.writestr(item.filename, content)
            for item in legacy.infolist():
                parts = PurePosixPath(item.filename).parts
                if len(parts) == 2 and parts[0] == "_shared" and parts[1].endswith(".js"):
                    release.writestr(f"legacy-order-api/{item.filename}", legacy.read(item))
                elif item.filename in legacy_root_files:
                    content = source.encode("utf-8") if item.filename == "index.js" else legacy.read(item)
                    release.writestr(f"legacy-order-api/{item.filename}", content)
    print(f"Packaged {args.output} SHA-256 {hashlib.sha256(args.output.read_bytes()).hexdigest()}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for label in ("legacy", "formal"):
        parser.add_argument(f"--{label}-zip", type=Path, required=True)
        parser.add_argument(f"--{label}-sha256", required=True)
    parser.add_argument("--output", type=Path, required=True)
    package(parser.parse_args())
