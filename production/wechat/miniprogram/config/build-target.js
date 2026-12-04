// Keep the checked-in default on development. Use the build-target script
// for local packaging, then run miniprogram:restore-development.
const BUILD_TARGET = "production-release";

module.exports = { BUILD_TARGET };
