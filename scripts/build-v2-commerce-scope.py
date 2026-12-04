"""Build scoped V2 commerce packages from the verified production backups."""

import argparse
import hashlib
import json
from copy import copy
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ORDER_ENTRY = (
    ('collection(ORDERS).where({ _id: orderId })', 'collection(ORDERS).where(legacyWhere(db, { _id: orderId }))', 2),
    ('collection(ORDERS).where(query)', 'collection(ORDERS).where(legacyWhere(db, query))', 1),
)
SALES = (
    '.match({ status: command.in(SALES_STATUSES) })',
    '.match(legacyScope(db)).match({ status: command.in(SALES_STATUSES) })',
    1,
)
PRODUCT_UPDATE_CHECK = '  if (changed?.stats?.updated !== 1) throw createBusinessError("PRODUCT_NOT_FOUND", "商品状态已变化，请刷新重试");\n'

EDITS = {
    'orderApi': {'index.js': (*ORDER_ENTRY,
        ('.where({ openid, clientRequestId })', '.where(legacyWhere(db, { openid, clientRequestId }))', 2),
        ('.where({ _id: order._id, status: ORDER_STATUS.PENDING_PAYMENT })', '.where(legacyWhere(db, { _id: order._id, status: ORDER_STATUS.PENDING_PAYMENT }))', 1),
        ('.where({ _id: order._id, openid, status: expectedStatus })', '.where(legacyWhere(db, { _id: order._id, openid, status: expectedStatus }))', 1),
        ('.match({ openid })', '.match(legacyScope(db)).match({ openid })', 1),
    ), 'inventory.js': (
        ('where({ _id: item.productId })', 'where(legacyWhere(db, { _id: item.productId }))', 1),
    )},
    'adminOrderApi': {'index.js': (*ORDER_ENTRY,
        ('.where({ _id: current._id, status: expectedStatus })', '.where(legacyWhere(db, { _id: current._id, status: expectedStatus }))', 1),
        ('.where(timedOutOrderQuery())', '.where(legacyWhere(db, timedOutOrderQuery()))', 3),
        ('collection(ORDERS).count()', 'collection(ORDERS).where(legacyScope(db)).count()', 1),
        ('collection("products").count()', 'collection("products").where(legacyScope(db)).count()', 1),
        ('where({ status: ORDER_STATUS.PENDING_PAYMENT }).count()', 'where(legacyWhere(db, { status: ORDER_STATUS.PENDING_PAYMENT })).count()', 1),
        ('where({ status: ORDER_STATUS.PAID }).count()', 'where(legacyWhere(db, { status: ORDER_STATUS.PAID })).count()', 1),
        ('where({ enabled: true }).count()', 'where(legacyWhere(db, { enabled: true })).count()', 1),
        ('where({ stock: command.lte(lowStockThreshold) }).count()', 'where(legacyWhere(db, { stock: command.lte(lowStockThreshold) })).count()', 1),
    )},
    'productApi': {'index.js': (SALES,
        ('where(buildProductQuery(params))', 'where(legacyWhere(db, buildProductQuery(params)))', 1),
        ('where({ _id: productId, enabled: true })', 'where(legacyWhere(db, { _id: productId, enabled: true }))', 1),
        ('where({ _id: command.in(ids) })', 'where(legacyWhere(db, { _id: command.in(ids) }))', 2),
    )},
    'adminProductApi': {'index.js': (SALES,
        ('where({ _id: productId })', 'where(legacyWhere(db, { _id: productId }))', 1),
        ('where({ packageCode: code })', 'where(legacyWhere(db, { packageCode: code }))', 1),
        ('where({ packageCode: seed.packageCode })', 'where(legacyWhere(db, { packageCode: seed.packageCode }))', 1),
        ('collection(PRODUCTS).where(query)', 'collection(PRODUCTS).where(legacyWhere(db, query))', 1),
        ('await db.collection(PRODUCTS).doc(productId).update({', 'const changed = await db.collection(PRODUCTS).where(legacyWhere(db, { _id: productId })).update({', 3),
        *((f'\n  }});\n  return {response}', f'\n  }});\n{PRODUCT_UPDATE_CHECK}  return {response}', 1)
          for response in ('{ productId };', '{ productId, enabled:', '{ productId, recommended:')),
        ('await db.collection(PRODUCTS).doc(productId).remove();', 'const changed = await db.collection(PRODUCTS).where(legacyWhere(db, { _id: productId })).remove();\n  if (changed?.stats?.removed !== 1) throw createBusinessError("PRODUCT_NOT_FOUND", "商品状态已变化，请刷新重试");', 1),
    )},
    'adminAgentApi': {'index.js': (
        ('findOne(db.collection(ORDERS), { _id: orderId })', 'findOne(db.collection(ORDERS), legacyWhere(db, { _id: orderId }))', 1),
    )},
    'adminHomeConfigApi': {'index.js': (
        ('collection("products").where({ _id: db.command.in(ids) })', 'collection("products").where(legacyWhere(db, { _id: db.command.in(ids) }))', 1),
    )},
    'adminRewardApi': {'index.js': (
        ('collection(ORDERS).where({ _id: orderId })', 'collection(ORDERS).where(legacyWhere(db, { _id: orderId }))', 1),
        ('findOne(db.collection(ORDERS), { _id: orderId })', 'findOne(db.collection(ORDERS), legacyWhere(db, { _id: orderId }))', 2),
        ('findOne(db.collection(ORDERS), orderId ? { _id: orderId } : { orderNo })', 'findOne(db.collection(ORDERS), legacyWhere(db, orderId ? { _id: orderId } : { orderNo }))', 1),
        ('findOne(db.collection(ORDERS), { _id: ledger.sourceOrderId })', 'findOne(db.collection(ORDERS), legacyWhere(db, { _id: ledger.sourceOrderId }))', 1),
        ('where({ buyerUserId: userId, status: "RECEIVED" })', 'where(legacyWhere(db, { buyerUserId: userId, status: "RECEIVED" }))', 1),
    )},
    'referralApi': {'index.js': (
        ('where({\n    openid,\n    status: db.command.in(INVITE_WINDOW_CLOSED_ORDER_STATUSES)\n  })', 'where(legacyWhere(db, {\n    openid,\n    status: db.command.in(INVITE_WINDOW_CLOSED_ORDER_STATUSES)\n  }))', 1),
    )},
}


REWARD_EDITS = {
    '_shared/order-reward-processing.js': (
        ('function findOrder(collection, orderId)', 'function findOrder(db, collection, orderId)', 1),
        ('collection.where({ _id: orderId })', 'collection.where(legacyWhere(db, { _id: orderId }))', 1),
        ('findOrder(transaction.collection(ORDERS), orderId)', 'findOrder(db, transaction.collection(ORDERS), orderId)', 3),
        ('findOrder(db.collection(ORDERS), orderId)', 'findOrder(db, db.collection(ORDERS), orderId)', 1),
    ),
    '_shared/reward-service.js': (
        ('findOne(transaction.collection(ORDERS), { _id: routedOrder._id })', 'findOne(transaction.collection(ORDERS), legacyWhere(db, { _id: routedOrder._id }))', 1),
    ),
}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def patch(data, edits, path):
    source = data.decode('utf-8-sig').replace('\r\n', '\n')
    for original, replacement, count in edits:
        actual = source.count(original)
        if actual != count:
            raise ValueError(f'{path}: expected {count} matches for {original!r}, got {actual}')
        source = source.replace(original, replacement)
    relative = '../' if '/' in path else './'
    helpers = 'legacyScope, legacyWhere' if 'legacyScope(db)' in source else 'legacyWhere'
    return (f'const {{ {helpers} }} = require("{relative}legacy-commerce-scope");\n' + source).encode('utf-8')


def build(backup, output):
    manifest = json.loads((backup / 'SHA256-VERIFIED.json').read_text(encoding='utf-8-sig'))
    verified = {row['function']: row['sha256'] for row in manifest}
    helper = (Path(__file__).with_name('legacy-commerce-scope.js')).read_bytes()
    rows = []
    for name, files in EDITS.items():
        edits = {**files, **REWARD_EDITS} if name in {'orderApi', 'adminRewardApi'} else files
        source = backup / f'{name}.zip'
        destination = output / source.name
        assert sha(source.read_bytes()) == verified[name], f'{name}: backup hash mismatch'
        with ZipFile(source) as old:
            assert len(old.namelist()) == len(set(old.namelist())) and old.testzip() is None
            assert set(edits) <= set(old.namelist()) and 'legacy-commerce-scope.js' not in old.namelist()
            changes = {path: patch(old.read(path), mapping, path) for path, mapping in edits.items()}
            changes['legacy-commerce-scope.js'] = helper
            with ZipFile(destination, 'x', compression=ZIP_DEFLATED) as new:
                for info in old.infolist():
                    new.writestr(copy(info), changes[info.filename] if info.filename in changes else old.read(info))
                new.writestr('legacy-commerce-scope.js', helper)
            with ZipFile(destination) as new:
                assert new.testzip() is None
                assert all(new.read(path) == data for path, data in changes.items())
                assert all(new.read(path) == old.read(path) for path in set(old.namelist()) - changes.keys())
        rows.append({'function': name, 'backupSha256': verified[name], 'sha256': sha(destination.read_bytes()), 'changedFiles': sorted(changes)})
    with (output / 'MANIFEST.json').open('x', encoding='utf-8') as manifest_file:
        json.dump({'stage': 'candidate-only', 'functions': rows}, manifest_file, indent=2)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--backup', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    build(args.backup, args.output)
