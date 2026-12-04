// AUTO-GENERATED FROM cloudfunctions/shared
// DO NOT EDIT DIRECTLY

const { timingSafeEqual } = require("crypto");

// Timer messages are caller-controlled; the configured random secret is the
// authentication factor and must be readable only by trusted operators.
function authenticateTimer(event, token) {
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return "TIMER_SOURCE_UNVERIFIED";
  const supplied = event && event.Type === "Timer" && event.Message;
  if (typeof supplied !== "string" || !/^[a-f0-9]{64}$/.test(supplied)) return "TIMER_TRIGGER_REQUIRED";
  return timingSafeEqual(Buffer.from(token, "hex"), Buffer.from(supplied, "hex")) ? "" : "TIMER_TRIGGER_REQUIRED";
}

module.exports = { authenticateTimer };
