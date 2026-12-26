// Record both browser error channels without preventing the runner from reporting them.
exports.observeErrors = async function observeErrors(run) {
  const errors = [];
  const record = (event) => errors.push(event.error ?? event.reason ?? event.message);
  window.addEventListener("error", record);
  window.addEventListener("unhandledrejection", record);
  try {
    await run(errors);
  } finally {
    window.removeEventListener("error", record);
    window.removeEventListener("unhandledrejection", record);
  }
};
