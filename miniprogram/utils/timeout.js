function withTimeout(request, milliseconds) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("请求超时，请重试"), { code: "REQUEST_TIMEOUT" })), milliseconds); });
  return Promise.race([request, timeout]).finally(() => clearTimeout(timer));
}
module.exports = { withTimeout };
