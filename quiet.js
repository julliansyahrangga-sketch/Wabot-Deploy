const oe = console.error
const ol = console.log
const bad = (a) => /Failed to decrypt|Session error|MessageCounterError|Closing open session|Closing session/.test(String(a[0]) + String(a[1] || ''))
console.error = (...a) => { if (!bad(a)) oe(...a) }
console.info = () => {}
console.warn = (...a) => { if (!bad(a)) oe(...a) }
