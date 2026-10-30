// Keep the checked-in default on development. The review preparation script
// changes only this value and the restore script switches it back immediately.
const BUILD_TARGET = "development";

module.exports = { BUILD_TARGET };
