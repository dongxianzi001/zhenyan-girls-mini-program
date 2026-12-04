function legacyScope(db) {
  const { command } = db;
  return {
    economicDomain: command.nin(["V3"]),
    fundDomain: command.nin(["FORMAL", "TEST_SIMULATION"]),
    isTestData: command.nin([true])
  };
}

function legacyWhere(db, query) {
  const scope = legacyScope(db);
  return query && Object.keys(query).length > 0 ? db.command.and([query, scope]) : scope;
}

module.exports = { legacyScope, legacyWhere };
